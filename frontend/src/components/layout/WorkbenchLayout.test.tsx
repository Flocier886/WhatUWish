import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { App } from '@/app/App';
import { AuthContext, type AuthContextValue } from '@/app/auth-context';
import { DemoRuntimeDataSource } from '@/mocks/DemoRuntimeDataSource';

const noop = async () => undefined;
const authenticated: AuthContextValue = {
  status: 'authenticated',
  account: { userId: 'u-1', loginName: 'alice', nickname: 'Alice', role: 'USER' },
  accessToken: 'access-test',
  login: noop,
  register: noop,
  logout: noop,
  logoutAll: noop,
  changePassword: noop,
};

function renderApp() {
  return render(
    <AuthContext.Provider value={authenticated}>
      <MemoryRouter initialEntries={['/']}>
        <App dataSource={new DemoRuntimeDataSource()} />
      </MemoryRouter>
    </AuthContext.Provider>,
  );
}

describe('WorkbenchLayout 移动抽屉 Esc 分层', () => {
  beforeEach(() => {
    window.localStorage.removeItem('runtime-active-session-id');
    window.sessionStorage.removeItem('runtime-active-session-id');
  });

  it('T-229：抽屉内账号菜单 Esc 只关菜单、保留抽屉并归还账号按钮焦点；下一次 Esc 才关抽屉', async () => {
    renderApp();
    await waitFor(() => expect(screen.getByRole('heading', { name: '把目标交给会持续执行的 Agent' })).toBeInTheDocument());

    const opener = screen.getByRole('button', { name: '打开会话导航' });
    fireEvent.click(opener);
    const drawer = await screen.findByRole('dialog', { name: '会话导航' });
    const account = within(drawer).getByRole('button', { name: /账号菜单/ });
    account.focus();
    fireEvent.click(account);
    expect(screen.getByRole('menu', { name: '账号菜单' })).toBeInTheDocument();

    fireEvent.keyDown(account, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: '账号菜单' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: '会话导航' })).toBeInTheDocument();
    expect(account).toHaveFocus();

    fireEvent.keyDown(account, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '会话导航' })).not.toBeInTheDocument());
    await waitFor(() => expect(opener).toHaveFocus());
  });
});
