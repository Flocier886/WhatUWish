import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ResizeHandle } from './ResizeHandle';
import handleCss from './ResizeHandle.module.css?raw';

function renderHandle(props: Partial<React.ComponentProps<typeof ResizeHandle>> = {}) {
  const onChange = props.onChange ?? vi.fn();
  const utils = render(
    <div className="wb-app" data-testid="app">
      <ResizeHandle
        side="rail"
        label="调整会话栏宽度"
        value={264}
        min={208}
        max={360}
        cssVariable="--shell-rail-width"
        controlsId="sidebar-1"
        onChange={onChange}
        {...props}
      />
    </div>,
  );
  const app = utils.container.querySelector<HTMLElement>('[data-testid="app"]')!;
  const handle = within(utils.container).getByRole('separator', { name: props.label ?? '调整会话栏宽度' });
  return { ...utils, onChange, handle, app };
}

describe('T-20261228-503 ResizeHandle', () => {
  let frames: FrameRequestCallback[];

  beforeEach(() => {
    frames = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      frames.push(cb);
      return frames.length;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete document.documentElement.dataset.resizing;
  });

  function flushFrames() {
    act(() => {
      const pending = frames;
      frames = [];
      pending.forEach((cb) => cb(0));
    });
  }

  it('无障碍契约：separator 角色、方向、精确 aria-label、valuenow/min/max 与 aria-controls', () => {
    const { handle } = renderHandle();
    expect(handle).toHaveAttribute('role', 'separator');
    expect(handle).toHaveAttribute('aria-orientation', 'vertical');
    expect(handle).toHaveAttribute('tabindex', '0');
    expect(handle).toHaveAttribute('aria-label', '调整会话栏宽度');
    expect(handle).toHaveAttribute('aria-valuenow', '264');
    expect(handle).toHaveAttribute('aria-valuemin', '208');
    expect(handle).toHaveAttribute('aria-valuemax', '360');
    expect(handle).toHaveAttribute('aria-valuetext', '264 像素');
    expect(handle).toHaveAttribute('aria-controls', 'sidebar-1');
  });

  it('右栏手柄文案为“调整运行详情宽度”', () => {
    renderHandle({ side: 'inspector', label: '调整运行详情宽度', invert: true, value: 560, min: 320, max: 720, cssVariable: '--inspector-width' });
    expect(screen.getByRole('separator', { name: '调整运行详情宽度' })).toBeInTheDocument();
  });

  it('pointerdown + move 通过 pointer capture 跟随并 rAF 合并；直接更新 CSS 变量，pointerup 提交', () => {
    const { handle, app, onChange } = renderHandle();
    const capture = vi.fn();
    const release = vi.fn();
    (handle as HTMLElement).setPointerCapture = capture;
    (handle as HTMLElement).releasePointerCapture = release;

    fireEvent.pointerDown(handle, { button: 0, pointerId: 7, clientX: 100 });
    expect(capture).toHaveBeenCalledWith(7);
    expect(document.documentElement.dataset.resizing).toBe('col');
    expect(handle).toHaveAttribute('data-dragging', 'true');
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.pointerMove(window, { pointerId: 7, clientX: 130 });
    fireEvent.pointerMove(window, { pointerId: 7, clientX: 160 });
    // rAF 合并：flush 前不更新
    expect(app.style.getPropertyValue('--shell-rail-width')).toBe('');
    expect(frames.length).toBeGreaterThan(0);
    flushFrames();
    expect(app.style.getPropertyValue('--shell-rail-width')).toBe('324px');
    expect(handle).toHaveAttribute('aria-valuenow', '324');
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.pointerUp(window, { pointerId: 7, clientX: 160 });
    expect(onChange).toHaveBeenCalledWith(324);
    expect(release).toHaveBeenCalledWith(7);
    expect(document.documentElement.dataset.resizing).toBeUndefined();
    expect(handle).not.toHaveAttribute('data-dragging');
  });

  it('拖拽越界按动态 min/max clamp（左栏 208–360）', () => {
    const { handle, app, onChange } = renderHandle();
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 200 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: -600 });
    flushFrames();
    expect(app.style.getPropertyValue('--shell-rail-width')).toBe('208px');
    expect(handle).toHaveAttribute('aria-valuenow', '208');
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 2000 });
    flushFrames();
    expect(app.style.getPropertyValue('--shell-rail-width')).toBe('360px');
    expect(handle).toHaveAttribute('aria-valuenow', '360');
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 2000 });
    expect(onChange).toHaveBeenCalledWith(360);
  });

  it('右栏 invert：向左拖变宽，动态上限 420–720', () => {
    const { handle, app, onChange } = renderHandle({
      side: 'inspector', label: '调整运行详情宽度', value: 560, min: 320, max: 420, invert: true, cssVariable: '--inspector-width',
    });
    fireEvent.pointerDown(handle, { button: 0, pointerId: 2, clientX: 500 });
    fireEvent.pointerMove(window, { pointerId: 2, clientX: 400 });
    flushFrames();
    // 560 + (500-400) = 660 → clamp 到动态上限 420
    expect(app.style.getPropertyValue('--inspector-width')).toBe('420px');
    fireEvent.pointerMove(window, { pointerId: 2, clientX: 900 });
    flushFrames();
    expect(app.style.getPropertyValue('--inspector-width')).toBe('320px');
    fireEvent.pointerUp(window, { pointerId: 2, clientX: 900 });
    expect(onChange).toHaveBeenCalledWith(320);
  });

  it('非主键不启动拖拽；pointercancel/lostpointercapture 也会清理并提交', () => {
    const { handle, onChange, unmount } = renderHandle();
    fireEvent.pointerDown(handle, { button: 2, pointerId: 3, clientX: 100 });
    expect(document.documentElement.dataset.resizing).toBeUndefined();

    fireEvent.pointerDown(handle, { button: 0, pointerId: 4, clientX: 100 });
    fireEvent.pointerMove(window, { pointerId: 4, clientX: 120 });
    flushFrames();
    fireEvent.pointerCancel(window, { pointerId: 4 });
    expect(onChange).toHaveBeenCalledWith(284);
    expect(document.documentElement.dataset.resizing).toBeUndefined();
    unmount();

    const second = vi.fn();
    const { handle: handle2 } = renderHandle({ onChange: second });
    fireEvent.pointerDown(handle2, { button: 0, pointerId: 5, clientX: 100 });
    fireEvent.pointerMove(window, { pointerId: 5, clientX: 110 });
    flushFrames();
    const lost = new Event('lostpointercapture', { bubbles: true });
    Object.defineProperty(lost, 'pointerId', { value: 5 });
    act(() => { window.dispatchEvent(lost); });
    expect(second).toHaveBeenCalledWith(274);
    expect(document.documentElement.dataset.resizing).toBeUndefined();
  });

  it('键盘：Arrow 16px、Shift+Arrow 48px、Home/End 到边界；右栏 invert 方向相反', () => {
    const { handle, onChange } = renderHandle();
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith(280);
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenLastCalledWith(248);
    fireEvent.keyDown(handle, { key: 'ArrowRight', shiftKey: true });
    expect(onChange).toHaveBeenLastCalledWith(312);
    fireEvent.keyDown(handle, { key: 'Home' });
    expect(onChange).toHaveBeenLastCalledWith(208);
    fireEvent.keyDown(handle, { key: 'End' });
    expect(onChange).toHaveBeenLastCalledWith(360);
    fireEvent.keyDown(handle, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledTimes(5);

    const inspectorChange = vi.fn();
    const { handle: inspectorHandle } = renderHandle({
      side: 'inspector', label: '调整运行详情宽度', value: 560, min: 320, max: 720, invert: true,
      cssVariable: '--inspector-width', onChange: inspectorChange,
    });
    fireEvent.keyDown(inspectorHandle, { key: 'ArrowLeft' });
    expect(inspectorChange).toHaveBeenLastCalledWith(576);
    fireEvent.keyDown(inspectorHandle, { key: 'ArrowRight' });
    expect(inspectorChange).toHaveBeenLastCalledWith(544);
  });

  it('键盘调整 preventDefault，避免页面滚动', () => {
    const { handle } = renderHandle();
    const event = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
    act(() => { handle.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
  });

  it('卸载时清理拖拽态与全局 resizing 标记', () => {
    const { handle, unmount } = renderHandle();
    fireEvent.pointerDown(handle, { button: 0, pointerId: 9, clientX: 100 });
    expect(document.documentElement.dataset.resizing).toBe('col');
    unmount();
    expect(document.documentElement.dataset.resizing).toBeUndefined();
  });
});

describe('T-20261228-503 ResizeHandle CSS 契约', () => {
  it('hover/focus-visible/drag 使用 token，不使用 2px 方形 outline，并支持减少动效', () => {
    expect(handleCss).toContain('width: 8px');
    expect(handleCss).toContain('cursor: col-resize');
    expect(handleCss).toContain('touch-action: none');
    expect(handleCss).toContain('.handle:hover');
    expect(handleCss).toContain('.handle:focus-visible');
    expect(handleCss).toMatch(/\.handle:focus-visible\s*\{[^}]*outline:\s*none;[^}]*box-shadow:\s*var\(--focus-shadow-inset\);/s);
    expect(handleCss).toContain("data-dragging='true'");
    expect(handleCss).toContain('@media (prefers-reduced-motion: reduce)');
    expect(handleCss).not.toMatch(/outline:\s*\d+px solid/);
  });
});
