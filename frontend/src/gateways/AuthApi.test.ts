import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthApi, AuthApiError } from './AuthApi';
import { subscribeSessionExpired } from './apiFetch';
import { AppError } from './app-error';
import { getAccessToken, setAccessToken } from './authTokenStore';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const ACCOUNT = { userId: 'u-1', loginName: 'alice', nickname: 'Alice', role: 'USER' as const };

function refreshSuccess(token = 'access-2'): Response {
  return json({
    code: '0000',
    info: '成功',
    data: { accessToken: token, expiresIn: 900, account: ACCOUNT },
  });
}

function authHeaderOf(call: unknown[]): string | undefined {
  const init = call[1] as RequestInit | undefined;
  return new Headers(init?.headers).get('Authorization') ?? undefined;
}

describe('AuthApi', () => {
  beforeEach(() => setAccessToken(null));
  afterEach(() => vi.unstubAllGlobals());

  it('登录 401 保留 AUTH_FAILED，不进入 refresh，也不派发 session-expired', async () => {
    const onExpired = vi.fn();
    const unsubscribe = subscribeSessionExpired(onExpired);
    const fetchMock = vi.fn().mockResolvedValue(json({
      code: 'LOGIN_FAILED',
      info: '登录名或密码错误',
      error: { code: 'AUTH_FAILED', message: '登录名或密码错误', retryable: false, action: 'FIX_INPUT', traceId: 'trace-login' },
    }, 401));
    vi.stubGlobal('fetch', fetchMock);

    const failure = await AuthApi.login('alice', 'wrong').catch((cause: unknown) => cause);

    expect(failure).toBeInstanceOf(AuthApiError);
    expect(failure).toBeInstanceOf(AppError);
    expect(failure).toMatchObject({
      status: 401,
      code: 'AUTH_FAILED',
      message: '登录名或密码错误',
      action: 'FIX_INPUT',
      traceId: 'trace-login',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onExpired).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('注册 401 同样不触发刷新或登录态回退', async () => {
    const onExpired = vi.fn();
    const unsubscribe = subscribeSessionExpired(onExpired);
    const fetchMock = vi.fn().mockResolvedValue(json({
      code: 'AUTH_REQUIRED',
      error: { code: 'AUTH_REQUIRED', message: '请先登录', action: 'LOGIN' },
    }, 401));
    vi.stubGlobal('fetch', fetchMock);

    await expect(AuthApi.register({ loginName: 'a', password: 'b', nickname: 'c' })).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onExpired).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('网络失败收敛为可重试 AppError，而不是裸 TypeError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    await expect(AuthApi.refresh()).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
      status: 0,
      retryable: true,
      action: 'RETRY',
    });
  });

  it('成功响应仍返回 data', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({
      code: '0000',
      data: { accessToken: 'token-1', expiresIn: 900, account: { userId: 'u-1', loginName: 'alice', nickname: 'Alice', role: 'USER' } },
    })));

    await expect(AuthApi.login('alice', 'secret')).resolves.toMatchObject({ accessToken: 'token-1' });
  });

  it('logoutAll 携带 Bearer 令牌并保留 Cookie 凭据', async () => {
    setAccessToken('access-1');
    const fetchMock = vi.fn().mockResolvedValue(json({ code: '0000', info: '成功' }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(AuthApi.logoutAll()).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toContain('/api/auth/logout-all');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
    expect(authHeaderOf(fetchMock.mock.calls[0])).toBe('Bearer access-1');
  });

  it('logoutAll 401 时刷新并携带新 Bearer 重放一次', async () => {
    setAccessToken('access-1');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ code: 'UNAUTHENTICATED', info: '未登录' }, 401))
      .mockResolvedValueOnce(refreshSuccess('access-2'))
      .mockResolvedValueOnce(json({ code: '0000', info: '成功' }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(AuthApi.logoutAll()).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(authHeaderOf(fetchMock.mock.calls[0])).toBe('Bearer access-1');
    expect(String(fetchMock.mock.calls[1][0])).toContain('/api/auth/refresh');
    expect(String(fetchMock.mock.calls[2][0])).toContain('/api/auth/logout-all');
    expect(authHeaderOf(fetchMock.mock.calls[2])).toBe('Bearer access-2');
  });

  it('logoutAll 401 且刷新失败时清理令牌并派发 session-expired', async () => {
    setAccessToken('access-1');
    const onExpired = vi.fn();
    const unsubscribe = subscribeSessionExpired(onExpired);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ code: 'UNAUTHENTICATED', info: '未登录' }, 401))
      .mockResolvedValueOnce(json({ code: 'UNAUTHENTICATED', info: '未登录' }, 401));
    vi.stubGlobal('fetch', fetchMock);

    const failure = await AuthApi.logoutAll().catch((cause: unknown) => cause);

    expect(failure).toBeInstanceOf(AuthApiError);
    expect(failure).toBeInstanceOf(AppError);
    expect(failure).toMatchObject({ status: 401, code: 'AUTH_REQUIRED', action: 'LOGIN' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(getAccessToken()).toBeNull();
    expect(onExpired).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('changePassword 携带 Bearer 并提交旧/新密码 JSON', async () => {
    setAccessToken('access-1');
    const fetchMock = vi.fn().mockResolvedValue(json({ code: '0000', info: '成功' }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(AuthApi.changePassword('old-secret', 'new-secret')).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toContain('/api/auth/change-password');
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json');
    expect(authHeaderOf(fetchMock.mock.calls[0])).toBe('Bearer access-1');
    expect(JSON.parse(String(init.body))).toEqual({ oldPassword: 'old-secret', newPassword: 'new-secret' });
  });

  it('changePassword 400 错误保留统一错误契约且不触发刷新', async () => {
    setAccessToken('access-1');
    const onExpired = vi.fn();
    const unsubscribe = subscribeSessionExpired(onExpired);
    const fetchMock = vi.fn().mockResolvedValue(json({
      code: 'OLD_PASSWORD_INCORRECT',
      error: {
        code: 'OLD_PASSWORD_INCORRECT',
        message: '当前密码不正确',
        retryable: false,
        action: 'FIX_INPUT',
        traceId: 'trace-pw',
      },
    }, 400));
    vi.stubGlobal('fetch', fetchMock);

    const failure = await AuthApi.changePassword('wrong', 'new-secret').catch((cause: unknown) => cause);

    expect(failure).toBeInstanceOf(AuthApiError);
    expect(failure).toBeInstanceOf(AppError);
    expect(failure).toMatchObject({
      status: 400,
      code: 'OLD_PASSWORD_INCORRECT',
      message: '当前密码不正确',
      action: 'FIX_INPUT',
      traceId: 'trace-pw',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onExpired).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('changePassword 401 时刷新并携带新 Bearer 重放一次', async () => {
    setAccessToken('access-1');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ code: 'TOKEN_EXPIRED', info: '登录已过期' }, 401))
      .mockResolvedValueOnce(refreshSuccess('access-2'))
      .mockResolvedValueOnce(json({ code: '0000', info: '成功' }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(AuthApi.changePassword('old-secret', 'new-secret')).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(authHeaderOf(fetchMock.mock.calls[0])).toBe('Bearer access-1');
    expect(String(fetchMock.mock.calls[1][0])).toContain('/api/auth/refresh');
    expect(String(fetchMock.mock.calls[2][0])).toContain('/api/auth/change-password');
    expect(authHeaderOf(fetchMock.mock.calls[2])).toBe('Bearer access-2');
  });

  it('changePassword 网络失败收敛为可重试 AuthApiError', async () => {
    setAccessToken('access-1');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    await expect(AuthApi.changePassword('old-secret', 'new-secret')).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
      status: 0,
      retryable: true,
      action: 'RETRY',
    });
  });
});
