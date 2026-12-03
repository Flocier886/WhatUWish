import { apiUrl } from './api-base';
import { refreshSession, apiFetch } from './apiFetch';
import { readEnvelope } from './api-envelope';
import { getAccessToken } from './authTokenStore';

/** 后端公开的安全文件视图；预览类型取决于服务端 preview 合同，而不是扩展名。 */
export interface ConversationFile {
  fileId: string;
  sessionId: string;
  name: string;
  mimeType: string;
  size: number;
  status: 'READY' | 'UNAVAILABLE' | 'REMOVED';
  createdAt: string;
  preview?: { kind: string; schemaVersion: string } | null;
  downloadSupported: boolean;
}

export interface ConversationFilePage {
  items: ConversationFile[];
  nextCursor?: string | null;
}

export interface ConversationFileLibraryQuery {
  cursor?: string;
  limit?: number;
  sessionId?: string;
  q?: string;
}

export interface ConversationFileQuota {
  usedBytes: number;
  usedFiles: number;
  maxFileBytes: number;
  maxFilesPerSession: number;
}

type ApiResult<T> = { code?: string; info?: string; data?: T };

function path(sessionId: string, suffix = ''): string {
  return `/api/v1/conversation-files/sessions/${encodeURIComponent(sessionId)}${suffix}`;
}

async function read<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => undefined) as ApiResult<T> | undefined;
  if (!response.ok || body?.code !== '0000' || body.data === undefined) {
    throw new Error(body?.info || `文件请求失败（HTTP ${response.status}）。`);
  }
  return body.data;
}

/** 本地单用户文件请求由服务端按 sessionId/fileId 核对归属；内部 locator 不进入前端协议。 */
export const conversationFileApi = {
  async metadata(sessionId: string, fileId: string): Promise<ConversationFile> {
    const response = await apiFetch(path(sessionId, `/files/${encodeURIComponent(fileId)}`), {
      headers: { Accept: 'application/json' },
    });
    return read<ConversationFile>(response);
  },

  async list(sessionId: string): Promise<ConversationFile[]> {
    const response = await apiFetch(path(sessionId, '/files'), {
      headers: { Accept: 'application/json' },
    });
    return read<ConversationFile[]>(response);
  },

  /**
   * XHR 用于上传进度；令牌与 Cookie 与 apiFetch 保持一致，401 时刷新一次再重试。
   * 只有后端返回文件视图后，队列才可标记为成功。signal 用于文件库取消上传。
   */
  upload(sessionId: string, file: File, onProgress: (percent: number) => void, signal?: AbortSignal): Promise<ConversationFile> {
    if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
    const form = new FormData();
    form.append('file', file);
    const attempt = (allowRefresh: boolean): Promise<ConversationFile> => new Promise((resolve, reject) => {
      if (signal?.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
      const request = new XMLHttpRequest();
      const abort = () => request.abort();
      request.open('POST', apiUrl(path(sessionId, '/files')));
      request.withCredentials = true;
      request.setRequestHeader('Accept', 'application/json');
      const token = getAccessToken();
      if (token) request.setRequestHeader('Authorization', `Bearer ${token}`);
      signal?.addEventListener('abort', abort, { once: true });
      request.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) onProgress(Math.min(99, Math.round(event.loaded / event.total * 100)));
      };
      request.onerror = () => {
        signal?.removeEventListener('abort', abort);
        reject(new Error('上传连接失败，请重试。'));
      };
      request.onabort = () => {
        signal?.removeEventListener('abort', abort);
        reject(new DOMException('Aborted', 'AbortError'));
      };
      request.onload = () => {
        signal?.removeEventListener('abort', abort);
        if (request.status === 401 && allowRefresh) {
          void refreshSession().then((session) => {
            if (!session) {
              reject(new Error('登录状态已失效，请重新登录。'));
              return;
            }
            onProgress(0);
            attempt(false).then(resolve, reject);
          });
          return;
        }
        try {
          const body = JSON.parse(request.responseText) as ApiResult<ConversationFile>;
          if (request.status < 200 || request.status >= 300 || body.code !== '0000' || !body.data?.fileId) {
            reject(new Error(body.info || `上传失败（HTTP ${request.status}）。`));
            return;
          }
          onProgress(100);
          resolve(body.data);
        } catch { reject(new Error('上传响应无法读取。')); }
      };
      request.send(form);
    });
    return attempt(true);
  },

  async remove(sessionId: string, fileId: string): Promise<void> {
    const response = await apiFetch(path(sessionId, `/files/${encodeURIComponent(fileId)}`), {
      method: 'DELETE',
      headers: { Accept: 'application/json' },
    });
    await readEnvelope<void>(response);
  },

  /** 全局文件库：跨会话列表与按会话筛选；nextCursor 对客户端不透明。 */
  async listLibrary(query: ConversationFileLibraryQuery = {}, signal?: AbortSignal): Promise<ConversationFilePage> {
    const params = new URLSearchParams();
    if (query.cursor) params.set('cursor', query.cursor);
    if (query.limit) params.set('limit', String(query.limit));
    if (query.sessionId?.trim()) params.set('sessionId', query.sessionId.trim());
    if (query.q?.trim()) params.set('q', query.q.trim());
    const search = params.toString();
    const response = await apiFetch(`/api/v1/conversation-files${search ? `?${search}` : ''}`, {
      headers: { Accept: 'application/json' },
      signal,
    });
    const page = await readEnvelope<ConversationFilePage>(response);
    return { items: page?.items ?? [], nextCursor: page?.nextCursor ?? null };
  },

  async quota(signal?: AbortSignal): Promise<ConversationFileQuota> {
    const response = await apiFetch('/api/v1/conversation-files/quota', {
      headers: { Accept: 'application/json' },
      signal,
    });
    return readEnvelope<ConversationFileQuota>(response);
  },

  /** 预览和下载都经受控 API；调用方按服务端声明的 preview.kind 选择 Renderer。 */
  async content(sessionId: string, fileId: string, kind: 'preview' | 'download'): Promise<Blob> {
    const response = await apiFetch(path(sessionId, `/files/${encodeURIComponent(fileId)}/${kind}`), {
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(`读取文件失败（HTTP ${response.status}）。`);
    return response.blob();
  },
};
