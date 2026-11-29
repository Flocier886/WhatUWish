import { AuthApi, type AuthSession } from './AuthApi';
import { getAccessToken, setAccessToken } from './authTokenStore';
import { apiUrl } from './api-base';

let refreshPromise: Promise<AuthSession | null> | null = null;
const expiredListeners = new Set<() => void>();

/** 刷新失败时通知登录态失效；AuthProvider 据此退回未登录界面。 */
export function subscribeSessionExpired(listener: () => void): () => void {
  expiredListeners.add(listener);
  return () => {
    expiredListeners.delete(listener);
  };
}

function notifySessionExpired(): void {
  expiredListeners.forEach((listener) => listener());
}

/**
 * 单飞刷新：并发 401 共享同一个刷新请求，成功后更新内存令牌。
 * 返回 null 表示刷新失败，调用方不得继续重放。
 */
export function refreshSession(): Promise<AuthSession | null> {
  if (!refreshPromise) {
    refreshPromise = AuthApi.refresh()
      .then((session) => {
        setAccessToken(session.accessToken);
        return session;
      })
      .catch(() => {
        setAccessToken(null);
        return null;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

/** refresh/登出不能触发再次刷新；登录/注册的 401 是凭据错误，也不得触发刷新或登录态回退。 */
function isRefreshExempt(path: string): boolean {
  return path.startsWith('/api/auth/refresh')
    || path.startsWith('/api/auth/logout')
    || path.startsWith('/api/auth/login')
    || path.startsWith('/api/auth/register');
}

async function send(path: string, init: RequestInit): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = getAccessToken();
  if (token && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
  return fetch(apiUrl(path), { ...init, headers, credentials: 'include' });
}

/**
 * 后端 API 的统一请求入口：注入 Bearer，401 时单飞刷新并只重放一次。
 * 刷新失败或重放仍然 401 时清理令牌并通知登录态失效。
 */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const first = await send(path, init);
  if (first.status !== 401 || isRefreshExempt(path)) return first;

  const session = await refreshSession();
  if (!session) {
    notifySessionExpired();
    return first;
  }
  const replay = await send(path, init);
  if (replay.status === 401) {
    setAccessToken(null);
    notifySessionExpired();
  }
  return replay;
}
