import { apiFetch } from '@/gateways/apiFetch';
import { AppError } from '@/gateways/app-error';
import { readEnvelope } from '@/gateways/api-envelope';
import { ArtifactContentError, type ArtifactContentDataSource, type ArtifactContentErrorCode, type ArtifactPreviewContent } from './ArtifactContentDataSource';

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

function artifactPath(runId: string, artifactId: string): string {
  return `/api/v1/artifacts/runs/${encodeURIComponent(runId)}/${encodeURIComponent(artifactId)}`;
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

export class HttpArtifactContentDataSource implements ArtifactContentDataSource {
  async loadPreview(runId: string, artifactId: string, signal: AbortSignal): Promise<ArtifactPreviewContent> {
    let response: Response;
    try {
      response = await apiFetch(`${artifactPath(runId, artifactId)}/preview`, {
        headers: { Accept: PREVIEW_ACCEPT },
        signal,
      });
    } catch (error) {
      if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error;
      throw new ArtifactContentError('NETWORK_ERROR');
    }
    if (!response.ok) throw await artifactFailure(response);
    try {
      const mimeType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
      if (mimeType && BINARY_PREVIEW_MIME_TYPES.has(mimeType)) {
        return { kind: 'binary', blob: await response.blob() };
      }
      return { kind: 'text', content: await response.text() };
    } catch (error) {
      if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error;
      throw new ArtifactContentError('NETWORK_ERROR');
    }
  }

  async download(runId: string, artifactId: string): Promise<Blob> {
    let response: Response;
    try {
      response = await apiFetch(`${artifactPath(runId, artifactId)}/download`, { cache: 'no-store' });
    } catch {
      throw new ArtifactContentError('NETWORK_ERROR');
    }
    if (!response.ok) throw await artifactFailure(response);
    try {
      return await response.blob();
    } catch {
      throw new ArtifactContentError('NETWORK_ERROR');
    }
  }
}
