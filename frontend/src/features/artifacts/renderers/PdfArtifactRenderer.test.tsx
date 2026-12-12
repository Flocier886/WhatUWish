import { createRef } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PdfArtifactRenderer } from './PdfArtifactRenderer';
import {
  buildPdfLayout,
  clampPdfZoom,
  pdfAnchorScrollTarget,
  pdfCaptureAnchor,
  PDF_ZOOM_MAX,
  PDF_ZOOM_MIN,
} from './pdf/pdfLayout';
import type { PdfScrollAnchor } from './pdf/pdfTypes';

const events: string[] = [];

/** 120 页夹具：numPages/page 尺寸/失败页都可在用例内调整；真正走组件渲染路径。 */
const mockState = vi.hoisted(() => ({
  numPages: 1,
  pageWidth: 100,
  pageHeight: 100,
  pageSizesByPage: new Map<number, { width: number; height: number }>(),
  gates: new Map<number, { promise: Promise<void>; release: () => void }>(),
  failingPages: new Set<number>(),
  renderedPages: [] as number[],
}));

vi.mock('pdfjs-dist', () => {
  class TextLayer {
    constructor() { events.push('text-layer'); }
    render() { return Promise.resolve(); }
  }
  const sizeFor = (pageNumber: number) => mockState.pageSizesByPage.get(pageNumber)
    ?? { width: mockState.pageWidth, height: mockState.pageHeight };
  const makePage = (pageNumber: number) => {
    const size = sizeFor(pageNumber);
    return {
      getViewport: ({ scale = 1 }: { scale?: number } = {}) => ({
        width: size.width * scale,
        height: size.height * scale,
        scale,
      }),
      getTextContent: () => Promise.resolve({ items: [] }),
      render: () => {
        mockState.renderedPages.push(pageNumber);
        if (mockState.failingPages.has(pageNumber)) {
          return { promise: Promise.reject(new Error('render failed')), cancel: () => undefined };
        }
        return { promise: Promise.resolve(), cancel: () => undefined };
      },
    };
  };
  const loadPage = (pageNumber: number) => {
    const gate = mockState.gates.get(pageNumber);
    return gate ? gate.promise.then(() => makePage(pageNumber)) : Promise.resolve(makePage(pageNumber));
  };
  return {
    GlobalWorkerOptions: {},
    TextLayer,
    getDocument: () => ({
      promise: Promise.resolve({
        numPages: mockState.numPages,
        cleanup: () => Promise.resolve(),
        getPage: loadPage,
      }),
    }),
  };
});

vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: 'worker.js' }));

interface ResizeObserverRecord {
  callback: ResizeObserverCallback;
  target?: Element;
}

const resizeObservers: ResizeObserverRecord[] = [];

const triggerResize = (): void => {
  resizeObservers.forEach(({ callback, target }) => {
    const entry = { target, contentRect: { width: (target as HTMLElement | undefined)?.clientWidth ?? 0 } };
    callback([entry as unknown as ResizeObserverEntry], {} as ResizeObserver);
  });
};

const cleanPdfCssLinks = () => {
  document.head.querySelectorAll('link[data-pdf-viewer-css]').forEach((node) => node.remove());
};

const resizeScrollerTo = (width: number, height: number): HTMLElement => {
  const scroller = screen.getByRole('region', { name: 'PDF 页面滚动区' });
  Object.defineProperty(scroller, 'clientWidth', { configurable: true, value: width });
  Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: height });
  act(() => triggerResize());
  return scroller;
};

/** 让指定页的 getPage 挂起，直到 releaseGatedPages，用于模拟分批返回。 */
const gatePage = (pageNumber: number): void => {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  mockState.gates.set(pageNumber, { promise, release });
};

const releaseGatedPages = (pageNumbers: readonly number[]): void => {
  pageNumbers.forEach((pageNumber) => mockState.gates.get(pageNumber)?.release());
};

const pageSlot = (pageNumber: number): HTMLElement =>
  document.querySelector(`[data-pdf-page="${pageNumber}"]`) as HTMLElement;

beforeEach(() => {
  events.length = 0;
  resizeObservers.length = 0;
  mockState.numPages = 1;
  mockState.pageWidth = 100;
  mockState.pageHeight = 100;
  mockState.failingPages.clear();
  mockState.renderedPages.length = 0;
  mockState.pageSizesByPage.clear();
  mockState.gates.clear();
  cleanPdfCssLinks();
  vi.stubGlobal('ResizeObserver', class {
    private readonly record: ResizeObserverRecord;
    constructor(callback: ResizeObserverCallback) {
      this.record = { callback };
      resizeObservers.push(this.record);
    }
    observe(target: Element) { this.record.target = target; }
    unobserve() { /* noop */ }
    disconnect() { /* noop */ }
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never);
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({
    ok: true,
    arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)),
  })));
});

