import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { App } from './App';
import { AuthContext, type AuthContextValue } from './auth-context';
import { DemoRuntimeDataSource } from '@/mocks/DemoRuntimeDataSource';
import { implementedTargets } from '@/features/command/command-targets';

const noop = async () => undefined;
const baseAuth: AuthContextValue = {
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

function renderApp(entry = '/', role: 'USER' | 'ADMIN' = 'USER') {
  const auth = { ...baseAuth, account: { ...baseAuth.account!, role } };
  return render(
    <AuthContext.Provider value={auth}>
      <MemoryRouter initialEntries={[entry]}>
        <App dataSource={new DemoRuntimeDataSource()} />
        <LocationProbe />
      </MemoryRouter>
    </AuthContext.Provider>,
  );
}

async function openCommand() {
  fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
  const dialog = await screen.findByRole('dialog', { name: '搜索或命令' });
  return { dialog, input: within(dialog).getByRole('combobox', { name: '搜索会话、库或命令' }) };
}

describe('T-28 命令面板与库/能力入口', () => {
  beforeEach(() => {
    window.localStorage.removeItem('runtime-active-session-id');
    window.sessionStorage.removeItem('runtime-active-session-id');
  });

  it('Ctrl+K/⌘K 打开并聚焦输入框，Esc 关闭后焦点回到触发按钮', async () => {
    renderApp('/');
    await waitFor(() => expect(screen.getByRole('heading', { name: '把目标交给会持续执行的 Agent' })).toBeInTheDocument());

    const trigger = screen.getByRole('button', { name: /搜索或命令/ });
    // T-32：可访问名包含可见文本与 ⌘K，避免 label-content-name-mismatch；保留 aria-keyshortcuts。
    expect(trigger).toHaveAttribute('aria-label', '搜索或命令 ⌘K');
    expect(trigger).toHaveAttribute('aria-keyshortcuts', 'Control+K Meta+K');
    expect(within(trigger).getByText('⌘K')).toBeVisible();
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    const dialog = await screen.findByRole('dialog', { name: '搜索或命令' });
    const input = within(dialog).getByRole('combobox', { name: '搜索会话、库或命令' });
    expect(input).toHaveFocus();
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/);

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '搜索或命令' })).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('输入过滤最近会话与已实现页面，↑↓/Enter 导航', async () => {
    renderApp('/');
    expect((await screen.findAllByText('课程反馈行动建议')).length).toBeGreaterThan(0);

    const { dialog, input } = await openCommand();
    // 空输入：两个已实现入口 + 最近会话。
    expect(within(dialog).getAllByRole('option').length).toBeGreaterThan(2);

    fireEvent.change(input, { target: { value: '图片' } });
    const pageOptions = within(dialog).getAllByRole('option');
    expect(pageOptions).toHaveLength(1);
    expect(pageOptions[0]).toHaveTextContent('图片生成');
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/images$/));
  });

  it('最近会话过滤最多 5 条，↑↓ 选择后 Enter 进入该会话', async () => {
    renderApp('/');
    expect((await screen.findAllByText('课程反馈行动建议')).length).toBeGreaterThan(0);

    const { dialog, input } = await openCommand();
    fireEvent.change(input, { target: { value: '课程' } });

    const options = within(dialog).getAllByRole('option');
    expect(options.length).toBeLessThanOrEqual(5);
    expect(options[0]).toHaveTextContent('课程反馈行动建议');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/c\/session-demo-002$/));
  });

  it('点击遮罩关闭命令面板并保留当前 URL', async () => {
    renderApp('/');
    expect((await screen.findAllByText('课程反馈行动建议')).length).toBeGreaterThan(0);
    const trigger = screen.getByRole('button', { name: /搜索或命令/ });
    await openCommand();

    fireEvent.mouseDown(screen.getByTestId('command-scrim'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '搜索或命令' })).not.toBeInTheDocument());
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/);
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('侧栏搜索框不再显示 Ctrl K 提示，搜索保留且快捷键仍打开命令面板', async () => {
    renderApp('/');
    expect((await screen.findAllByText('课程反馈行动建议')).length).toBeGreaterThan(0);

    expect(screen.getByLabelText('按标题搜索会话')).toBeInTheDocument();
    expect(screen.queryByText('Ctrl K')).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(await screen.findByRole('dialog', { name: '搜索或命令' })).toBeInTheDocument();
  });

  it('无匹配时给出空态，输入仍可继续过滤', async () => {
    renderApp('/');
    await waitFor(() => expect(screen.getByRole('button', { name: /搜索或命令/ })).toBeInTheDocument());

    const { dialog, input } = await openCommand();
    fireEvent.change(input, { target: { value: 'zzz-no-match' } });
    expect(within(dialog).getByText('没有匹配的会话或页面')).toBeInTheDocument();
    expect(input).toHaveValue('zzz-no-match');
  });

  it('命令面板不改变会话 URL；检查器打开时只关闭面板并保留检查器', async () => {
    renderApp('/c/session-demo-001?panel=overview');
    await waitFor(() => expect(screen.getByRole('dialog', { name: '运行详情' })).toBeInTheDocument(), { timeout: 4000 });

    const { input } = await openCommand();
    expect(screen.getByTestId('location')).toHaveTextContent('/c/session-demo-001?panel=overview');
    fireEvent.keyDown(input, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('dialog', { name: '搜索或命令' })).not.toBeInTheDocument());
    expect(screen.getByTestId('location')).toHaveTextContent('/c/session-demo-001?panel=overview');
    expect(screen.getByRole('dialog', { name: '运行详情' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: /搜索或命令/, hidden: true })).toHaveFocus());
  });

  it('顶栏“更多”与命令面板使用同一入口清单，顺序一致且无死链', async () => {
    renderApp('/');
    await waitFor(() => expect(screen.getByRole('button', { name: '更多入口' })).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: '更多入口' }));
    const menu = await screen.findByRole('menu', { name: '更多入口' });
    // 菜单必须脱离 .wb-topbar 的 backdrop-filter 层叠上下文，直接挂到 body。
    expect(menu.parentElement).toBe(document.body);
    expect(menu.closest('.wb-topbar')).toBeNull();
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent ?? ''))
      .toEqual(implementedTargets.map((target) => `${target.label}${target.description}`));
    for (const path of ['/artifacts', '/images', '/files', '/knowledge', '/sop', '/agents', '/featured']) {
      expect(within(menu).queryByText(path)).not.toBeInTheDocument();
    }
    expect(within(menu).queryByText('即将开放')).not.toBeInTheDocument();

    // Esc 关闭菜单并把焦点还给触发按钮。
    const trigger = screen.getByRole('button', { name: '更多入口' });
    fireEvent.keyDown(menu, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu', { name: '更多入口' })).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();

    // 命令面板入口顺序/文案与菜单一致，且不暴露路径或工程用语。
    const { dialog } = await openCommand();
    expect(within(dialog).getByText('库与能力')).toBeInTheDocument();
    expect(within(dialog).queryByText(/已实现路由/)).not.toBeInTheDocument();
    for (const path of ['/artifacts', '/files', '/images']) {
      expect(within(dialog).queryByText(path)).not.toBeInTheDocument();
    }
    const commandLabels = within(dialog).getAllByRole('option')
      .slice(0, implementedTargets.length)
      .map((option) => option.textContent ?? '');
    expect(commandLabels).toEqual(implementedTargets.map((target) => `${target.label}${target.description}`));
  });

  it('“更多”菜单可导航到 /artifacts、/files 与 /images，路由真实存在', async () => {
    renderApp('/');
    await waitFor(() => expect(screen.getByRole('button', { name: '更多入口' })).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: '更多入口' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /产物库/ }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/artifacts$/));
    expect(await screen.findByRole('heading', { name: '产物库' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '更多入口' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /文件库/ }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/files$/));
    expect(await screen.findByRole('heading', { name: '文件库' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '更多入口' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /图片生成/ }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/images$/));
    expect(await screen.findByRole('region', { name: '图片生成工作台' })).toBeInTheDocument();
  });

  it('390 命令面板的宽度、最大高度与滚动契约写在现有样式表', () => {
    const css = readFileSync('src/styles/workbench.css', 'utf8');
    expect(css).toMatch(/\.wb-command-panel\s*\{[^}]*width:\s*min\(640px, calc\(100% - 20px\)\)/s);
    expect(css).toMatch(/\.wb-command-panel\s*\{[^}]*max-height:\s*72dvh/s);
    expect(css).toMatch(/\.wb-command-body\s*\{[^}]*overflow:\s*auto/s);
    expect(css).toMatch(/@media \(max-width: 560px\)[\s\S]*\.wb-command-panel\s*\{[^}]*width:\s*calc\(100% - 20px\)/s);
    expect(css).toMatch(/\.wb-command-body\s*\{[^}]*overscroll-behavior:\s*contain/s);
  });

  it('回归：命令入口不破坏首页去重、会话切换与检查器开关', async () => {
    renderApp('/');
    expect((await screen.findAllByText('课程反馈行动建议')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('region', { name: '最近会话' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /搜索或命令/ }));
    const dialog = await screen.findByRole('dialog', { name: '搜索或命令' });
    fireEvent.click(within(dialog).getByRole('option', { name: /课程反馈行动建议/ }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/c\/session-demo-001$/));

    const inspectorTrigger = await screen.findByRole('button', { name: '打开检查器' });
    fireEvent.click(inspectorTrigger);
    await waitFor(() => expect(screen.getByRole('dialog', { name: '运行详情' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '关闭运行详情' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '运行详情' })).not.toBeInTheDocument());
  });
});
