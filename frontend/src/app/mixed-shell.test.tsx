import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { App } from './App';
import { AuthContext, type AuthContextValue } from './auth-context';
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

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname + location.search}</output>;
}

function renderApp(entry: string) {
  return render(
    <AuthContext.Provider value={authenticated}>
      <MemoryRouter initialEntries={[entry]}>
        <App dataSource={new DemoRuntimeDataSource()} />
        <LocationProbe />
      </MemoryRouter>
    </AuthContext.Provider>,
  );
}

/** 打开检查器，等浮层出现；返回触发按钮。 */
async function openInspector() {
  const trigger = screen.getByRole('button', { name: '打开检查器' });
  fireEvent.click(trigger);
  const dialog = await screen.findByRole('dialog', { name: '运行详情' }, { timeout: 4000 });
  return { trigger, dialog };
}

async function waitForInspectorClosed() {
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '运行详情' })).not.toBeInTheDocument());
}

describe('混合外壳结构', () => {
  beforeEach(() => {
    window.localStorage.removeItem('whatuwish:desktop-nav-collapsed');
    window.localStorage.removeItem('runtime-active-session-id');
    window.sessionStorage.removeItem('runtime-active-session-id');
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
  });

  it('桌面侧栏默认展开，折叠后可恢复品牌、新建、最近会话与账号', async () => {
    renderApp('/');

    await waitFor(() => expect(screen.getByRole('heading', { name: '把目标交给会持续执行的 Agent' })).toBeInTheDocument());
    const rail = screen.getByRole('complementary', { name: '会话导航' });
    expect(within(rail).getByText('WhatUWish')).toBeInTheDocument();
    expect(within(rail).getByRole('button', { name: '新建对话' })).toBeInTheDocument();
    expect(within(rail).getByRole('navigation', { name: '会话列表' })).toBeInTheDocument();
    expect(within(rail).getByRole('button', { name: /账号菜单/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '收起会话导航' }));
    expect(screen.queryByRole('navigation', { name: '会话列表' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '展开会话导航' }));
    expect(screen.getByRole('navigation', { name: '会话列表' })).toBeVisible();
    expect(screen.getByRole('button', { name: '收起会话导航' })).toHaveFocus();
    // 首页与侧栏不重复渲染最近会话。
    expect(screen.queryByRole('region', { name: '最近会话' })).not.toBeInTheDocument();
  });

  it('检查器打开时记录主对话滚动位置，关闭后恢复并聚焦触发按钮', async () => {
    renderApp('/c/session-demo-001');
    await waitFor(() => expect(screen.getByRole('region', { name: '当前会话消息' })).toBeInTheDocument(), { timeout: 4000 });

    const conversation = screen.getByTestId('conversation-scroll');
    Object.defineProperty(conversation, 'scrollTop', { configurable: true, writable: true, value: 240 });

    const { trigger, dialog } = await openInspector();
    expect(dialog).toHaveClass('wb-inspector-panel');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByTestId('inspector-scrim')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: '关闭运行详情' }));
    await waitForInspectorClosed();

    expect(screen.getByTestId('location')).toHaveTextContent(/^\/c\/session-demo-001$/);
    expect(conversation.scrollTop).toBe(240);
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('Esc 关闭检查器并恢复焦点', async () => {
    renderApp('/c/session-demo-001?panel=overview');
    await waitFor(() => expect(screen.getByRole('region', { name: '当前会话消息' })).toBeInTheDocument(), { timeout: 4000 });

    // 浮层打开时顶栏在 Radix 背景遮罩内被 aria-hidden，按隐藏元素查询取回触发按钮。
    const trigger = screen.getByRole('button', { name: '关闭检查器', hidden: true });
    await screen.findByRole('dialog', { name: '运行详情' }, { timeout: 4000 });
    fireEvent.keyDown(document, { key: 'Escape' });

    await waitForInspectorClosed();
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/c\/session-demo-001$/);
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('点击遮罩关闭检查器，保留会话 URL', async () => {
    renderApp('/c/session-demo-001');
    await waitFor(() => expect(screen.getByRole('region', { name: '当前会话消息' })).toBeInTheDocument(), { timeout: 4000 });

    await openInspector();
    fireEvent.mouseDown(screen.getByTestId('inspector-scrim'));

    await waitForInspectorClosed();
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/c\/session-demo-001$/);
  });

  it('窄屏抽屉提供模态语义、Esc 关闭并把焦点还给打开按钮', async () => {
    renderApp('/');
    await waitFor(() => expect(screen.getByRole('heading', { name: '把目标交给会持续执行的 Agent' })).toBeInTheDocument());

    const opener = screen.getByRole('button', { name: '打开会话导航' });
    fireEvent.click(opener);
    const drawer = await screen.findByRole('dialog', { name: '会话导航' });
    expect(drawer).toHaveAttribute('aria-modal', 'true');
    await waitFor(() => expect(within(drawer).getByRole('button', { name: '关闭会话导航' })).toHaveFocus());

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '会话导航' })).not.toBeInTheDocument());
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it('离线时显示外壳横幅，输入区仍可用', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    renderApp('/');

    await waitFor(() => expect(screen.getByRole('heading', { name: '把目标交给会持续执行的 Agent' })).toBeInTheDocument());
    expect(screen.getByText('网络已断开')).toBeInTheDocument();
    expect(screen.getByText('草稿会保存在本机，恢复网络后可以继续发送。')).toBeInTheDocument();
    expect(screen.getByLabelText('消息')).not.toBeDisabled();

    act(() => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(screen.queryByText('网络已断开')).not.toBeInTheDocument());
    expect(screen.getByLabelText('消息')).not.toBeDisabled();
  });
});
