import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkspaceProvider, useWorkspaceContext } from './WorkspaceProvider';
import {
  DESKTOP_NAV_COLLAPSED_STORAGE_KEY,
  INSPECTOR_WIDTH_KEY,
  LEGACY_INSPECTOR_WIDTH_KEY,
  RAIL_WIDTH_KEY,
} from '@/components/layout/panelResize';

function Probe() {
  const ctx = useWorkspaceContext();
  return <>
    <output data-testid="workspace">{`${ctx.panel ?? 'CLOSED'}|${ctx.artifactId ?? ''}|${ctx.width}|${String(ctx.focused)}`}</output>
    <output data-testid="layout">{`${ctx.railWidth}|${ctx.railMaxWidth}|${ctx.inspectorMaxWidth}|${ctx.railCollapsed}|${ctx.viewportWidth}`}</output>
    <button type="button" onClick={() => ctx.selectPanel('artifacts')}>产物面板</button>
    <button type="button" onClick={() => ctx.selectArtifact('art-1')}>选择产物</button>
    <button type="button" onClick={() => ctx.changeWidth(520)}>加宽</button>
    <button type="button" onClick={() => ctx.changeWidth(100)}>过窄</button>
    <button type="button" onClick={() => ctx.changeWidth(9999)}>过宽</button>
    <button type="button" onClick={() => ctx.changeRailWidth(320)}>左栏加宽</button>
    <button type="button" onClick={() => ctx.changeRailWidth(9999)}>左栏过宽</button>
    <button type="button" onClick={() => ctx.setRailCollapsed(true)}>收起左栏</button>
    <button type="button" onClick={() => ctx.setFocused(true)}>专注</button>
    <button type="button" onClick={() => ctx.closePanel()}>关闭</button>
  </>;
}

function setViewport(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
  act(() => { window.dispatchEvent(new Event('resize')); });
}

