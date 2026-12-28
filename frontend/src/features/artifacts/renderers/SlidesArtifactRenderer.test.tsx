import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SlidesPreviewProvider } from '../slides/SlidesPreviewContext';
import { SlidesToolbarControls } from '../slides/SlidesToolbarControls';
import { ViewerToolbar } from '../viewer/ViewerToolbar';
import { SlidesArtifactRenderer } from './SlidesArtifactRenderer';
import slidesCss from './SlidesArtifactRenderer.module.css?raw';

const SLIDES_HTML = `<!doctype html><html><head><style>
body{margin:0}.slide{display:none;width:100vw;height:100vh}.slide.active{display:grid}
</style></head><body>
<section class="slide active"><h1>第一页</h1></section>
<section class="slide"><h1>第二页</h1></section>
<div class="controls"><button id="prev">上一页</button><button id="next">下一页</button></div>
<script>
const slides=[...document.querySelectorAll('.slide')];let i=0;
function show(n){slides.forEach((s,idx)=>s.classList.toggle('active',idx===n));i=n;}
document.getElementById('next').addEventListener('click',()=>show(Math.min(slides.length-1,i+1)));
document.getElementById('prev').addEventListener('click',()=>show(Math.max(0,i-1)));
</script></body></html>`;

function mockViewport(width: number, height: number) {
  const rect = {
    width, height, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0,
    toJSON: () => rect,
  } as DOMRect;
  return vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(rect);
}

function renderHarness(resetKey = 'deck-1') {
  const scrollRootRef = createRef<HTMLDivElement>();
  const view = render(
    <SlidesPreviewProvider resetKey={resetKey}>
      <div>
        <ViewerToolbar context={<SlidesToolbarControls />} />
        <div ref={scrollRootRef} data-testid="scroll-root">
          <SlidesArtifactRenderer
            preview={{ kind: 'text', content: SLIDES_HTML }}
            scrollRootRef={scrollRootRef}
            fileName="deck.html"
          />
        </div>
      </div>
    </SlidesPreviewProvider>,
  );
  return { ...view, scrollRootRef };
}

function stageSize() {
  const stage = screen.getByTestId('slides-stage');
  return {
    width: Number.parseFloat(stage.style.width),
    height: Number.parseFloat(stage.style.height),
  };
}

let rectSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  rectSpy = mockViewport(536, 754);
});

afterEach(() => {
  rectSpy.mockRestore();
  vi.restoreAllMocks();
});