afterEach(() => { cleanPdfCssLinks(); });

describe('PdfArtifactRenderer 按需装载 viewer 样式', () => {
  it('先等待 CSS 装载完成，再创建文本层', async () => {
    const loadViewerCss = vi.fn(() => {
      events.push('css');
      return Promise.resolve();
    });
    render(<PdfArtifactRenderer
      preview={{ kind: 'binary', objectUrl: 'blob:pdf-test' }}
      scrollRootRef={createRef<HTMLDivElement>()}
      loadViewerCss={loadViewerCss}
    />);

    await waitFor(() => expect(loadViewerCss).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(events).toEqual(['css', 'text-layer']));
  });

  it('CSS 失败时显示可见 alert，重试重新装载并恢复文本层', async () => {
    const user = userEvent.setup();
    const loadViewerCss = vi.fn()
      .mockRejectedValueOnce(new Error('css aborted'))
      .mockResolvedValueOnce(undefined);
    render(<PdfArtifactRenderer
      preview={{ kind: 'binary', objectUrl: 'blob:pdf-test' }}
      scrollRootRef={createRef<HTMLDivElement>()}
      loadViewerCss={loadViewerCss}
    />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('PDF 文字层样式加载失败，页面图像仍可查看');
    expect(events).not.toContain('text-layer');

    await user.click(screen.getByRole('button', { name: '重新加载文字层' }));

    await waitFor(() => expect(loadViewerCss).toHaveBeenCalledTimes(2));
    expect(loadViewerCss).toHaveBeenLastCalledWith(true);
    await waitFor(() => expect(events).toContain('text-layer'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('页面滚动区可聚焦且带可访问名称（键盘可滚动）', async () => {
    const loadViewerCss = vi.fn(() => Promise.resolve());
    render(<PdfArtifactRenderer
      preview={{ kind: 'binary', objectUrl: 'blob:pdf-test' }}
      scrollRootRef={createRef<HTMLDivElement>()}
      loadViewerCss={loadViewerCss}
    />);

    const scroller = screen.getByRole('region', { name: 'PDF 页面滚动区' });
    expect(scroller).toHaveAttribute('tabindex', '0');
    await waitFor(() => expect(events).toContain('text-layer'));
  });
});

describe('T-20261212-150 PDF 连续阅读器', () => {
  const renderPdf = (numPages = 1) => {
    mockState.numPages = numPages;
    mockState.pageWidth = 600;
    mockState.pageHeight = 800;
    return render(<PdfArtifactRenderer
      preview={{ kind: 'binary', objectUrl: 'blob:pdf-120' }}
      scrollRootRef={createRef<HTMLDivElement>()}
      loadViewerCss={() => Promise.resolve()}
    />);
  };

  it('120 页只挂载当前页 ±1，跳转 80 后释放远处 canvas，回来可重渲染', async () => {
    const user = userEvent.setup();
    renderPdf(120);

    await waitFor(() => expect(document.querySelectorAll('[data-pdf-page]')).toHaveLength(120));
    const scroller = resizeScrollerTo(820, 600);
    await waitFor(() => expect(document.querySelector('[data-pdf-page="1"]')).toHaveAttribute('data-mounted', 'true'));

    const mountedBefore = document.querySelectorAll('[data-mounted="true"]');
    expect(mountedBefore.length).toBeLessThanOrEqual(5);
    expect(mockState.renderedPages).not.toContain(60);

    const pageInput = screen.getByLabelText('页码') as HTMLInputElement;
    await user.clear(pageInput);
    await user.type(pageInput, '80{Enter}');

    await waitFor(() => expect(document.querySelector('[data-pdf-page="80"]')).toHaveAttribute('data-mounted', 'true'));
    await waitFor(() => expect(document.querySelector('[data-pdf-page="1"]')).toHaveAttribute('data-mounted', 'false'));
    expect(document.querySelector('[data-pdf-page="60"]')).toHaveAttribute('data-mounted', 'false');
    expect(document.querySelectorAll('[data-mounted="true"]').length).toBeLessThanOrEqual(3);
    expect((document.querySelector('[data-pdf-page="1"] canvas') as HTMLCanvasElement).width).toBe(0);

    // 回到第 1 页：槽仍存在，canvas/文字层可重新挂载。
    await user.clear(pageInput);
    await user.type(pageInput, '1{Enter}');
    await waitFor(() => expect(document.querySelector('[data-pdf-page="1"]')).toHaveAttribute('data-mounted', 'true'));
    expect(scroller).toHaveAttribute('tabindex', '0');
  });

  it('页尺寸分批返回时按新尺寸重算布局，跳页锚点不漂移', async () => {
    const user = userEvent.setup();
    mockState.numPages = 12;
    mockState.pageWidth = 600;
    mockState.pageHeight = 800;
    for (let page = 5; page <= 10; page += 1) {
      mockState.pageSizesByPage.set(page, { width: 800, height: 600 });
      gatePage(page);
    }
    render(<PdfArtifactRenderer
      preview={{ kind: 'binary', objectUrl: 'blob:pdf-batched' }}
      scrollRootRef={createRef<HTMLDivElement>()}
      loadViewerCss={() => Promise.resolve()}
    />);

    await waitFor(() => expect(document.querySelectorAll('[data-pdf-page]')).toHaveLength(12));
    const scroller = resizeScrollerTo(820, 600);

    // 第一批只返回 1–4 页（600×800）；5–10 页仍按 fallback 高宽比。
    await waitFor(() => expect(Number(pageSlot(4).dataset.pageHeight)).toBeCloseTo(800 * 800 / 600, 0));
    const fallbackTop10 = Number(pageSlot(10).dataset.pageTop);
    expect(Number(pageSlot(10).dataset.pageHeight)).toBeCloseTo(800 * 800 / 600, 0);

    // 在第二批尺寸返回前跳页，先按 fallback 布局定位。
    const pageInput = screen.getByLabelText('页码');
    await user.clear(pageInput);
    await user.type(pageInput, '10{Enter}');
    await waitFor(() => expect(pageInput).toHaveValue(10));
    await waitFor(() => expect(pageSlot(10)).toHaveAttribute('data-mounted', 'true'));
    const fallbackScrollTop = scroller.scrollTop;

    act(() => { releaseGatedPages([5, 6, 7, 8, 9, 10]); });

    const expectedSizes = Array.from({ length: 12 }, (_, index) => (
      index < 4
        ? { width: 600, height: 800 }
        : index < 10
          ? { width: 800, height: 600 }
          : { width: 600, height: 800 }
    ));
    const expected = buildPdfLayout({ numPages: 12, renderWidth: 800, pageSizes: expectedSizes });

    await waitFor(() => expect(Number(pageSlot(10).dataset.pageHeight)).toBeCloseTo(expected[9].height, 0));
    expect(Number(pageSlot(10).dataset.pageTop)).toBeCloseTo(expected[9].top, 0);
    expect(Number(pageSlot(10).dataset.pageTop)).toBeLessThan(fallbackTop10);

    // 10–12 页是 800×600 横页；重算后锚点应跟随新 top，而不是停在 fallback 位置。
    await waitFor(() => expect(scroller.scrollTop).toBeLessThan(fallbackScrollTop - 1000));
    expect(Math.abs(scroller.scrollTop - expected[9].top)).toBeLessThan(30);
    expect(pageInput).toHaveValue(10);
  });

  it('缩放 25%–400%，工具按钮中心锚定，百分比相对适宽', async () => {
    const user = userEvent.setup();
    renderPdf(1);
    const scroller = resizeScrollerTo(820, 600);
    await waitFor(() => expect(events).toContain('text-layer'));

    expect(screen.getByText('100%')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '放大' }));
    expect(screen.getByText('110%')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '适宽' }));
    expect(screen.getByText('100%')).toBeInTheDocument();

    const wheel = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      deltaY: -100,
      clientX: 400,
      clientY: 300,
    });
    act(() => { scroller.dispatchEvent(wheel); });
    await waitFor(() => expect(screen.getByText(/116%/)).toBeInTheDocument());
  });

  it('PageDown/PageUp 翻一屏，End/Home 到末/首页且焦点留在滚动区', async () => {
    renderPdf(120);
    await waitFor(() => expect(document.querySelectorAll('[data-pdf-page]')).toHaveLength(120));
    const scroller = resizeScrollerTo(820, 600);

    fireEvent.keyDown(scroller, { key: 'PageDown' });
    expect(scroller.scrollTop).toBe(480);
    fireEvent.keyDown(scroller, { key: 'PageUp' });
    expect(scroller.scrollTop).toBe(0);

    fireEvent.keyDown(scroller, { key: 'End' });
    await waitFor(() => expect(screen.getByLabelText('页码')).toHaveValue(120));
    expect(scroller).toHaveFocus();

    fireEvent.keyDown(scroller, { key: 'Home' });
    await waitFor(() => expect(screen.getByLabelText('页码')).toHaveValue(1));
  });

  it('单页渲染失败不影响其他页；重试 2 次后给下载出口', async () => {
    const user = userEvent.setup();
    const onDownload = vi.fn();
    mockState.failingPages.add(5);
    mockState.numPages = 120;
    mockState.pageWidth = 600;
    mockState.pageHeight = 800;
    render(<PdfArtifactRenderer
      preview={{ kind: 'binary', objectUrl: 'blob:pdf-fail' }}
      scrollRootRef={createRef<HTMLDivElement>()}
      loadViewerCss={() => Promise.resolve()}
      onDownload={onDownload}
    />);

    await waitFor(() => expect(document.querySelectorAll('[data-pdf-page]')).toHaveLength(120));
    const pageInput = screen.getByLabelText('页码');
    await user.clear(pageInput);
    await user.type(pageInput, '5{Enter}');

    await waitFor(() => expect(screen.getByText('第 5 页渲染失败')).toBeInTheDocument());
    expect(screen.queryByText('PDF 文件无法预览')).toBeNull();
    await waitFor(() => expect(document.querySelector('[data-pdf-page="4"]')).toHaveAttribute('data-status', 'ready'));

    await user.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => expect(screen.getByText('第 5 页渲染失败')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '下载原件' })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: '重试' })).toBeNull();

    await user.click(screen.getByRole('button', { name: '下载原件' }));
    expect(onDownload).toHaveBeenCalledTimes(1);
  });
});

