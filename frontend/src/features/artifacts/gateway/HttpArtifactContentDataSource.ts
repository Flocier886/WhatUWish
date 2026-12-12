import { apiFetch } from '@/gateways/apiFetch';
import { AppError, normalizeAction } from '@/gateways/app-error';
import { readEnvelope } from '@/gateways/api-envelope';
import { safeArtifactVersions, safeVersionCount, safeVersionId } from '../view/ArtifactView';
import {
  ArtifactContentError, ArtifactVersionError,
  type ArtifactContentDataSource, type ArtifactContentErrorCode, type ArtifactPreviewContent,
  type ArtifactVersionErrorCode, type ArtifactVersionList, type ArtifactVersionRestoreResult,
} from './ArtifactContentDataSource';

const errorByStatus: Partial<Record<number, ArtifactContentErrorCode>> = {
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'UNAVAILABLE',
};

/** 二进制预览 MIME 白名单：仅按响应 Content-Type（去参数、小写）判定，不猜扩展名。 */
const BINARY_PREVIEW_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/bmp',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/msword',
  // T-134：媒体/3D 以受控 blob 读取；SVG 保持文本以便源码切换，JSON/代码同样走文本。
  'video/mp4',
  'video/webm',
  'audio/mpeg',
  'audio/wav',
  'audio/ogg',
  'audio/mp4',
  'model/gltf-binary',
  'model/gltf+json',
]);

const PREVIEW_ACCEPT = 'text/markdown, text/plain;q=0.9, text/csv, text/json;q=0.9, application/json;q=0.9, image/png, image/jpeg, image/webp, image/gif, image/bmp, image/svg+xml, video/mp4, video/webm, audio/mpeg, audio/wav, audio/ogg, audio/mp4, model/gltf-binary, model/gltf+json, application/pdf, application/vnd.openxmlformats-officedocument.wordprocessingml.document, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/vnd.openxmlformats-officedocument.presentationml.presentation, application/msword';

const VERSION_ERROR_CODES = new Set<ArtifactVersionErrorCode>([
  'VERSION_NOT_FOUND', 'VERSION_STALE', 'VERSION_STORAGE_UNAVAILABLE', 'VERSION_CONFLICT',
]);

function artifactPath(runId: string, artifactId: string): string {
  return `/api/v1/artifacts/runs/${encodeURIComponent(runId)}/${encodeURIComponent(artifactId)}`;
}

function versionPath(runId: string, artifactId: string, versionId: string): string {
  return `${artifactPath(runId, artifactId)}/versions/${encodeURIComponent(versionId)}`;
}

/** 成功响应是二进制，不能走 readEnvelope；失败分支才解析 JSON envelope 并保留 traceId。 */
async function artifactFailure(response: Response): Promise<ArtifactContentError> {
  const cause = await readEnvelope<never>(response).catch((error: unknown) => error instanceof AppError ? error : undefined);
  return new ArtifactContentError(errorByStatus[response.status] ?? 'NETWORK_ERROR', {
    status: cause?.status ?? response.status,
    retryable: cause?.retryable,
    action: cause?.action,
    traceId: cause?.traceId,
  });
}

interface VersionErrorEnvelope {
  code?: unknown;
  info?: unknown;
  error?: {
    code?: unknown;
    message?: unknown;
    retryable?: unknown;
    action?: unknown;
    traceId?: unknown;
  };
}

/**
 * 版本端点的失败映射：后端把具体业务码放在顶层 `code`（error.code 仍是 CONFLICT/NOT_FOUND），
 * 因此不能只走 readEnvelope，否则 VERSION_STALE 会被吞成通用 CONFLICT。
 * 只解析已知字段，不读取/回显任何正文或存储路径。
 */
async function versionFailure(response: Response): Promise<ArtifactVersionError> {
  let body: VersionErrorEnvelope | undefined;
  try {
    body = await response.json() as VersionErrorEnvelope;
  } catch {
    body = undefined;
  }
  const candidates = [body?.code, body?.error?.code];
  const specific = candidates.find((value): value is ArtifactVersionErrorCode =>
    typeof value === 'string' && VERSION_ERROR_CODES.has(value as ArtifactVersionErrorCode));
  const code: ArtifactVersionErrorCode = specific ?? (errorByStatus[response.status] ?? 'NETWORK_ERROR');
  return new ArtifactVersionError(code, {
    status: response.status,
    retryable: typeof body?.error?.retryable === 'boolean' ? body.error.retryable : undefined,
    action: normalizeAction(body?.error?.action),
    traceId: typeof body?.error?.traceId === 'string' ? body.error.traceId : undefined,
  });
}

/** 成功 envelope 必须带版本列表；结构不可用时给稳定错误，不伪造空历史。 */
function versionListFrom(data: unknown): ArtifactVersionList | undefined {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return undefined;
  const candidate = data as Record<string, unknown>;
  const versions = safeArtifactVersions(candidate.versions);
  if (!versions) return undefined;
  const currentVersionId = safeVersionId(candidate.currentVersionId)
    ?? versions.find((version) => version.current)?.versionId;
  const versionCount = safeVersionCount(candidate.versionCount) ?? versions.length;
  return {
    artifactId: typeof candidate.artifactId === 'string' ? candidate.artifactId : '',
    ...(currentVersionId ? { currentVersionId } : {}),
    versionCount,
    versions,
  };
}

