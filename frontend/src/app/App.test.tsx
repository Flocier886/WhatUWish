import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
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

function NavProbe() {
  const navigate = useNavigate();
  return <>
    <button type="button" onClick={() => navigate('/c/session-demo-001')}>去会话</button>
    <button type="button" onClick={() => navigate('/c/session-demo-001/runs/run-history-5')}>去深链</button>
  </>;
}

function renderApp(entry: string, dataSource = new DemoRuntimeDataSource()) {
  return render(
    <AuthContext.Provider value={authenticated}>
      <MemoryRouter initialEntries={[entry]}>
        <App dataSource={dataSource} />
        <LocationProbe />
        <NavProbe />
      </MemoryRouter>
    </AuthContext.Provider>,
  );
}

describe('App routes', () => {
  beforeEach(() => {
    window.localStorage.removeItem('whatuwish:desktop-nav-collapsed');
    window.localStorage.removeItem('runtime-active-session-id');
    window.sessionStorage.removeItem('runtime-active-session-id');
  });

  it('首页展示欢迎、建议，最近会话只在侧栏出现', async () => {
    renderApp('/');

    await waitFor(() => expect(screen.getByRole('heading', { name: '把目标交给会持续执行的 Agent' })).toBeInTheDocument());
    expect(screen.getByText('搜索最近一周的 AI 行业动态')).toBeInTheDocument();
    expect(within(screen.getByLabelText('建议提示')).getAllByRole('button')).toHaveLength(4);
    expect(screen.queryByRole('region', { name: '当前会话消息' })).not.toBeInTheDocument();
    // T-27：首页不再重复最近会话列表；最近会话只保留在侧栏。
    expect(screen.queryByRole('region', { name: '最近会话' })).not.toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: '会话列表' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '收起会话导航' }));
    expect(screen.queryByRole('navigation', { name: '会话列表' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '展开会话导航' }));
    expect(screen.getByRole('navigation', { name: '会话列表' })).toBeVisible();
    expect(screen.getByRole('button', { name: '收起会话导航' })).toHaveFocus();
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/);
  });

  it('/c/:sessionId 深链恢复会话消息', async () => {
    renderApp('/c/session-demo-001');

    await waitFor(() => expect(screen.getByRole('region', { name: '当前会话消息' })).toBeInTheDocument(), { timeout: 4000 });
    expect(screen.getByTestId('location')).toHaveTextContent('/c/session-demo-001');
  });

  it('/c/:sessionId/runs/:runId 深链打开检查器并保持 URL', async () => {
    renderApp('/c/session-demo-001/runs/run-history-success');

    await waitFor(() => expect(screen.getByRole('dialog', { name: '运行详情' })).toBeInTheDocument(), { timeout: 4000 });
    expect(screen.getByTestId('location')).toHaveTextContent('/c/session-demo-001/runs/run-history-success');
  });

  it('检查器开关同步 panel 参数，关闭后删除查询串', async () => {
    renderApp('/c/session-demo-001');

    await waitFor(() => expect(screen.getByRole('region', { name: '当前会话消息' })).toBeInTheDocument(), { timeout: 4000 });
    fireEvent.click(screen.getByRole('button', { name: '打开检查器' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/c/session-demo-001?panel=process'));
    fireEvent.click(screen.getByRole('button', { name: '关闭运行详情' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/c\/session-demo-001$/));
  });

  it('检查器按 URL panel 选中，旧 overview 兼容为 process', async () => {
    const { unmount } = renderApp('/c/session-demo-001?panel=overview');
    await waitFor(() => expect(screen.getByRole('tab', { name: /过程/ })).toHaveAttribute('aria-selected', 'true'));
    expect(screen.queryByRole('tab', { name: /概览/ })).not.toBeInTheDocument();
    unmount();

    renderApp('/c/session-demo-001?panel=process');
    await waitFor(() => expect(screen.getByRole('tab', { name: /过程/ })).toHaveAttribute('aria-selected', 'true'));

    fireEvent.click(screen.getByRole('tab', { name: /产物/ }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/c/session-demo-001?panel=artifacts'));
  });

  it('旧 panel=activity 落到 process，desktop 无接管时降级概览并给出说明', async () => {
    const { unmount } = renderApp('/c/session-demo-001?panel=activity');
    await waitFor(() => expect(screen.getByRole('tab', { name: /过程/ })).toHaveAttribute('aria-selected', 'true'));
    unmount();

    renderApp('/c/session-demo-001?panel=desktop');
    await waitFor(() => expect(screen.getByText('该桌面接管已结束')).toBeInTheDocument());
    expect(screen.queryByRole('tab', { name: /桌面/ })).not.toBeInTheDocument();
  });

  it('深链首屏分页之外的 Run 会定向解析，而不是误报不存在', async () => {
    renderApp('/c/session-demo-001/runs/run-history-6');

    await waitFor(() => expect(screen.getByRole('dialog', { name: '运行详情' })).toBeInTheDocument(), { timeout: 6000 });
    expect(screen.queryByText('运行不存在或已删除')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/c/session-demo-001/runs/run-history-6');
  });

  it('深链其他会话的 Run 仍显示不存在，不串会话', async () => {
    renderApp('/c/session-demo-001/runs/run-history-5');

    expect(await screen.findByText('运行不存在或已删除', undefined, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/c/session-demo-001/runs/run-history-5');
  });

  it('离开检查器后再次进入同一深链会重新解析，不停在加载中', async () => {
    renderApp('/c/session-demo-001/runs/run-history-5');

    expect(await screen.findByText('运行不存在或已删除', undefined, { timeout: 4000 })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '关闭运行详情' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/c\/session-demo-001$/));
    expect(screen.queryByText('运行不存在或已删除')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '去深链' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/c/session-demo-001/runs/run-history-5'));
    expect(await screen.findByText('运行不存在或已删除', undefined, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.queryByText('正在加载运行记录…')).not.toBeInTheDocument();
  });

  it('会话不存在时“新建会话”回到首页输入区，不预建服务端会话', async () => {
    const source = new DemoRuntimeDataSource();
    const create = vi.spyOn(source, 'createSession');
    renderApp('/c/missing-session', source);

    await screen.findByRole('heading', { name: '会话不存在或已被删除' });
    fireEvent.click(screen.getByRole('button', { name: '新建会话' }));

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/));
    expect(await screen.findByLabelText('消息')).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it('/new 重定向到首页新对话输入区，不创建服务端会话', async () => {
    const source = new DemoRuntimeDataSource();
    const create = vi.spyOn(source, 'createSession');
    renderApp('/new', source);

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/));
    expect(await screen.findByRole('heading', { name: '把目标交给会持续执行的 Agent' })).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it('/images 新建失败时在触发处显示原因', async () => {
    const source = new DemoRuntimeDataSource();
    vi.spyOn(source, 'createSession').mockRejectedValueOnce(new Error('服务暂时不可用'));
    renderApp('/images', source);

    const workbench = await screen.findByRole('region', { name: '图片生成工作台' });
    fireEvent.click(within(workbench).getByRole('button', { name: '新建对话' }));

    expect(await screen.findByText('服务暂时不可用')).toBeInTheDocument();
  });

  it('归档会话可只读打开，输入区禁用并提示', async () => {
    const source = new DemoRuntimeDataSource();
    await source.updateSession('session-demo-001', { archived: true });
    renderApp('/c/session-demo-001', source);

    expect(await screen.findByText('此会话已归档，取消归档后可继续。', undefined, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByLabelText('消息')).toBeDisabled();
  });

  it('会话不存在时保留 URL 并显示明确空态', async () => {
    renderApp('/c/missing-session');

    expect(await screen.findByRole('heading', { name: '会话不存在或已被删除' })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/c/missing-session');
    expect(screen.getByRole('button', { name: '回工作台' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新建会话' })).toBeInTheDocument();
  });

  it('/artifacts 与 /files 是独立路由并渲染真实库页面', async () => {
    const { unmount } = renderApp('/artifacts');

    expect(await screen.findByRole('heading', { name: '产物库' })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/artifacts');
    unmount();

    renderApp('/files');
    expect(await screen.findByRole('heading', { name: '文件库' })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/files');
  });

  it('/images 是独立路由并渲染图片工作台', async () => {
    renderApp('/images');

    expect(await screen.findByRole('region', { name: '图片生成工作台' })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/images');
  });

  it('未知路径显示 404，两个入口可用且保留工作台外壳（D112）', async () => {
    renderApp('/does-not-exist');

    expect(await screen.findByRole('heading', { name: '页面不存在' })).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: '会话导航' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '回工作台' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新建会话' })).toBeInTheDocument();
  });

  it('已登录访问 /login 重定向到首页', async () => {
    renderApp('/login');

    await waitFor(() => expect(screen.getByRole('heading', { name: '把目标交给会持续执行的 Agent' })).toBeInTheDocument());
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/);
  });

  it('会话页“新建对话”回到首页输入区，不再预建空会话', async () => {
    const source = new DemoRuntimeDataSource();
    const create = vi.spyOn(source, 'createSession');
    renderApp('/c/session-demo-001', source);

    await waitFor(() => expect(screen.getByRole('region', { name: '当前会话消息' })).toBeInTheDocument(), { timeout: 4000 });
    fireEvent.click(screen.getByRole('button', { name: '新建对话' }));

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/));
    expect(create).not.toHaveBeenCalled();
  });

  it('首页首次发送自动建会话并把 URL 更新到 /c/:id', async () => {
    renderApp('/');

    const sendButton = await screen.findByRole('button', { name: '发送消息' });
    await waitFor(() => expect(sendButton).not.toBeDisabled());
    fireEvent.change(screen.getByLabelText('消息'), { target: { value: '把本周课程反馈整理成行动建议。' } });
    fireEvent.click(sendButton);

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/c/session-live-1'), { timeout: 4000 });
  });
});
