import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '@/app/AuthProvider';
import { getAccessToken, setAccessToken } from '@/gateways/authTokenStore';
import { AccountMenu } from './AccountMenu';
import { AuthGate } from './AuthGate';

const ACCOUNT = { userId: 'u-1', loginName: 'alice', nickname: 'Alice', role: 'USER' as const };

function envelope(data?: unknown) {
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

function renderMenu() {
  return render(
    <AuthProvider>
      <AuthGate><AccountMenu /></AuthGate>
    </AuthProvider>,
  );
}

describe('AccountMenu', () => {
  beforeEach(() => {
    setAccessToken(null);
    vi.unstubAllGlobals();
  });

  it('展示当前账号，登出后清理内存令牌并回到登录界面', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/auth/refresh')) return failure(401, 'UNAUTHENTICATED');
      if (url.includes('/api/auth/login')) return envelope({ accessToken: 'access-login', expiresIn: 900, account: ACCOUNT });
      if (url.includes('/api/auth/logout')) return envelope();
      throw new Error(`unexpected request ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderMenu();

    await waitFor(() => expect(screen.getByRole('tab', { name: '登录' })).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('登录名'), { target: { value: 'alice' } });
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'correct-horse' } });
    fireEvent.click(screen.getByRole('button', { name: '登录' }));

    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument());
    expect(getAccessToken()).toBe('access-login');

    fireEvent.click(screen.getByRole('button', { name: '账号菜单' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '登出' }));

    await waitFor(() => expect(screen.getByRole('tab', { name: '登录' })).toBeInTheDocument());
    expect(screen.queryByText('Alice')).not.toBeInTheDocument();
    expect(getAccessToken()).toBeNull();
    expect(fetchMock.mock.calls.some((call) => String(call[0]).includes('/api/auth/logout'))).toBe(true);
  });

  it('登出请求失败时仍回到登录界面', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/auth/refresh')) return failure(401, 'UNAUTHENTICATED');
      if (url.includes('/api/auth/login')) return envelope({ accessToken: 'access-login', expiresIn: 900, account: ACCOUNT });
      return failure(500, 'SERVER_ERROR');
    }));
    renderMenu();

    await waitFor(() => expect(screen.getByRole('tab', { name: '登录' })).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('登录名'), { target: { value: 'alice' } });
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'correct-horse' } });
    fireEvent.click(screen.getByRole('button', { name: '登录' }));

    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '账号菜单' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '登出' }));

    await waitFor(() => expect(screen.getByRole('tab', { name: '登录' })).toBeInTheDocument());
    expect(getAccessToken()).toBeNull();
  });
});