describe('PDF 布局/缩放数学', () => {
  it('适宽下页高随宽度变化，当前阅读点换算后不漂移', () => {
    const layout = buildPdfLayout({
      numPages: 1,
      renderWidth: 780,
      pageSizes: [{ width: 600, height: 800 }],
    });
    expect(layout[0]).toMatchObject({ top: 16, width: 780, height: 1040 });

    const capture = pdfCaptureAnchor(layout, 800, 0, 0, 400, 100);
    expect(capture).toMatchObject({ pageNumber: 1, ratioY: 84 / 1040, ratioX: 390 / 780 });

    const taller = buildPdfLayout({ numPages: 1, renderWidth: 1560, pageSizes: [{ width: 600, height: 800 }] });
    const target = pdfAnchorScrollTarget(taller, capture as PdfScrollAnchor, 800);
    expect(target.scrollTop).toBe(16 + (84 / 1040) * 2080 - 100);
    expect(target.scrollLeft).toBe(10 + (390 / 780) * 1560 - 400);
  });

  it('缩放夹在 25%–400%', () => {
    expect(clampPdfZoom(0.1)).toBe(PDF_ZOOM_MIN);
    expect(clampPdfZoom(0.25)).toBe(0.25);
    expect(clampPdfZoom(1.16)).toBe(1.16);
    expect(clampPdfZoom(9)).toBe(PDF_ZOOM_MAX);
    expect(clampPdfZoom(Number.NaN)).toBe(1);
  });
});

