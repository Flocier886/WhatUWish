import { apiFetch } from '@/gateways/apiFetch';
import { AppError, normalizeAction } from '@/gateways/app-error';
import { readEnvelope } from '@/gateways/api-envelope';
import { safeArtifactVersions, safeVersionCount, safeVersionId } from '../view/ArtifactView';
import {
  ArtifactContentError, ArtifactVersionError,
  type ArtifactContentDataSource, type ArtifactContentErrorCode, type ArtifactPreviewContent,
  type ArtifactPreviewLoadResult, type ArtifactPreviewMetadata, type ArtifactRangeResult,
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

/** Content-Type 只按去参数、小写形态参与预览分派；缺失返回 undefined。 */
function normalizedContentType(response: Response): string | undefined {
  const value = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  return value || undefined;
}

/** ETag 原样保留（含引号），只用于条件请求；缺失/空值为 undefined。 */
function responseEtag(response: Response): string | undefined {
  const value = response.headers.get('etag');
  return value ? value : undefined;
}

/** HEAD Content-Length：缺失、负数或非数字都视为未知，避免用非法大小做超限判断。 */
function responseContentLength(response: Response): number | undefined {
  const raw = response.headers.get('content-length');
  if (raw === null || raw.trim() === '') return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** 304 必须先于 `!response.ok` 判断：Fetch 语义下 304 的 ok 为 false。 */
function isNotModified(response: Response): boolean {
  return response.status === 304;
}

interface ParsedContentRange {
  start: number;
  end: number;
  total?: number;
}

/**
 * 解析 `Content-Range: bytes s-e/total`；total 允许为 `*`。
 * 非法/倒置区间/总长不大于末字节都视为不可用，避免把错位内容交给 pdf.js。
 */
function parseContentRange(value: string | null): ParsedContentRange | undefined {
  if (!value) return undefined;
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(value.trim());
  if (!match) return undefined;
  const start = Number(match[1]);
  const end = Number(match[2]);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return undefined;
  const total = match[3] === '*' ? undefined : Number(match[3]);
  if (total !== undefined && (!Number.isFinite(total) || total <= end)) return undefined;
  return { start, end, ...(total !== undefined ? { total } : {}) };
}

function isAbort(error: unknown, signal: AbortSignal): boolean {
  return signal.aborted || (error instanceof DOMException && error.name === 'AbortError');
}

function assertRange(start: number, endInclusive: number): void {
  if (!Number.isInteger(start) || !Number.isInteger(endInclusive) || start < 0 || endInclusive < start) {
    throw new ArtifactContentError('NETWORK_ERROR');
  }
}

type ResponseFailure = (response: Response) => Promise<ArtifactContentError>;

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
  /** 成功响应按 Content-Type 分派文本/二进制；读取失败统一收敛为版本/内容网络错误。 */
  private async readPreviewContent(response: Response, signal: AbortSignal): Promise<ArtifactPreviewContent> {
    try {
      const mimeType = normalizedContentType(response);
      if (mimeType && BINARY_PREVIEW_MIME_TYPES.has(mimeType)) {
        return { kind: 'binary', blob: await response.blob() };
      }
      return { kind: 'text', content: await response.text() };
    } catch (error) {
      if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error;
      throw new ArtifactVersionError('NETWORK_ERROR');
    }
  }

  private async previewAt(url: string, signal: AbortSignal, failure: ResponseFailure): Promise<ArtifactPreviewContent> {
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
    return this.readPreviewContent(response, signal);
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

  /**
   * T-20261213-139c：HEAD 元数据预检。
   * 403/404/409 是硬拒绝，直接交给调用方映射错误态；
   * 405/501/5xx/网络/401 等视为“HEAD 不可用”，抛 NETWORK_ERROR 让调用方回退正文 GET。
   */
  async inspectPreview(runId: string, artifactId: string, signal: AbortSignal): Promise<ArtifactPreviewMetadata> {
    let response: Response;
    try {
      response = await apiFetch(`${artifactPath(runId, artifactId)}/preview`, {
        method: 'HEAD',
        headers: { Accept: PREVIEW_ACCEPT },
        cache: 'no-store',
        signal,
      });
    } catch (error) {
      if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error;
      throw new ArtifactContentError('NETWORK_ERROR');
    }
    if (!response.ok) {
      const code = errorByStatus[response.status];
      throw new ArtifactContentError(code ?? 'NETWORK_ERROR', { status: response.status });
    }
    const etag = responseEtag(response);
    const size = responseContentLength(response);
    const contentType = normalizedContentType(response);
    return {
      ...(etag !== undefined ? { etag } : {}),
      ...(size !== undefined ? { size } : {}),
      ...(contentType !== undefined ? { contentType } : {}),
    };
  }

  /**
   * T-20261213-139c：条件 GET。
   * `If-None-Match` 通过 apiFetch 的 init.headers 透传，401 单飞刷新后的重放仍保留该头。
   */
  async loadPreviewConditional(
    runId: string,
    artifactId: string,
    signal: AbortSignal,
    options: { ifNoneMatch?: string } = {},
  ): Promise<ArtifactPreviewLoadResult> {
    const headers: Record<string, string> = { Accept: PREVIEW_ACCEPT };
    if (options.ifNoneMatch !== undefined) headers['If-None-Match'] = options.ifNoneMatch;
    let response: Response;
    try {
      response = await apiFetch(`${artifactPath(runId, artifactId)}/preview`, {
        headers,
        cache: 'no-store',
        signal,
      });
    } catch (error) {
      if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error;
      throw new ArtifactContentError('NETWORK_ERROR');
    }
    if (isNotModified(response)) return { status: 'not-modified' };
    if (!response.ok) throw await artifactFailure(response);
    const etag = responseEtag(response);
    let content: ArtifactPreviewContent;
    try {
      content = await this.readPreviewContent(response, signal);
    } catch (error) {
      if (error instanceof ArtifactVersionError) throw new ArtifactContentError('NETWORK_ERROR');
      throw error;
    }
    return { status: 'ok', content, ...(etag !== undefined ? { etag } : {}) };
  }

  /**
   * T-20261213-139d：按闭区间读取 PDF 预览。
   *
   * - 206：校验 Content-Range 起点与长度；文件尾允许服务端在 EOF 截断。
   * - 200：服务端忽略 Range，本地按区间切片，绝不把整包当区间返回。
   * - 416/403/404/409：映射现有四态，4xx 不在网关层重试。
   * - abort：原样抛 AbortError，由上层静默。
   */
  async loadPreviewRange(
    runId: string,
    artifactId: string,
    signal: AbortSignal,
    range: { start: number; endInclusive: number },
  ): Promise<ArtifactRangeResult> {
    assertRange(range.start, range.endInclusive);
    let response: Response;
    try {
      response = await apiFetch(`${artifactPath(runId, artifactId)}/preview`, {
        headers: {
          Accept: PREVIEW_ACCEPT,
          Range: `bytes=${range.start}-${range.endInclusive}`,
        },
        cache: 'no-store',
        signal,
      });
    } catch (error) {
      if (isAbort(error, signal)) throw error;
      throw new ArtifactContentError('NETWORK_ERROR');
    }

    if (response.status === 206) {
      const contentRange = parseContentRange(response.headers.get('content-range'));
      if (!contentRange || contentRange.start !== range.start) {
        throw new ArtifactContentError('NETWORK_ERROR', { status: 206 });
      }
      const total = contentRange.total;
      // 文件尾截断：请求越过 EOF 时，服务端允许只返回到 total-1。
      const expectedEnd = total !== undefined && range.endInclusive >= total - 1
        ? total - 1
        : range.endInclusive;
      if (contentRange.end < expectedEnd) {
        throw new ArtifactContentError('NETWORK_ERROR', { status: 206 });
      }
      let raw: Uint8Array;
      try {
        raw = new Uint8Array(await response.arrayBuffer());
      } catch (error) {
        if (isAbort(error, signal)) throw error;
        throw new ArtifactContentError('NETWORK_ERROR', { status: 206 });
      }
      const expectedLength = expectedEnd - range.start + 1;
      if (raw.byteLength < expectedLength) {
        throw new ArtifactContentError('NETWORK_ERROR', { status: 206 });
      }
      // 服务端返回超出请求末字节时只交付请求区间。
      const bytes = raw.byteLength > expectedLength ? raw.slice(0, expectedLength) : raw;
      const etag = responseEtag(response);
      return {
        bytes,
        ...(total !== undefined ? { totalSize: total } : {}),
        ...(etag !== undefined ? { etag } : {}),
      };
    }

    if (response.status === 200) {
      let buffer: ArrayBuffer;
      try {
        buffer = await response.arrayBuffer();
      } catch (error) {
        if (isAbort(error, signal)) throw error;
        throw new ArtifactContentError('NETWORK_ERROR');
      }
      if (buffer.byteLength === 0) throw new ArtifactContentError('NETWORK_ERROR');
      const actualEnd = Math.min(range.endInclusive, buffer.byteLength - 1);
      if (range.start > actualEnd) throw new ArtifactContentError('NETWORK_ERROR');
      const bytes = new Uint8Array(buffer, range.start, actualEnd - range.start + 1).slice();
      const etag = responseEtag(response);
      return {
        bytes,
        totalSize: buffer.byteLength,
        ...(etag !== undefined ? { etag } : {}),
      };
    }

    if (response.status === 416) {
      throw new ArtifactContentError('UNAVAILABLE', { status: 416 });
    }
    throw await artifactFailure(response);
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
