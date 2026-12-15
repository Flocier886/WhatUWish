import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '@/app/AuthProvider';
import { AuthContext, type AuthContextValue } from '@/app/auth-context';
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

function renderRoleMenu(role: 'USER' | 'ADMIN') {
  const noop = async () => undefined;
  const logoutAll = vi.fn(async () => undefined);
  const auth: AuthContextValue = {
    status: 'authenticated',
    account: { userId: 'u-1', loginName: 'alice', nickname: 'Alice', role },
    accessToken: 'access-test',
    login: noop,
    register: noop,
    logout: noop,
    logoutAll,
    changePassword: noop,
  };
  render(<AuthContext.Provider value={auth}><AccountMenu /></AuthContext.Provider>);
  return { logoutAll };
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

    fireEvent.click(screen.getByRole('button', { name: /账号菜单/ }));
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
    fireEvent.click(screen.getByRole('button', { name: /账号菜单/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: '登出' }));

    await waitFor(() => expect(screen.getByRole('tab', { name: '登录' })).toBeInTheDocument());
    expect(getAccessToken()).toBeNull();
  });

  it('普通成员不渲染管理分组与管理动作', () => {
    renderRoleMenu('USER');
    // 可访问名称包含按钮内可见的昵称与登录名。
    expect(screen.getByRole('button', { name: '账号菜单 Alice alice' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /账号菜单/ }));

    expect(screen.getByText('Alice · 成员')).toBeInTheDocument();
    expect(screen.queryByText('管理')).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: '退出所有设备' })).not.toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '登出' })).toBeInTheDocument();
  });

  it('管理员渲染管理分组，管理动作可用且不报错', () => {
    const { logoutAll } = renderRoleMenu('ADMIN');
    fireEvent.click(screen.getByRole('button', { name: /账号菜单/ }));

    expect(screen.getByText('Alice · 管理员')).toBeInTheDocument();
    expect(screen.getByText('管理')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: '退出所有设备' }));
    expect(logoutAll).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('T-229：Esc 只关闭账号菜单、归还触发按钮焦点，不触发外层 Esc', () => {
    renderRoleMenu('USER');
    const trigger = screen.getByRole('button', { name: /账号菜单/ });
    const outer = vi.fn();
    document.addEventListener('keydown', outer);
    try {
      trigger.focus();
      fireEvent.click(trigger);
      expect(screen.getByRole('menu', { name: '账号菜单' })).toBeInTheDocument();
      expect(trigger).toHaveAttribute('aria-expanded', 'true');

      fireEvent.keyDown(trigger, { key: 'Escape' });
      expect(screen.queryByRole('menu', { name: '账号菜单' })).not.toBeInTheDocument();
      expect(trigger).toHaveAttribute('aria-expanded', 'false');
      expect(trigger).toHaveFocus();
      expect(outer).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener('keydown', outer);
    }
  });
});