describe('loadPdfViewerCss 装载缓存', () => {
  beforeEach(() => { cleanPdfCssLinks(); vi.resetModules(); });
  afterEach(() => { cleanPdfCssLinks(); });

  it('并发调用共享同一个 Promise 与同一个 link（正常路径去重不变）', async () => {
    const { loadPdfViewerCss } = await import('./PdfArtifactRenderer');
    const first = loadPdfViewerCss();
    const second = loadPdfViewerCss();
    expect(second).toBe(first);
    const links = document.head.querySelectorAll('link[data-pdf-viewer-css]');
    expect(links).toHaveLength(1);
    links[0].dispatchEvent(new Event('load'));
    await expect(first).resolves.toBeUndefined();
  });

  it('失败时移除失败 link 并清除 rejected 缓存，重试可重新装载', async () => {
    const { loadPdfViewerCss } = await import('./PdfArtifactRenderer');
    const first = loadPdfViewerCss();
    const firstLink = document.head.querySelector('link[data-pdf-viewer-css]') as HTMLLinkElement;
    expect(firstLink).toBeTruthy();

    firstLink.dispatchEvent(new Event('error'));
    await expect(first).rejects.toThrow('PDF viewer 样式加载失败');
    expect(document.head.querySelector('link[data-pdf-viewer-css]')).toBeNull();

    const retry = loadPdfViewerCss();
    const retryLink = document.head.querySelector('link[data-pdf-viewer-css]') as HTMLLinkElement;
    expect(retryLink).toBeTruthy();
    expect(retryLink).not.toBe(firstLink);
    retryLink.dispatchEvent(new Event('load'));
    await expect(retry).resolves.toBeUndefined();
  });

  it('forceReload 会移除旧 link 并重新装载', async () => {
    const { loadPdfViewerCss } = await import('./PdfArtifactRenderer');
    const first = loadPdfViewerCss();
    const firstLink = document.head.querySelector('link[data-pdf-viewer-css]') as HTMLLinkElement;
    firstLink.dispatchEvent(new Event('load'));
    await first;

    const reloaded = loadPdfViewerCss(true);
    const reloadedLink = document.head.querySelector('link[data-pdf-viewer-css]') as HTMLLinkElement;
    expect(reloadedLink).toBeTruthy();
    expect(reloadedLink).not.toBe(firstLink);
    reloadedLink.dispatchEvent(new Event('load'));
    await expect(reloaded).resolves.toBeUndefined();
  });
});
