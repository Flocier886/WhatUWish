import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthApi, AuthApiError } from './AuthApi';
import { subscribeSessionExpired } from './apiFetch';
import { AppError } from './app-error';
import { setAccessToken } from './authTokenStore';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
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
});
