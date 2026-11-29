import { apiFetch } from '@/gateways/apiFetch';
import { AppError } from '@/gateways/app-error';
import { readEnvelope } from '@/gateways/api-envelope';
import { ArtifactContentError, type ArtifactContentDataSource, type ArtifactContentErrorCode, type ArtifactPreviewContent } from './ArtifactContentDataSource';

const errorByStatus: Partial<Record<number, ArtifactContentErrorCode>> = {
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'UNAVAILABLE',
};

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
        headers: { Accept: 'text/markdown, text/plain;q=0.9, text/csv, image/png, image/jpeg, image/webp, image/gif, image/bmp, application/pdf, application/vnd.openxmlformats-officedocument.wordprocessingml.document, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
        signal,
      });
    } catch (error) {
      if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error;
      throw new ArtifactContentError('NETWORK_ERROR');
    }
    if (!response.ok) throw await artifactFailure(response);
    try {
      const mimeType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
      if (mimeType && ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp', 'application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'].includes(mimeType)) {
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
