import { AuthApi, type AuthSession } from './AuthApi';
import { getAccessToken, setAccessToken } from './authTokenStore';
import { apiUrl } from './api-base';

let refreshPromise: Promise<AuthSession | null> | null = null;
const expiredListeners = new Set<() => void>();

/** 跨标签页刷新锁名（T-172 / D-077）；必须与证据中的 Web Locks 名称一致。 */
const REFRESH_LOCK_NAME = 'whatuwish-auth-refresh';

interface WebLocksLike {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>;
}

function webLocks(): WebLocksLike | undefined {
  if (typeof navigator === 'undefined') return undefined;
  const locks = (navigator as Navigator & { locks?: WebLocksLike }).locks;
  return locks && typeof locks.request === 'function' ? locks : undefined;
}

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

/** 实际刷新：锁内只发一次请求；成功后更新内存令牌，失败返回 null 交给调用方提示失效。 */
function refreshOnce(): Promise<AuthSession | null> {
  return AuthApi.refresh()
    .then((session) => {
      setAccessToken(session.accessToken);
      return session;
    })
    .catch(() => {
      setAccessToken(null);
      return null;
    });
}

/**
 * 跨标签页单飞（T-172 / D-077）：支持 Web Locks 时在固定锁内刷新，
 * 其他标签页排队；锁释放后再请求时，浏览器自动携带已被轮换的新刷新 Cookie。
 * 不支持 Web Locks、或锁请求本身失败（AbortError/SecurityError 等）时，
 * 回退到同标签页原有单飞行为，不把锁 API 异常抛给调用方，也不重试刷新。
 */
function refreshAcrossTabs(): Promise<AuthSession | null> {
  const locks = webLocks();
  if (!locks) return refreshOnce();
  let started: Promise<AuthSession | null> | undefined;
  return locks.request(REFRESH_LOCK_NAME, () => {
    started = refreshOnce();
    return started;
  }).catch(() => {
    // 锁 API 在回调执行前失败：等价于无 Web Locks fallback，只发一次刷新；
    // 若回调已开始（非标准实现），复用同一请求，避免二次刷新。
    return started ?? refreshOnce();
  });
}

/**
 * 单飞刷新：同标签页并发 401 共享同一个刷新请求，成功后更新内存令牌。
 * 返回 null 表示刷新失败，调用方不得继续重放。
 */
export function refreshSession(): Promise<AuthSession | null> {
  if (!refreshPromise) {
    refreshPromise = refreshAcrossTabs().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

/**
 * refresh/登出不能触发再次刷新；登录/注册的 401 是凭据错误，也不得触发刷新或登录态回退。
 * 按路径精确匹配，避免 /api/auth/logout-all 被 logout 前缀误豁免。
 */
function isRefreshExempt(path: string): boolean {
  const pathname = path.split('?')[0];
  return pathname === '/api/auth/refresh'
    || pathname === '/api/auth/logout'
    || pathname === '/api/auth/login'
    || pathname === '/api/auth/register';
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
