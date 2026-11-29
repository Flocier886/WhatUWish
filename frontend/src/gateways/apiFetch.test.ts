import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch, subscribeSessionExpired } from './apiFetch';
import { getAccessToken, setAccessToken } from './authTokenStore';

const ACCOUNT = { userId: 'u-1', loginName: 'alice', nickname: 'Alice', role: 'USER' as const };

function success(body: unknown = {}) {
  return new Response(JSON.stringify({ code: '0000', info: '成功', data: body }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function unauthorized() {
  return new Response(JSON.stringify({ code: 'UNAUTHENTICATED', info: '未登录' }), {
    status: 401,
    headers: { 'Content-Type': 'application/json' },
  });
}

function refreshSuccess(token = 'access-2') {
  return new Response(JSON.stringify({
    code: '0000',
    info: '成功',
    data: { accessToken: token, expiresIn: 900, account: ACCOUNT },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function authHeaderOf(call: unknown[]): string | undefined {
  const init = call[1] as RequestInit | undefined;
  return new Headers(init?.headers).get('Authorization') ?? undefined;
}

describe('apiFetch', () => {
  beforeEach(() => {
    setAccessToken(null);
    vi.unstubAllGlobals();
  });

  it('注入 Bearer，401 后刷新成功并只重放一次', async () => {
    setAccessToken('access-1');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(refreshSuccess('access-2'))
      .mockResolvedValueOnce(success({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await apiFetch('/api/v1/runtime-events/sessions');

    expect(response.status).toBe(200);
    expect(authHeaderOf(fetchMock.mock.calls[0])).toBe('Bearer access-1');
    expect(authHeaderOf(fetchMock.mock.calls[2])).toBe('Bearer access-2');
    expect(fetchMock.mock.calls[1][0]).toContain('/api/auth/refresh');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('过期令牌 401 先静默刷新，成功后调用方看不到 AUTH_EXPIRED', async () => {
    setAccessToken('expired-1');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        code: 'TOKEN_EXPIRED',
        info: '登录已过期，请重新登录',
        error: { code: 'AUTH_EXPIRED', message: '登录已过期，请重新登录', retryable: false, action: 'LOGIN' },
      }), { status: 401, headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(refreshSuccess('access-3'))
      .mockResolvedValueOnce(success({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await apiFetch('/api/v1/runtime-events/sessions');

    expect(response.status).toBe(200);
    expect(authHeaderOf(fetchMock.mock.calls[2])).toBe('Bearer access-3');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('刷新失败时通知登录失效并保留原始 401', async () => {
    setAccessToken('access-1');
    const onExpired = vi.fn();
    const unsubscribe = subscribeSessionExpired(onExpired);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(unauthorized());
    vi.stubGlobal('fetch', fetchMock);

    const response = await apiFetch('/api/v1/runtime-events/sessions');

    expect(response.status).toBe(401);
    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(getAccessToken()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it('重放仍然 401 时不再刷新，清理令牌并通知失效', async () => {
    setAccessToken('access-1');
    const onExpired = vi.fn();
    const unsubscribe = subscribeSessionExpired(onExpired);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(refreshSuccess('access-2'))
      .mockResolvedValueOnce(unauthorized());
    vi.stubGlobal('fetch', fetchMock);

    const response = await apiFetch('/api/v1/runtime-events/sessions');

    expect(response.status).toBe(401);
    expect(getAccessToken()).toBeNull();
    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    unsubscribe();
  });

  it('并发 401 只触发一次刷新，每个请求各自重放一次', async () => {
    setAccessToken('access-1');
    let refreshCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/auth/refresh')) {
        refreshCalls += 1;
        // 让两个 401 都进入等待，再返回刷新结果，确保验证的是单飞而不是时序巧合。
        await new Promise((resolve) => setTimeout(resolve, 10));
        return refreshSuccess('access-2');
      }
      const authorization = new Headers(init?.headers).get('Authorization');
      return authorization === 'Bearer access-2' ? success() : unauthorized();
    });
    vi.stubGlobal('fetch', fetchMock);

    const [a, b] = await Promise.all([
      apiFetch('/api/v1/runtime-events/sessions'),
      apiFetch('/api/v1/runtime-events/runs/1'),
    ]);

    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(refreshCalls).toBe(1);
  });

  it('刷新与登出请求自身不触发刷新', async () => {
    const fetchMock = vi.fn().mockResolvedValue(unauthorized());
    vi.stubGlobal('fetch', fetchMock);

    expect((await apiFetch('/api/auth/refresh', { method: 'POST' })).status).toBe(401);
    expect((await apiFetch('/api/auth/logout', { method: 'POST' })).status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('登录与注册的 401 不刷新、不清令牌、不派发 session-expired', async () => {
    setAccessToken('access-1');
    const onExpired = vi.fn();
    const unsubscribe = subscribeSessionExpired(onExpired);
    const fetchMock = vi.fn().mockResolvedValue(unauthorized());
    vi.stubGlobal('fetch', fetchMock);

    expect((await apiFetch('/api/auth/login', { method: 'POST' })).status).toBe(401);
    expect((await apiFetch('/api/auth/register', { method: 'POST' })).status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(onExpired).not.toHaveBeenCalled();
    expect(getAccessToken()).toBe('access-1');
    unsubscribe();
  });
});
