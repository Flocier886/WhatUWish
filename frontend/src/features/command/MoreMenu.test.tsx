import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useState } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { MoreMenu } from './MoreMenu';

function RoutePage({ title }: { title: string }) {
  const [open, setOpen] = useState(false);
  return <div>
    <header><MoreMenu open={open} onOpenChange={setOpen} /></header>
    <main><h1>{title}</h1></main>
  </div>;
}

function RemountingRoutes() {
  return <MemoryRouter initialEntries={['/']}>
    <Routes>
      <Route path="/" element={<RoutePage key="home" title="首页" />} />
      <Route path="/artifacts" element={<RoutePage key="artifacts" title="产物库" />} />
      <Route path="/files" element={<RoutePage key="files" title="文件库" />} />
      <Route path="/images" element={<RoutePage key="images" title="图片生成" />} />
    </Routes>
  </MemoryRouter>;
}

function PersistentChromeRoutes() {
  const [open, setOpen] = useState(false);
  return <MemoryRouter initialEntries={['/']}>
    <div id="root">
      <header><MoreMenu open={open} onOpenChange={setOpen} /></header>
      <Routes>
        <Route path="/" element={<main><h1>首页</h1></main>} />
        <Route path="/artifacts" element={<main><h1>产物库</h1></main>} />
        <Route path="/files" element={<main><h1>文件库</h1></main>} />
        <Route path="/images" element={<main><h1>图片生成</h1></main>} />
      </Routes>
    </div>
  </MemoryRouter>;
}

function DeferredArtifactsPage() {
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), 80);
    return () => window.clearTimeout(timer);
  }, []);
  return <div>
    <header><MoreMenu open={open} onOpenChange={setOpen} /></header>
    {ready
      ? <main><h1>产物库</h1></main>
      : <main role="status" aria-live="polite" aria-busy="true">正在打开…</main>}
  </div>;
}

function DeferredRouteApp() {
  return <MemoryRouter initialEntries={['/']}>
    <Routes>
      <Route path="/" element={<RoutePage title="首页" />} />
      <Route path="/artifacts" element={<DeferredArtifactsPage />} />
    </Routes>
  </MemoryRouter>;
}

interface StageController {
  showLoading(): void;
  showArtifacts(): void;
}

/** 模拟真实 lazy Suspense 的 DOM 时序：旧页面保留 → 卸载并显示 loading main → 目标页 h1 挂载。 */
function StagedLazyRoutePage({ controller }: { controller: { current: StageController | null } }) {
  const [phase, setPhase] = useState<'home' | 'loading' | 'artifacts'>('home');
  useEffect(() => {
    controller.current = {
      showLoading: () => setPhase('loading'),
      showArtifacts: () => setPhase('artifacts'),
    };
    return () => { controller.current = null; };
  }, [controller]);
  if (phase === 'home') return <RoutePage key="home" title="首页" />;
  if (phase === 'loading') return <main role="status" aria-live="polite" aria-busy="true">正在打开…</main>;
  return <RoutePage key="artifacts" title="产物库" />;
}

describe('MoreMenu T-240 路由型菜单项焦点落点', () => {
  it('触发点随路由重挂时，选中菜单项后焦点落到目标页主标题而非 body', async () => {
    const user = userEvent.setup();
    render(<RemountingRoutes />);
    const trigger = screen.getByRole('button', { name: '更多入口' });
    await user.click(trigger);
    const menu = await screen.findByRole('menu', { name: '更多入口' });
    const artifactItem = within(menu).getByRole('menuitem', { name: /产物库/ });
    expect(artifactItem).toHaveFocus();

    await user.keyboard('{Enter}');
    const heading = await screen.findByRole('heading', { name: '产物库' });
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    expect(heading).toHaveFocus();
    expect(heading).toHaveAttribute('tabindex', '-1');
    expect(trigger.isConnected).toBe(false);
  });

  it('原触发点仍连接可见时，选中路由菜单项后归还触发点而非抢到目标页标题', async () => {
    const user = userEvent.setup();
    render(<PersistentChromeRoutes />);
    const trigger = screen.getByRole('button', { name: '更多入口' });
    await user.click(trigger);
    const menu = await screen.findByRole('menu', { name: '更多入口' });
    await user.click(within(menu).getByRole('menuitem', { name: /文件库/ }));

    const heading = await screen.findByRole('heading', { name: '文件库' });
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
    expect(heading).not.toHaveFocus();
  });

  it('目标页先渲染懒加载 loading 占位，待主标题挂载后再落到主标题', async () => {
    const user = userEvent.setup();
    render(<DeferredRouteApp />);
    await user.click(screen.getByRole('button', { name: '更多入口' }));
    const menu = await screen.findByRole('menu', { name: '更多入口' });
    await user.click(within(menu).getByRole('menuitem', { name: /产物库/ }));

    expect(screen.getByRole('status')).toHaveTextContent('正在打开…');
    const heading = await screen.findByRole('heading', { name: '产物库' });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(document.activeElement).not.toBe(document.body);
  });

  it('T-247：真实 lazy Suspense 时序下，旧 trigger 先保留获焦，卸载后经 loading main 最终落焦目标 h1', async () => {
    const user = userEvent.setup();
    const controller: { current: StageController | null } = { current: null };
    render(<MemoryRouter initialEntries={['/']}>
      <StagedLazyRoutePage controller={controller} />
    </MemoryRouter>);
    const trigger = screen.getByRole('button', { name: '更多入口' });
    await user.click(trigger);
    const menu = await screen.findByRole('menu', { name: '更多入口' });
    expect(within(menu).getByRole('menuitem', { name: /产物库/ })).toHaveFocus();

    await user.keyboard('{Enter}');

    // Suspense 过渡期间：旧页面/trigger 仍连接且获焦，chunk 尚未提交，setTimeout(0) 已过。
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    expect(trigger.isConnected).toBe(true);
    expect(trigger).toHaveFocus();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    // 旧页面卸载、loading main 先出现。
    expect(controller.current).not.toBeNull();
    act(() => controller.current?.showLoading());
    expect(trigger.isConnected).toBe(false);
    expect(screen.getByRole('status')).toHaveTextContent('正在打开…');

    // 目标页 h1 挂载后，观察器把焦点落到 h1 并补 tabindex=-1。
    act(() => controller.current?.showArtifacts());
    const heading = screen.getByRole('heading', { name: '产物库' });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(heading).toHaveAttribute('tabindex', '-1');
    expect(document.activeElement).not.toBe(document.body);
  });
});