export class HttpArtifactContentDataSource implements ArtifactContentDataSource {
  private async previewAt(url: string, signal: AbortSignal, failure: (response: Response) => Promise<ArtifactContentError>): Promise<ArtifactPreviewContent> {
    let response: Response;
    try {
      response = await apiFetch(url, {
        headers: { Accept: PREVIEW_ACCEPT },
        cache: 'no-store',
        signal,
      });
    } catch (error) {
      if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error;
      throw new ArtifactVersionError('NETWORK_ERROR');
    }
    if (!response.ok) throw await failure(response);
    try {
      const mimeType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
      if (mimeType && BINARY_PREVIEW_MIME_TYPES.has(mimeType)) {
        return { kind: 'binary', blob: await response.blob() };
      }
      return { kind: 'text', content: await response.text() };
    } catch (error) {
      if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error;
      throw new ArtifactVersionError('NETWORK_ERROR');
    }
  }

  private async blobAt(url: string, failure: (response: Response) => Promise<ArtifactContentError>): Promise<Blob> {
    let response: Response;
    try {
      response = await apiFetch(url, { cache: 'no-store' });
    } catch {
      throw new ArtifactVersionError('NETWORK_ERROR');
    }
    if (!response.ok) throw await failure(response);
    try {
      return await response.blob();
    } catch {
      throw new ArtifactVersionError('NETWORK_ERROR');
    }
  }

  async loadPreview(runId: string, artifactId: string, signal: AbortSignal): Promise<ArtifactPreviewContent> {
    // 网络失败沿用既有 ArtifactContentError 语义；这里由 previewAt 统一收敛。
    try {
      return await this.previewAt(`${artifactPath(runId, artifactId)}/preview`, signal, artifactFailure);
    } catch (error) {
      if (error instanceof ArtifactVersionError) throw new ArtifactContentError('NETWORK_ERROR');
      throw error;
    }
  }

  async download(runId: string, artifactId: string): Promise<Blob> {
    try {
      return await this.blobAt(`${artifactPath(runId, artifactId)}/download`, artifactFailure);
    } catch (error) {
      if (error instanceof ArtifactVersionError) throw new ArtifactContentError('NETWORK_ERROR');
      throw error;
    }
  }

  async listVersions(runId: string, artifactId: string): Promise<ArtifactVersionList> {
    let response: Response;
    try {
      response = await apiFetch(`${artifactPath(runId, artifactId)}/versions`, { cache: 'no-store' });
    } catch {
      throw new ArtifactVersionError('NETWORK_ERROR');
    }
    if (!response.ok) throw await versionFailure(response);
    let data: unknown;
    try {
      data = await readEnvelope<unknown>(response);
    } catch (error) {
      throw error instanceof AppError
        ? new ArtifactVersionError('NETWORK_ERROR', { status: error.status, traceId: error.traceId })
        : new ArtifactVersionError('NETWORK_ERROR');
    }
    const list = versionListFrom(data);
    if (!list) throw new ArtifactVersionError('NETWORK_ERROR', { retryable: true });
    return list;
  }

  async loadVersionPreview(runId: string, artifactId: string, versionId: string, signal: AbortSignal): Promise<ArtifactPreviewContent> {
    return this.previewAt(`${versionPath(runId, artifactId, versionId)}/preview`, signal, versionFailure);
  }

  async downloadVersion(runId: string, artifactId: string, versionId: string): Promise<Blob> {
    return this.blobAt(`${versionPath(runId, artifactId, versionId)}/download`, versionFailure);
  }

  async restoreVersion(runId: string, artifactId: string, versionId: string): Promise<ArtifactVersionRestoreResult> {
    let response: Response;
    try {
      response = await apiFetch(`${versionPath(runId, artifactId, versionId)}/restore`, { method: 'POST' });
    } catch {
      throw new ArtifactVersionError('NETWORK_ERROR');
    }
    if (!response.ok) throw await versionFailure(response);
    let data: unknown;
    try {
      data = await readEnvelope<unknown>(response);
    } catch (error) {
      throw error instanceof AppError
        ? new ArtifactVersionError('NETWORK_ERROR', { status: error.status, traceId: error.traceId })
        : new ArtifactVersionError('NETWORK_ERROR');
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new ArtifactVersionError('NETWORK_ERROR', { retryable: true });
    }
    const candidate = data as Record<string, unknown>;
    const versions = safeArtifactVersions(candidate.versions);
    const versionCount = safeVersionCount(candidate.versionCount) ?? versions?.length;
    const currentVersionId = safeVersionId(candidate.currentVersionId) ?? versions?.find((version) => version.current)?.versionId;
    return {
      ...(typeof candidate.artifactId === 'string' ? { artifactId: candidate.artifactId } : {}),
      ...(versionCount !== undefined ? { versionCount } : {}),
      ...(currentVersionId ? { currentVersionId } : {}),
      ...(versions ? { versions } : {}),
    };
  }
}