describe('T-20261228-502 Slides 演示预览舞台', () => {
  it('默认适应窗口：16:9 舞台按可用区域适配，iframe 保持 sandbox/CSP 且不伪造翻页控件', () => {
    renderHarness();
    const fit = screen.getByRole('button', { name: '适应窗口' });
    expect(fit).toHaveAttribute('aria-pressed', 'true');
    expect(fit).toHaveAttribute('title', '适应窗口');
    const zoomValue = screen.getByTestId('slides-zoom-value');
    expect(zoomValue).toHaveTextContent('100%');
    expect(zoomValue).toHaveAttribute('aria-live', 'polite');
    expect(zoomValue).toHaveAttribute('title', '缩放 100%（相对适应窗口）');

    // 536×754 可用区 → 宽度受限：536 × 301.5（16:9）。
    const size = stageSize();
    expect(size.width).toBeCloseTo(536, 2);
    expect(size.height).toBeCloseTo(301.5, 2);

    const frame = screen.getByTitle('隔离的 HTML Artifact 预览');
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
    expect(frame).not.toHaveAttribute('sandbox', expect.stringContaining('allow-same-origin'));
    expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer');
    const srcdoc = frame.getAttribute('srcdoc') ?? '';
    expect(srcdoc).toContain("default-src 'none'");
    expect(srcdoc).toContain("connect-src 'none'");
    // 文档自身翻页按钮原样保留在隔离文档中，宿主不注入/改写翻页逻辑。
    expect(srcdoc).toContain('id="next"');
    expect(srcdoc).toContain('id="prev"');
    expect(srcdoc).not.toContain('cute-picker:');

    // 宿主不渲染假页码/假翻页；普通 HTML 的「适应宽度」也不出现在 Slides 工具条。
    const toolbar = screen.getByRole('toolbar', { name: '查看器工具栏' });
    expect(within(toolbar).queryByRole('button', { name: '上一页' })).not.toBeInTheDocument();
    expect(within(toolbar).queryByRole('button', { name: '下一页' })).not.toBeInTheDocument();
    expect(within(toolbar).queryByRole('button', { name: '适应宽度' })).not.toBeInTheDocument();
    expect(within(toolbar).queryByLabelText('页码')).not.toBeInTheDocument();
  });

  it('缩小/放大按 25% 步进、退出适应模式并夹取 50%–200%，适应窗口恢复 100% 且重置滚动', async () => {
    const user = userEvent.setup();
    const { scrollRootRef } = renderHarness();
    const zoomValue = screen.getByTestId('slides-zoom-value');
    const fit = screen.getByRole('button', { name: '适应窗口' });
    const zoomInButton = screen.getByRole('button', { name: '放大' });
    const zoomOutButton = screen.getByRole('button', { name: '缩小' });

    await user.click(zoomInButton);
    expect(zoomValue).toHaveTextContent('125%');
    expect(fit).toHaveAttribute('aria-pressed', 'false');
    expect(stageSize().width).toBeCloseTo(670, 2);
    expect(stageSize().height).toBeCloseTo(376.875, 2);
    expect(screen.getByTestId('slides-viewport')).toHaveAttribute('data-overflow', 'true');

    await user.click(zoomInButton);
    await user.click(zoomInButton);
    expect(zoomValue).toHaveTextContent('175%');
    await user.click(zoomInButton);
    expect(zoomValue).toHaveTextContent('200%');
    expect(zoomInButton).toBeDisabled();
    await user.click(zoomInButton);
    expect(zoomValue).toHaveTextContent('200%');

    await user.click(zoomOutButton);
    expect(zoomValue).toHaveTextContent('175%');
    expect(zoomInButton).toBeEnabled();
    for (let index = 0; index < 5; index += 1) await user.click(zoomOutButton);
    expect(zoomValue).toHaveTextContent('50%');
    expect(zoomOutButton).toBeDisabled();
    await user.click(zoomOutButton);
    expect(zoomValue).toHaveTextContent('50%');
    expect(screen.getByTestId('slides-viewport')).toHaveAttribute('data-overflow', 'false');

    if (scrollRootRef.current) {
      scrollRootRef.current.scrollTop = 120;
      scrollRootRef.current.scrollLeft = 40;
    }
    await user.click(fit);
    expect(fit).toHaveAttribute('aria-pressed', 'true');
    expect(zoomValue).toHaveTextContent('100%');
    expect(stageSize().width).toBeCloseTo(536, 2);
    expect(scrollRootRef.current?.scrollTop).toBe(0);
    expect(scrollRootRef.current?.scrollLeft).toBe(0);
  });

  it('从适应窗口直接缩小为 75% 并取消 fit 状态', async () => {
    const user = userEvent.setup();
    renderHarness();
    await user.click(screen.getByRole('button', { name: '缩小' }));
    expect(screen.getByTestId('slides-zoom-value')).toHaveTextContent('75%');
    expect(screen.getByRole('button', { name: '适应窗口' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('容器尺寸变化时适应模式按新可用区重算舞台', async () => {
    renderHarness();
    expect(stageSize().width).toBeCloseTo(536, 2);
    rectSpy.mockRestore();
    rectSpy = mockViewport(696, 392);
    act(() => { window.dispatchEvent(new Event('resize')); });
    await waitFor(() => expect(stageSize().width).toBeCloseTo(696, 2));
    expect(stageSize().height).toBeCloseTo(391.5, 2);
  });

  it('切换产物 resetKey 后回到适应窗口 100%', async () => {
    const user = userEvent.setup();
    const scrollRootRef = createRef<HTMLDivElement>();
    const tree = (resetKey: string) => (
      <SlidesPreviewProvider resetKey={resetKey}>
        <div>
          <ViewerToolbar context={<SlidesToolbarControls />} />
          <div ref={scrollRootRef}>
            <SlidesArtifactRenderer preview={{ kind: 'text', content: SLIDES_HTML }} scrollRootRef={scrollRootRef} />
          </div>
        </div>
      </SlidesPreviewProvider>
    );
    const { rerender } = render(tree('deck-1'));
    await user.click(screen.getByRole('button', { name: '放大' }));
    expect(screen.getByTestId('slides-zoom-value')).toHaveTextContent('125%');
    rerender(tree('deck-2'));
    await waitFor(() => expect(screen.getByTestId('slides-zoom-value')).toHaveTextContent('100%'));
    expect(screen.getByRole('button', { name: '适应窗口' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('Fullscreen API 不可用时进入应用内全屏 dialog：退出按钮/Esc 可退出，焦点归还且背景 inert', async () => {
    const user = userEvent.setup();
    renderHarness();
    const toolbar = screen.getByRole('toolbar', { name: '查看器工具栏' });
    const fullscreenButton = within(toolbar).getByRole('button', { name: '全屏' });
    expect(fullscreenButton).toHaveAttribute('aria-pressed', 'false');
    expect(fullscreenButton).toHaveAttribute('title', '全屏');

    await user.click(fullscreenButton);
    const shell = screen.getByTestId('slides-shell');
    expect(shell).toHaveAttribute('data-fullscreen', 'fallback');
    expect(shell).toHaveAttribute('role', 'dialog');
    expect(shell).toHaveAttribute('aria-modal', 'true');
    expect(shell).toHaveAttribute('aria-label', '全屏演示');
    expect(toolbar).toHaveAttribute('inert');

    const exitButton = within(shell).getByRole('button', { name: '退出全屏' });
    expect(exitButton).toHaveFocus();
    const toolbarFullscreen = within(toolbar).getByRole('button', { name: '退出全屏' });
    expect(toolbarFullscreen).toHaveAttribute('aria-pressed', 'true');

    await user.click(exitButton);
    expect(shell).not.toHaveAttribute('data-fullscreen');
    expect(shell).not.toHaveAttribute('role');
    expect(toolbar).not.toHaveAttribute('inert');
    expect(within(toolbar).getByRole('button', { name: '全屏' })).toHaveFocus();

    // Esc 退出路径。
    await user.click(within(toolbar).getByRole('button', { name: '全屏' }));
    expect(screen.getByTestId('slides-shell')).toHaveAttribute('data-fullscreen', 'fallback');
    act(() => { fireEvent.keyDown(document, { key: 'Escape' }); });
    await waitFor(() => expect(screen.getByTestId('slides-shell')).not.toHaveAttribute('data-fullscreen'));
    expect(within(toolbar).getByRole('button', { name: '全屏' })).toHaveFocus();
  });

  it('优先使用 Fullscreen API 作用于舞台壳层，原生退出事件同步状态并归还焦点', async () => {
    const user = userEvent.setup();
    let fullscreenElement: Element | null = null;
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => fullscreenElement,
    });
    Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: true });
    const requestFullscreen = vi.fn(function request(this: HTMLElement) {
      fullscreenElement = document.querySelector('[data-testid="slides-shell"]');
      document.dispatchEvent(new Event('fullscreenchange'));
      return Promise.resolve();
    });
    const exitFullscreen = vi.fn(() => {
      fullscreenElement = null;
      document.dispatchEvent(new Event('fullscreenchange'));
      return Promise.resolve();
    });
    Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', {
      configurable: true,
      value: requestFullscreen,
    });
    Object.defineProperty(document, 'exitFullscreen', {
      configurable: true,
      value: exitFullscreen,
    });
    try {
      renderHarness();
      const toolbar = screen.getByRole('toolbar', { name: '查看器工具栏' });
      await user.click(within(toolbar).getByRole('button', { name: '全屏' }));
      const shell = screen.getByTestId('slides-shell');
      await waitFor(() => expect(shell).toHaveAttribute('data-fullscreen', 'native'));
      expect(requestFullscreen).toHaveBeenCalledTimes(1);
      expect(requestFullscreen.mock.instances[0]).toBe(shell);
      expect(shell).not.toHaveAttribute('role');
      expect(within(toolbar).getByRole('button', { name: '退出全屏' })).toHaveAttribute('aria-pressed', 'true');

      // 浏览器原生退出（Esc/F11）触发 fullscreenchange。
      fullscreenElement = null;
      act(() => { document.dispatchEvent(new Event('fullscreenchange')); });
      await waitFor(() => expect(shell).not.toHaveAttribute('data-fullscreen'));
      expect(within(toolbar).getByRole('button', { name: '全屏' })).toHaveFocus();
    } finally {
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).requestFullscreen;
      delete (document as unknown as Record<string, unknown>).exitFullscreen;
      delete (document as unknown as Record<string, unknown>).fullscreenElement;
      delete (document as unknown as Record<string, unknown>).fullscreenEnabled;
    }
  });

  it('Fullscreen API 被拒绝时回退到应用内全屏态', async () => {
    const user = userEvent.setup();
    Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', {
      configurable: true,
      value: vi.fn().mockRejectedValue(new Error('denied')),
    });
    try {
      renderHarness();
      await user.click(screen.getByRole('button', { name: '全屏' }));
      await waitFor(() => expect(screen.getByTestId('slides-shell')).toHaveAttribute('data-fullscreen', 'fallback'));
      expect(screen.getByTestId('slides-shell')).toHaveAttribute('role', 'dialog');
    } finally {
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).requestFullscreen;
    }
  });

  it('脱离宿主 Provider 单独渲染时仍按默认适应窗口显示', () => {
    const scrollRootRef = createRef<HTMLDivElement>();
    render(<SlidesArtifactRenderer
      preview={{ kind: 'text', content: SLIDES_HTML }}
      scrollRootRef={scrollRootRef}
    />);
    expect(screen.getByTestId('slides-stage')).toBeInTheDocument();
    expect(stageSize().width).toBeCloseTo(536, 2);
    expect(screen.getByTitle('隔离的 HTML Artifact 预览')).toHaveAttribute('sandbox', 'allow-scripts');
  });

  it('高度由内容撑开的独立预览容器按宽度 16:9 定舞台高度', () => {
    rectSpy.mockRestore();
    rectSpy = mockViewport(400, 0);
    const scrollRootRef = createRef<HTMLDivElement>();
    render(<SlidesArtifactRenderer
      preview={{ kind: 'text', content: SLIDES_HTML }}
      scrollRootRef={scrollRootRef}
    />);
    expect(stageSize().width).toBeCloseTo(400, 2);
    expect(stageSize().height).toBeCloseTo(225, 2);
  });

  it('T-193：Slides iframe 同样支持 picker bootstrap 注入与 iframe 回调', () => {
    const onIframeReady = vi.fn();
    const scrollRootRef = createRef<HTMLDivElement>();
    render(<SlidesArtifactRenderer
      preview={{ kind: 'text', content: SLIDES_HTML }}
      scrollRootRef={scrollRootRef}
      picker={{ bootstrap: true, onIframeReady }}
    />);
    const frame = screen.getByTitle('隔离的 HTML Artifact 预览');
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
    const srcdoc = frame.getAttribute('srcdoc') ?? '';
    expect(srcdoc).toContain('data-whatuwish-picker-bootstrap');
    expect(srcdoc).toContain("default-src 'none'");
    expect(onIframeReady.mock.calls.at(-1)?.[0]).toBe(frame);
  });
});

describe('T-20261228-502 Slides CSS token 契约', () => {
  it('不引入私有色值/渐变；舞台使用现有语义 token 与统一焦点 token', () => {
    expect(slidesCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
    expect(slidesCss).not.toMatch(/gradient\(/);
    expect(slidesCss).toMatch(/\.stage \{[^}]*border:\s*1px solid var\(--line\);[^}]*border-radius:\s*var\(--radius-card\);[^}]*background:\s*var\(--doc-paper\);[^}]*box-shadow:\s*var\(--shadow-card\);/s);
    expect(slidesCss).toMatch(/\.shell\[data-fullscreen='fallback'\] \{[^}]*background:\s*var\(--ink\);/s);
    expect(slidesCss).toMatch(/\.exitButton:focus-visible \{[^}]*outline:\s*none;[^}]*box-shadow:\s*var\(--focus-shadow-on-fill,/s);
    expect(slidesCss).not.toMatch(/outline:\s*2px solid/);
    expect(slidesCss).not.toContain('580px');
  });
});
