import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { App } from '@/app/App';
import { AuthContext, type AuthContextValue } from '@/app/auth-context';
import { DemoRuntimeDataSource } from '@/mocks/DemoRuntimeDataSource';
import { DESKTOP_NAV_COLLAPSED_STORAGE_KEY, INSPECTOR_WIDTH_KEY, RAIL_WIDTH_KEY } from './panelResize';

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

const originalMatchMedia = window.matchMedia;

function installMatchMedia(minWidth901: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: query.includes('min-width: 901px') ? minWidth901 : false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

function setViewport(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
  act(() => { window.dispatchEvent(new Event('resize')); });
}

function renderApp(entry: string) {
  return render(
    <AuthContext.Provider value={authenticated}>
      <MemoryRouter initialEntries={[entry]}>
        <App dataSource={new DemoRuntimeDataSource()} />
      </MemoryRouter>
    </AuthContext.Provider>,
  );
}

async function flushFrames() {
  await act(async () => {
    await new Promise((resolve) => window.setTimeout(resolve, 20));
  });
}

describe('T-20261228-503 左栏分隔线接线', () => {
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    installMatchMedia(true);
    setViewport(1440);
  });

  afterEach(() => {
    setViewport(originalWidth);
    window.matchMedia = originalMatchMedia;
    vi.restoreAllMocks();
  });

  it('1440 桌面渲染左手柄，拖拽更新左栏 CSS 变量并持久化，刷新恢复', async () => {
    const { unmount } = renderApp('/');
    await waitFor(() => expect(screen.getByRole('heading', { name: '把目标交给会持续执行的 Agent' })).toBeInTheDocument());

    const handle = screen.getByRole('separator', { name: '调整会话栏宽度' });
    const rail = screen.getByRole('complementary', { name: '会话导航' });
    expect(handle).toHaveAttribute('aria-orientation', 'vertical');
    expect(handle).toHaveAttribute('aria-valuenow', '264');
    expect(handle).toHaveAttribute('aria-valuemin', '208');
    expect(handle).toHaveAttribute('aria-valuemax', '360');
    expect(handle).toHaveAttribute('aria-controls', rail.id);
    const app = document.querySelector<HTMLElement>('.wb-app')!;
    expect(app.style.getPropertyValue('--shell-rail-width')).toBe('264px');

    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 300 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 360 });
    await flushFrames();
    expect(app.style.getPropertyValue('--shell-rail-width')).toBe('324px');
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 360 });
    await waitFor(() => expect(window.localStorage.getItem(RAIL_WIDTH_KEY)).toBe('324'));
    expect(handle).toHaveAttribute('aria-valuenow', '324');

    unmount();
    renderApp('/');
    await waitFor(() => expect(screen.getByRole('heading', { name: '把目标交给会持续执行的 Agent' })).toBeInTheDocument());
    expect(document.querySelector<HTMLElement>('.wb-app')!.style.getPropertyValue('--shell-rail-width')).toBe('324px');
    expect(screen.getByRole('separator', { name: '调整会话栏宽度' })).toHaveAttribute('aria-valuenow', '324');
  });

  it('键盘 Arrow/Home/End 调整左栏并持久化', async () => {
    renderApp('/');
    await waitFor(() => expect(screen.getByRole('heading', { name: '把目标交给会持续执行的 Agent' })).toBeInTheDocument());
    const handle = screen.getByRole('separator', { name: '调整会话栏宽度' });
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    await waitFor(() => expect(window.localStorage.getItem(RAIL_WIDTH_KEY)).toBe('280'));
    fireEvent.keyDown(handle, { key: 'End' });
    await waitFor(() => expect(window.localStorage.getItem(RAIL_WIDTH_KEY)).toBe('360'));
    fireEvent.keyDown(handle, { key: 'Home' });
    await waitFor(() => expect(window.localStorage.getItem(RAIL_WIDTH_KEY)).toBe('208'));
  });

  it('收起左栏后手柄消失并归还焦点；再展开恢复宽度', async () => {
    renderApp('/');
    await waitFor(() => expect(screen.getByRole('heading', { name: '把目标交给会持续执行的 Agent' })).toBeInTheDocument());
    const handle = screen.getByRole('separator', { name: '调整会话栏宽度' });
    handle.focus();
    expect(handle).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: '收起会话导航' }));
    const expand = await screen.findByRole('button', { name: '展开会话导航' });
    expect(expand).toHaveFocus();
    expect(screen.queryByRole('separator', { name: '调整会话栏宽度' })).not.toBeInTheDocument();
    expect(window.localStorage.getItem(DESKTOP_NAV_COLLAPSED_STORAGE_KEY)).toBe('true');

    fireEvent.click(expand);
    expect(await screen.findByRole('separator', { name: '调整会话栏宽度' })).toBeInTheDocument();
    expect(window.localStorage.getItem(DESKTOP_NAV_COLLAPSED_STORAGE_KEY)).toBe('false');
  });

  it('1024 中屏与 390 窄屏不渲染左栏手柄，移动抽屉正常', async () => {
    setViewport(1024);
    renderApp('/');
    await waitFor(() => expect(screen.getByRole('heading', { name: '把目标交给会持续执行的 Agent' })).toBeInTheDocument());
    expect(screen.queryByRole('separator', { name: '调整会话栏宽度' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '打开会话导航' }));
    const drawer = await screen.findByRole('dialog', { name: '会话导航' });
    expect(within(drawer).queryByRole('separator')).not.toBeInTheDocument();
  });
});

