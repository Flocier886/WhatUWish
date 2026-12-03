import { apiFetch } from '@/gateways/apiFetch';
import { readEnvelope } from '@/gateways/api-envelope';
import type { ArtifactViewV1 } from '../view/ArtifactView';

export interface ArtifactLibraryPage {
  items: ArtifactViewV1[];
  nextCursor?: string | null;
}

export interface ArtifactLibraryQuery {
  /** 上一页 nextCursor；对客户端不透明，不得解析或构造。 */
  cursor?: string;
  limit?: number;
  /** artifact_type 精确匹配；空串不发送。 */
  type?: string;
  sessionId?: string;
  q?: string;
}

function listPath(query: ArtifactLibraryQuery): string {
  const params = new URLSearchParams();
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.limit) params.set('limit', String(query.limit));
  const type = query.type?.trim();
  if (type) params.set('type', type);
  const sessionId = query.sessionId?.trim();
  if (sessionId) params.set('sessionId', sessionId);
  const q = query.q?.trim();
  if (q) params.set('q', q);
  const search = params.toString();
  return `/api/v1/artifacts${search ? `?${search}` : ''}`;
}

/** 全局产物库只消费契约中的安全字段；storageKey/storageRef 不进入前端。 */
export const artifactLibraryApi = {
  async list(query: ArtifactLibraryQuery, signal?: AbortSignal): Promise<ArtifactLibraryPage> {
    const response = await apiFetch(listPath(query), {
      headers: { Accept: 'application/json' },
      signal,
    });
    const page = await readEnvelope<ArtifactLibraryPage>(response);
    return { items: page?.items ?? [], nextCursor: page?.nextCursor ?? null };
  },

  /** 深链补位：列表未加载到目标产物时，按 ID 取详情；404 由调用方转为“不存在或已删除”。 */
  async detail(artifactId: string, signal?: AbortSignal): Promise<ArtifactViewV1> {
    const response = await apiFetch(`/api/v1/artifacts/${encodeURIComponent(artifactId)}`, {
      headers: { Accept: 'application/json' },
      signal,
    });
    return readEnvelope<ArtifactViewV1>(response);
  },

  async remove(artifactId: string): Promise<void> {
    const response = await apiFetch(`/api/v1/artifacts/${encodeURIComponent(artifactId)}`, {
      method: 'DELETE',
      headers: { Accept: 'application/json' },
    });
    await readEnvelope<void>(response);
  },
};
