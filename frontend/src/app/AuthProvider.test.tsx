import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from './AuthProvider';
import { useAuth } from './useAuth';
import { getAccessToken, setAccessToken } from '@/gateways/authTokenStore';

const ACCOUNT = { userId: 'u-1', loginName: 'alice', nickname: 'Alice', role: 'USER' as const };

function envelope(data: unknown) {
  return new Response(JSON.stringify({ code: '0000', info: '成功', data }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function failure(status: number, code: string) {
  return new Response(JSON.stringify({ code, info: code }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function Probe() {
  const auth = useAuth();
  return (
    <div>
      <span data-testid="status">{auth.status}</span>
      <span data-testid="nickname">{auth.account?.nickname ?? ''}</span>
      <span data-testid="token">{auth.accessToken ?? ''}</span>
      <button onClick={() => void auth.login('alice', 'correct-horse')}>login</button>
    </div>
  );
}

function renderProvider() {
  return render(<AuthProvider><Probe /></AuthProvider>);
}

describe('AuthProvider', () => {
  beforeEach(() => {
    setAccessToken(null);
    vi.unstubAllGlobals();
  });

  it('启动刷新成功后进入已登录状态并保存内存令牌', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      envelope({ accessToken: 'access-1', expiresIn: 900, account: ACCOUNT }),
    );
    vi.stubGlobal('fetch', fetchMock);
    renderProvider();

    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('authenticated'));
    expect(screen.getByTestId('nickname')).toHaveTextContent('Alice');
    expect(screen.getByTestId('token')).toHaveTextContent('access-1');
    expect(getAccessToken()).toBe('access-1');
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/auth/refresh'),
      expect.objectContaining({ method: 'POST', credentials: 'include' }),
    );
  });

  it('刷新返回 401 时进入未登录状态且不保留令牌', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(failure(401, 'UNAUTHENTICATED')));
    renderProvider();

    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('anonymous'));
    expect(screen.getByTestId('token')).toHaveTextContent('');
    expect(getAccessToken()).toBeNull();
  });

  it('刷新网络失败时进入未登录状态', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    renderProvider();

    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('anonymous'));
    expect(screen.getByTestId('nickname')).toHaveTextContent('');
  });

  it('登录成功后切换为已登录状态', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(failure(401, 'UNAUTHENTICATED'))
      .mockResolvedValueOnce(envelope({ accessToken: 'access-2', expiresIn: 900, account: ACCOUNT }));
    vi.stubGlobal('fetch', fetchMock);
    renderProvider();
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('anonymous'));

    fireEvent.click(screen.getByRole('button', { name: 'login' }));

    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('authenticated'));
    expect(screen.getByTestId('token')).toHaveTextContent('access-2');
    expect(fetchMock).toHaveBeenLastCalledWith(
      expect.stringContaining('/api/auth/login'),
      expect.objectContaining({ method: 'POST' }),
    );
  });
});