describe('T-20261228-503 停靠检查器分隔线接线', () => {
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    installMatchMedia(true);
    setViewport(1440);
  });

  afterEach(() => {
    setViewport(originalWidth);
    window.matchMedia = originalMatchMedia;
    vi.restoreAllMocks();
  });

  it('1440 停靠检查器渲染右手柄，拖拽拉宽/夹取并持久化；关闭后手柄消失、重开恢复', async () => {
    renderApp('/c/session-demo-001?panel=process');
    const dialog = await screen.findByRole('dialog', { name: '运行详情' }, { timeout: 6000 });
    expect(dialog).toHaveClass('wb-inspector-panel-docked');
    // 等待会话水合到 READY（顶栏检查器触发器出现）再交互与关闭，避免把加载态当成关闭后回归。
    await screen.findByRole('button', { name: '关闭检查器' }, { timeout: 6000 });

    const handle = screen.getByRole('separator', { name: '调整运行详情宽度' });
    expect(handle).toHaveAttribute('aria-valuenow', '560');
    expect(handle).toHaveAttribute('aria-valuemin', '320');
    expect(handle).toHaveAttribute('aria-valuemax', '720');
    const app = document.querySelector<HTMLElement>('.wb-app')!;
    expect(app.style.getPropertyValue('--inspector-width')).toBe('560px');

    // 向左拖 100px：右栏变宽到 660
    fireEvent.pointerDown(handle, { button: 0, pointerId: 11, clientX: 900 });
    fireEvent.pointerMove(window, { pointerId: 11, clientX: 800 });
    await flushFrames();
    expect(app.style.getPropertyValue('--inspector-width')).toBe('660px');
    fireEvent.pointerUp(window, { pointerId: 11, clientX: 800 });
    await waitFor(() => expect(window.localStorage.getItem(INSPECTOR_WIDTH_KEY)).toBe('660'));

    // 向右拖超过下限：夹到 320
    fireEvent.pointerDown(handle, { button: 0, pointerId: 12, clientX: 900 });
    fireEvent.pointerMove(window, { pointerId: 12, clientX: 1600 });
    await flushFrames();
    expect(app.style.getPropertyValue('--inspector-width')).toBe('320px');
    fireEvent.pointerUp(window, { pointerId: 12, clientX: 1600 });
    await waitFor(() => expect(window.localStorage.getItem(INSPECTOR_WIDTH_KEY)).toBe('320'));

    // 键盘 ArrowLeft 加宽并持久化
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    await waitFor(() => expect(window.localStorage.getItem(INSPECTOR_WIDTH_KEY)).toBe('336'));

    // 关闭检查器 → 手柄消失；重开 → 恢复宽度
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭运行详情' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '运行详情' })).not.toBeInTheDocument());
    expect(screen.queryByRole('separator', { name: '调整运行详情宽度' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '打开检查器' }));
    await screen.findByRole('dialog', { name: '运行详情' }, { timeout: 6000 });
    const reopened = screen.getByRole('separator', { name: '调整运行详情宽度' });
    expect(reopened).toHaveAttribute('aria-valuenow', '336');
    expect(document.querySelector<HTMLElement>('.wb-app')!.style.getPropertyValue('--inspector-width')).toBe('336px');
  });

  it('≤900 非停靠全屏 sheet 不渲染右手柄', async () => {
    installMatchMedia(false);
    setViewport(390);
    renderApp('/c/session-demo-001?panel=process');
    await screen.findByRole('dialog', { name: '运行详情' }, { timeout: 6000 });
    expect(screen.queryByRole('separator', { name: '调整运行详情宽度' })).not.toBeInTheDocument();
  });
});
