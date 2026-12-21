import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { App } from '@/app/App';
import { AuthContext, type AuthContextValue } from '@/app/auth-context';
import { DemoRuntimeDataSource } from '@/mocks/DemoRuntimeDataSource';
import { DESKTOP_NAV_COLLAPSED_STORAGE_KEY } from './WorkbenchLayout';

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
    window.localStorage.removeItem(DESKTOP_NAV_COLLAPSED_STORAGE_KEY);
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

describe('WorkbenchLayout 桌面侧栏折叠（T-20261218-404）', () => {
  beforeEach(() => {
    window.localStorage.removeItem('runtime-active-session-id');
    window.sessionStorage.removeItem('runtime-active-session-id');
    window.localStorage.removeItem(DESKTOP_NAV_COLLAPSED_STORAGE_KEY);
  });

  it('桌面默认展开，收起为窄轨道并持久化，再次展开恢复', async () => {
    renderApp();
    await waitFor(() => expect(screen.getByRole('heading', { name: '把目标交给会持续执行的 Agent' })).toBeInTheDocument());

    const desktopNav = screen.getByRole('complementary', { name: '会话导航' });
    const collapse = within(desktopNav).getByRole('button', { name: '收起会话导航' });
    expect(collapse).toHaveAttribute('aria-expanded', 'true');
    expect(within(desktopNav).getByRole('button', { name: '新建对话' })).toBeInTheDocument();

    fireEvent.click(collapse);
    const expand = await screen.findByRole('button', { name: '展开会话导航' });
    expect(expand).toHaveAttribute('aria-expanded', 'false');
    expect(expand).toHaveFocus();
    expect(screen.getByRole('complementary', { name: '会话导航' })).toHaveClass('wb-rail-collapsed');
    expect(screen.queryByRole('button', { name: '新建对话' })).not.toBeInTheDocument();
    expect(window.localStorage.getItem(DESKTOP_NAV_COLLAPSED_STORAGE_KEY)).toBe('true');

    fireEvent.click(expand);
    const collapseAgain = await screen.findByRole('button', { name: '收起会话导航' });
    expect(collapseAgain).toHaveAttribute('aria-expanded', 'true');
    expect(collapseAgain).toHaveFocus();
    expect(screen.getByRole('complementary', { name: '会话导航' })).not.toHaveClass('wb-rail-collapsed');
    expect(screen.getByRole('button', { name: '新建对话' })).toBeInTheDocument();
    expect(window.localStorage.getItem(DESKTOP_NAV_COLLAPSED_STORAGE_KEY)).toBe('false');
  });

  it('重新挂载时恢复已收起的偏好', async () => {
    window.localStorage.setItem(DESKTOP_NAV_COLLAPSED_STORAGE_KEY, 'true');
    renderApp();
    await waitFor(() => expect(screen.getByRole('heading', { name: '把目标交给会持续执行的 Agent' })).toBeInTheDocument());
    expect(await screen.findByRole('button', { name: '展开会话导航' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '新建对话' })).not.toBeInTheDocument();
  });

  it('移动端抽屉不显示折叠控件且始终展开', async () => {
    renderApp();
    await waitFor(() => expect(screen.getByRole('heading', { name: '把目标交给会持续执行的 Agent' })).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: '打开会话导航' }));
    const drawer = await screen.findByRole('dialog', { name: '会话导航' });
    expect(within(drawer).getByRole('button', { name: '新建对话' })).toBeInTheDocument();
    expect(within(drawer).queryByRole('button', { name: '收起会话导航' })).not.toBeInTheDocument();
    expect(within(drawer).queryByRole('button', { name: '展开会话导航' })).not.toBeInTheDocument();
  });
});
