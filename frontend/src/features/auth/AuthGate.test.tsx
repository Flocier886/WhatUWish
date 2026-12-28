import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '@/app/AuthProvider';
import { setAccessToken } from '@/gateways/authTokenStore';
import { AuthGate } from './AuthGate';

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

function workspace() {
  return <div>工作台内容</div>;
}

function renderGate() {
  return render(<AuthProvider><AuthGate>{workspace()}</AuthGate></AuthProvider>);
}

function sessionBody(token: string) {
  return { accessToken: token, expiresIn: 900, account: ACCOUNT };
}

describe('AuthGate', () => {
  beforeEach(() => {
    setAccessToken(null);
    vi.unstubAllGlobals();
  });

  it('未登录时不渲染工作台，只显示登录界面', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(failure(401, 'UNAUTHENTICATED')));
    renderGate();

    await waitFor(() => expect(screen.getByRole('tab', { name: '登录' })).toBeInTheDocument());
    expect(screen.queryByText('工作台内容')).not.toBeInTheDocument();
    expect(screen.getByLabelText('登录名')).toBeInTheDocument();
  });

  it('登录成功后进入工作台', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(failure(401, 'UNAUTHENTICATED'))
      .mockResolvedValueOnce(envelope(sessionBody('access-login')));
    vi.stubGlobal('fetch', fetchMock);
    renderGate();

    await waitFor(() => expect(screen.getByRole('tab', { name: '登录' })).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('登录名'), { target: { value: 'alice' } });
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'correct-horse' } });
    fireEvent.click(screen.getByRole('button', { name: '登录' }));

    await waitFor(() => expect(screen.getByText('工作台内容')).toBeInTheDocument());
    expect(fetchMock).toHaveBeenLastCalledWith(
      expect.stringContaining('/api/auth/login'),
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('注册成功后直接进入工作台', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(failure(401, 'UNAUTHENTICATED'))
      .mockResolvedValueOnce(envelope(sessionBody('access-register')));
    vi.stubGlobal('fetch', fetchMock);
    renderGate();

    await waitFor(() => expect(screen.getByRole('tab', { name: '登录' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('tab', { name: '注册' }));
    fireEvent.change(screen.getByLabelText('登录名'), { target: { value: 'alice' } });
    fireEvent.change(screen.getByLabelText('昵称'), { target: { value: 'Alice' } });
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'correct-horse1' } });
    fireEvent.change(screen.getByLabelText('确认密码'), { target: { value: 'correct-horse1' } });
    fireEvent.click(screen.getByRole('button', { name: '创建账号' }));

    await waitFor(() => expect(screen.getByText('工作台内容')).toBeInTheDocument());
    const registerCall = fetchMock.mock.calls.find((call) => String(call[0]).includes('/api/auth/register'));
    expect(registerCall).toBeTruthy();
    expect(JSON.parse(String((registerCall![1] as RequestInit).body))).toEqual({
      loginName: 'alice', password: 'correct-horse1', nickname: 'Alice',
    });
  });

  it('登录失败时展示错误且停留在登录界面', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(failure(401, 'UNAUTHENTICATED'))
      .mockResolvedValueOnce(failure(401, 'LOGIN_FAILED'));
    vi.stubGlobal('fetch', fetchMock);
    renderGate();

    await waitFor(() => expect(screen.getByRole('tab', { name: '登录' })).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('登录名'), { target: { value: 'alice' } });
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'wrong-password' } });
    fireEvent.click(screen.getByRole('button', { name: '登录' }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('LOGIN_FAILED'));
    expect(screen.queryByText('工作台内容')).not.toBeInTheDocument();
  });
});