describe('WorkspaceProvider', () => {
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    setViewport(1440);
  });

  afterEach(() => {
    setViewport(originalWidth);
  });

  it('独立挂载时可选择面板与产物，并管理宽度/专注状态（localStorage 新契约）', () => {
    render(<WorkspaceProvider><Probe /></WorkspaceProvider>);

    fireEvent.click(screen.getByRole('button', { name: '产物面板' }));
    fireEvent.click(screen.getByRole('button', { name: '选择产物' }));
    expect(screen.getByTestId('workspace')).toHaveTextContent('artifacts|art-1|560|false');

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: '加宽' }));
      fireEvent.click(screen.getByRole('button', { name: '专注' }));
    });
    expect(screen.getByTestId('workspace')).toHaveTextContent('artifacts|art-1|520|true');
    expect(window.localStorage.getItem(INSPECTOR_WIDTH_KEY)).toBe('520');
    expect(window.sessionStorage.getItem(LEGACY_INSPECTOR_WIDTH_KEY)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    expect(screen.getByTestId('workspace')).toHaveTextContent('CLOSED||520|true');
  });

  it('宽度写入前夹到绝对范围 320–720，越界值不写入', () => {
    render(<WorkspaceProvider><Probe /></WorkspaceProvider>);
    fireEvent.click(screen.getByRole('button', { name: '过窄' }));
    expect(screen.getByTestId('workspace')).toHaveTextContent('CLOSED||320|false');
    expect(window.localStorage.getItem(INSPECTOR_WIDTH_KEY)).toBe('320');

    fireEvent.click(screen.getByRole('button', { name: '过宽' }));
    expect(screen.getByTestId('workspace')).toHaveTextContent('CLOSED||720|false');
    expect(window.localStorage.getItem(INSPECTOR_WIDTH_KEY)).toBe('720');
  });

  it('刷新后从 localStorage 恢复宽度；非法值回退默认、越界夹取', () => {
    window.localStorage.setItem(INSPECTOR_WIDTH_KEY, '600');
    const first = render(<WorkspaceProvider><Probe /></WorkspaceProvider>);
    expect(screen.getByTestId('workspace')).toHaveTextContent('CLOSED||600|false');
    first.unmount();

    window.localStorage.setItem(INSPECTOR_WIDTH_KEY, 'oops');
    const second = render(<WorkspaceProvider><Probe /></WorkspaceProvider>);
    expect(screen.getByTestId('workspace')).toHaveTextContent('CLOSED||560|false');
    second.unmount();

    window.localStorage.setItem(INSPECTOR_WIDTH_KEY, '9999');
    render(<WorkspaceProvider><Probe /></WorkspaceProvider>);
    expect(screen.getByTestId('workspace')).toHaveTextContent('CLOSED||720|false');
  });

  it('旧 sessionStorage runtime-workspace-width 迁移为 localStorage 显式值并移除旧 key', () => {
    window.sessionStorage.setItem(LEGACY_INSPECTOR_WIDTH_KEY, '480');
    render(<WorkspaceProvider><Probe /></WorkspaceProvider>);
    expect(screen.getByTestId('workspace')).toHaveTextContent('CLOSED||480|false');
    expect(window.localStorage.getItem(INSPECTOR_WIDTH_KEY)).toBe('480');
    expect(window.sessionStorage.getItem(LEGACY_INSPECTOR_WIDTH_KEY)).toBeNull();
  });

  it('无显式宽度时沿用响应式默认；视口变化动态 clamp 但不覆盖已存 preferred', () => {
    setViewport(1024);
    render(<WorkspaceProvider><Probe /></WorkspaceProvider>);
    expect(screen.getByTestId('workspace')).toHaveTextContent('CLOSED||388|false');

    fireEvent.click(screen.getByRole('button', { name: '过宽' }));
    expect(window.localStorage.getItem(INSPECTOR_WIDTH_KEY)).toBe('720');
    // 1024 时左栏为抽屉不计宽：min(720, 1024-420)=604
    expect(screen.getByTestId('workspace')).toHaveTextContent('CLOSED||604|false');

    setViewport(1440);
    expect(screen.getByTestId('workspace')).toHaveTextContent('CLOSED||720|false');

    setViewport(1300);
    // 1300 - 264 - 420 = 616
    expect(screen.getByTestId('workspace')).toHaveTextContent('CLOSED||616|false');
    expect(window.localStorage.getItem(INSPECTOR_WIDTH_KEY)).toBe('720');

    setViewport(1440);
    expect(screen.getByTestId('workspace')).toHaveTextContent('CLOSED||720|false');
  });

  it('左栏宽度持久化与折叠态管理；展开态动态上限随检查器宽度变化', () => {
    render(<WorkspaceProvider><Probe /></WorkspaceProvider>);
    expect(screen.getByTestId('layout')).toHaveTextContent('264|360|720|false|1440');

    fireEvent.click(screen.getByRole('button', { name: '左栏加宽' }));
    // 1440 - 320 - 420 = 700
    expect(screen.getByTestId('layout')).toHaveTextContent('320|360|700|false|1440');
    expect(window.localStorage.getItem(RAIL_WIDTH_KEY)).toBe('320');

    fireEvent.click(screen.getByRole('button', { name: '左栏过宽' }));
    // 1440 - 360 - 420 = 660
    expect(screen.getByTestId('layout')).toHaveTextContent('360|360|660|false|1440');
    expect(window.localStorage.getItem(RAIL_WIDTH_KEY)).toBe('360');

    setViewport(1201);
    expect(screen.getByTestId('layout')).toHaveTextContent('360|360|421|false|1201');

    fireEvent.click(screen.getByRole('button', { name: '收起左栏' }));
    expect(window.localStorage.getItem(DESKTOP_NAV_COLLAPSED_STORAGE_KEY)).toBe('true');
    expect(screen.getByTestId('layout')).toHaveTextContent('360|360|720|true|1201');
  });
});
