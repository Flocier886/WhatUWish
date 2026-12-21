import { createRef, useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PdfArtifactRenderer, PDF_POPUP_BLOCKED_MESSAGE } from './PdfArtifactRenderer';
import {
  buildPdfLayout,
  clampPdfZoom,
  pdfAnchorScrollTarget,
  pdfCaptureAnchor,
  PDF_ZOOM_MAX,
  PDF_ZOOM_MIN,
} from './pdf/pdfLayout';
import {
  buildPdfThumbnailLayout,
  createPdfThumbnailQueue,
  nextPdfThumbnailCache,
  pdfThumbnailVisibleRange,
} from './pdf/pdfThumbnails';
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
  failingThumbnailPages: new Set<number>(),
  renderedPages: [] as number[],
  renderedThumbnailPages: [] as number[],
  documentGate: null as null | { promise: Promise<void>; release: () => void },
  rangeRequests: [] as Array<{ begin: number; end: number }>,
  receivedRanges: [] as Array<{ begin?: number; chunk?: Uint8Array }>,
  documentParams: [] as Array<Record<string, unknown>>,
  cleanupCount: 0,
  destroyCount: 0,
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
      render: (params?: { canvas?: HTMLCanvasElement }) => {
        const isThumbnail = params?.canvas?.dataset.pdfThumbnailCanvas === 'true';
        if (isThumbnail) {
          mockState.renderedThumbnailPages.push(pageNumber);
          if (mockState.failingThumbnailPages.has(pageNumber)) {
            return { promise: Promise.reject(new Error('thumbnail render failed')), cancel: () => undefined };
          }
          return { promise: Promise.resolve(), cancel: () => undefined };
        }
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
  const makeDocument = () => ({
    numPages: mockState.numPages,
    cleanup: () => {
      mockState.cleanupCount += 1;
      return Promise.resolve();
    },
    getPage: loadPage,
  });
  class PDFDataRangeTransport {
    length: number;
    initialData: Uint8Array | null;
    #listener: ((args: { type: string; begin?: number; chunk?: Uint8Array }) => void) | undefined;
    constructor(length: number, initialData: Uint8Array | null) {
      this.length = length;
      this.initialData = initialData;
    }
    transportReady(listener: (args: { type: string; begin?: number; chunk?: Uint8Array }) => void): void {
      this.#listener = listener;
    }
    onDataRange(begin: number, chunk: Uint8Array): void {
      mockState.receivedRanges.push({ begin, chunk });
      this.#listener?.({ type: 'range', begin, chunk });
    }
    onDataProgressiveRead(): void { /* noop */ }
    onDataProgressiveDone(): void { /* noop */ }
    requestDataRange(begin: number, end: number): void { void begin; void end; /* 由被测代码覆写 */ }
    abort(): void { /* 由被测代码按真实 API 覆写 */ }
  }
  return {
    GlobalWorkerOptions: {},
    TextLayer,
    PDFDataRangeTransport,
    getDocument: (params?: { range?: PDFDataRangeTransport; data?: Uint8Array; disableAutoFetch?: boolean }) => {
      mockState.documentParams.push({ ...(params ?? {}) });
      // 模拟 pdf.js：transportReady 后按 64 KiB 分块请求首个区间（end 为开区间）。
      if (params?.range) {
        params.range.transportReady(() => undefined);
        params.range.requestDataRange(0, 64 * 1024);
      }
      return {
        promise: mockState.documentGate
          ? mockState.documentGate.promise.then(() => makeDocument())
          : Promise.resolve(makeDocument()),
        destroyed: false,
        destroy: () => {
          mockState.destroyCount += 1;
          return Promise.resolve();
        },
      };
    },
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
  mockState.failingThumbnailPages.clear();
  mockState.renderedPages.length = 0;
  mockState.renderedThumbnailPages.length = 0;
  mockState.documentGate = null;
  mockState.rangeRequests.length = 0;
  mockState.receivedRanges.length = 0;
  mockState.documentParams.length = 0;
  mockState.cleanupCount = 0;
  mockState.destroyCount = 0;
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
  // jsdom 未实现 blob URL；range 打印的整包原件依赖它。每个用例重新给出干净 stub。
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(() => 'blob:stub-original'),
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });
});

afterEach(() => {
  cleanPdfCssLinks();
  vi.restoreAllMocks();
});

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

    // 只有 mounted 页槽持有 canvas；首屏 DOM canvas 数远小于 120（验收阈值 ≤6）。
    await waitFor(() => expect(document.querySelector('[data-pdf-page="1"] canvas')).not.toBeNull());
    expect(document.querySelector('[data-pdf-page="60"] canvas')).toBeNull();
    expect(document.querySelectorAll('[data-pdf-page] canvas').length).toBeLessThanOrEqual(6);
    const page1Canvas = document.querySelector('[data-pdf-page="1"] canvas') as HTMLCanvasElement;
    await waitFor(() => expect(page1Canvas.width).toBeGreaterThan(0));

    const pageInput = screen.getByLabelText('页码') as HTMLInputElement;
    await user.clear(pageInput);
    await user.type(pageInput, '80{Enter}');

    await waitFor(() => expect(document.querySelector('[data-pdf-page="80"]')).toHaveAttribute('data-mounted', 'true'));
    await waitFor(() => expect(document.querySelector('[data-pdf-page="1"]')).toHaveAttribute('data-mounted', 'false'));
    expect(document.querySelector('[data-pdf-page="60"]')).toHaveAttribute('data-mounted', 'false');
    expect(document.querySelectorAll('[data-mounted="true"]').length).toBeLessThanOrEqual(3);
    // 未 mounted 页槽不再保留 canvas 元素；被移除的 canvas 仍执行了 releaseCanvas。
    expect(document.querySelector('[data-pdf-page="1"] canvas')).toBeNull();
    expect(document.querySelector('[data-pdf-page="60"] canvas')).toBeNull();
    expect(document.querySelectorAll('[data-pdf-page] canvas').length).toBeLessThanOrEqual(6);
    expect(page1Canvas.width).toBe(0);

    // 回到第 1 页：槽仍存在，canvas/文字层可重新挂载并重新绘制。
    await user.clear(pageInput);
    await user.type(pageInput, '1{Enter}');
    await waitFor(() => expect(document.querySelector('[data-pdf-page="1"]')).toHaveAttribute('data-mounted', 'true'));
    await waitFor(() => expect(document.querySelector('[data-pdf-page="1"] canvas')).not.toBeNull());
    await waitFor(() => expect((document.querySelector('[data-pdf-page="1"] canvas') as HTMLCanvasElement).width).toBeGreaterThan(0));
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
    // 缩放百分比只有一个 polite 播报源，避免重复打断读屏。
    expect(document.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);
    expect(screen.getByText('100%')).toHaveAttribute('aria-live', 'polite');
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

  it('每页页槽以“第 N 页”作为可访问名称，未挂载与文字层失败时仍可识别', async () => {
    renderPdf(3);
    await waitFor(() => expect(document.querySelectorAll('[data-pdf-page]')).toHaveLength(3));
    const scroller = resizeScrollerTo(820, 600);
    await waitFor(() => expect(pageSlot(1)).toHaveAttribute('data-status', 'ready'));

    expect(screen.getByRole('group', { name: '第 1 页' })).toBe(pageSlot(1));
    expect(screen.getByRole('group', { name: '第 2 页' })).toBe(pageSlot(2));
    expect(screen.getByRole('group', { name: '第 3 页' })).toBe(pageSlot(3));
    expect(pageSlot(3)).toHaveAttribute('data-mounted', 'false');
    expect(pageSlot(1).querySelector('canvas')).toHaveAttribute('aria-hidden', 'true');
    expect(scroller).toHaveAttribute('tabindex', '0');
  });

  it('文字层样式加载失败时页槽仍以“第 N 页”提供可访问名称', async () => {
    mockState.numPages = 1;
    mockState.pageWidth = 600;
    mockState.pageHeight = 800;
    render(<PdfArtifactRenderer
      preview={{ kind: 'binary', objectUrl: 'blob:pdf-no-text-layer' }}
      scrollRootRef={createRef<HTMLDivElement>()}
      loadViewerCss={() => Promise.reject(new Error('css aborted'))}
    />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('PDF 文字层样式加载失败，页面图像仍可查看');
    await waitFor(() => expect(pageSlot(1)).toHaveAttribute('data-mounted', 'true'));
    const slot = screen.getByRole('group', { name: '第 1 页' });
    expect(slot).toBe(pageSlot(1));
    expect(slot.querySelector('canvas')).toHaveAttribute('aria-hidden', 'true');
    expect(events).not.toContain('text-layer');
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

describe('T-20261212-139b 缩略图轨、打印与新窗口打开', () => {
  const renderPdf = (numPages: number, onDownload?: () => void) => {
    mockState.numPages = numPages;
    mockState.pageWidth = 600;
    mockState.pageHeight = 800;
    return render(<PdfArtifactRenderer
      preview={{ kind: 'binary', objectUrl: 'blob:pdf-139b' }}
      scrollRootRef={createRef<HTMLDivElement>()}
      loadViewerCss={() => Promise.resolve()}
      onDownload={onDownload}
    />);
  };

  const openThumbnails = async (user: ReturnType<typeof userEvent.setup>) => {
    const toggle = screen.getByRole('button', { name: '缩略图' });
    await waitFor(() => expect(toggle).toBeEnabled());
    await user.click(toggle);
    return screen.findByRole('navigation', { name: '页面缩略图' });
  };

  it('120 页只为可视区与缓冲创建 canvas，不一次渲染全部缩略图', async () => {
    const user = userEvent.setup();
    renderPdf(120);
    const rail = await openThumbnails(user);
    expect(rail).toBeInTheDocument();

    await waitFor(() => expect(document.querySelectorAll('[data-pdf-thumbnail]')).toHaveLength(120));
    await waitFor(() => expect(document.querySelector('[data-pdf-thumbnail="1"]'))
      .toHaveAttribute('data-thumbnail-mounted', 'true'));

    // 轨滚动区未测量时退化为当前页 ±2（1–3），绝不请求 120 页。
    expect(document.querySelectorAll('[data-thumbnail-mounted="true"]').length).toBeLessThanOrEqual(5);
    expect(document.querySelectorAll('canvas[data-pdf-thumbnail-canvas]').length).toBeLessThanOrEqual(5);
    expect(mockState.renderedThumbnailPages.length).toBeLessThanOrEqual(5);
    expect(mockState.renderedThumbnailPages).not.toContain(80);
    expect(mockState.renderedThumbnailPages).not.toContain(120);
  });

  it('点击缩略图跳页、当前页高亮且焦点回到正文滚动区；键盘 Enter 同样可跳页', async () => {
    const user = userEvent.setup();
    renderPdf(120);
    await openThumbnails(user);
    const scroller = screen.getByRole('region', { name: 'PDF 页面滚动区' });

    await user.click(screen.getByRole('button', { name: '第 80 页' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '第 80 页' }))
      .toHaveAttribute('aria-current', 'page'));
    expect(document.querySelector('[data-pdf-thumbnail="80"]'))
      .toHaveAttribute('data-thumbnail-current', 'true');
    expect(scroller).toHaveFocus();
    await waitFor(() => expect(document.querySelector('[data-pdf-page="80"]'))
      .toHaveAttribute('data-mounted', 'true'));

    const page60 = screen.getByRole('button', { name: '第 60 页' });
    page60.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByLabelText('页码')).toHaveValue(60));
    expect(document.querySelector('[data-pdf-thumbnail="60"]'))
      .toHaveAttribute('data-thumbnail-current', 'true');
    expect(scroller).toHaveFocus();
  });

  it('Esc 关闭缩略图轨并把焦点交还切换按钮', async () => {
    const user = userEvent.setup();
    renderPdf(12);
    const rail = await openThumbnails(user);
    const toggle = screen.getByRole('button', { name: '缩略图' });

    fireEvent.keyDown(rail, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('navigation', { name: '页面缩略图' })).toBeNull());
    expect(toggle).toHaveFocus();
  });

  it('单个缩略图失败只影响该项并可重试，正文同页不受影响', async () => {
    const user = userEvent.setup();
    mockState.failingThumbnailPages.add(5);
    renderPdf(120);
    await openThumbnails(user);

    await user.click(screen.getByRole('button', { name: '第 5 页' }));
    const retry = await screen.findByRole('button', { name: '缩略图加载失败，重试' });
    expect(screen.getByRole('button', { name: '第 5 页' })).toBeInTheDocument();
    expect(document.querySelector('[data-pdf-thumbnail="5"]'))
      .toHaveAttribute('data-thumbnail-mounted', 'true');
    // 正文第 5 页使用独立 render 通道，仍正常 ready。
    await waitFor(() => expect(document.querySelector('[data-pdf-page="5"]'))
      .toHaveAttribute('data-status', 'ready'));

    mockState.failingThumbnailPages.delete(5);
    await user.click(retry);
    await waitFor(() => expect(screen.queryByRole('button', { name: '缩略图加载失败，重试' })).toBeNull());
    expect(mockState.renderedThumbnailPages.filter((page) => page === 5).length).toBeGreaterThanOrEqual(2);
  });

  const captureLoadListener = (opened: Record<string, unknown>) => {
    const listeners: EventListener[] = [];
    opened.addEventListener = vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
      if (type !== 'load') return;
      listeners.push(typeof listener === 'function' ? listener : (event) => listener.handleEvent(event));
    });
    return () => {
      act(() => {
        // 模拟浏览器 load 事件；重复触发用于验证 once/防重入。
        listeners.forEach((listener) => listener(new Event('load')));
        listeners.forEach((listener) => listener(new Event('load')));
      });
    };
  };

  it('打印打开原件窗口，只有 load 后才 print()，且不重复触发', async () => {
    const user = userEvent.setup();
    const print = vi.fn();
    const focus = vi.fn();
    const opened: Record<string, unknown> = {
      opener: {} as Window | null,
      document: { readyState: 'loading' },
      focus,
      print,
    };
    const fireLoad = captureLoadListener(opened);
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(opened as unknown as Window);

    renderPdf(1);
    const printButton = screen.getByRole('button', { name: '打印' });
    await waitFor(() => expect(printButton).toBeEnabled());
    await user.click(printButton);

    expect(openSpy).toHaveBeenCalledWith('blob:pdf-139b', '_blank');
    expect(opened.opener).toBeNull();
    expect(print).not.toHaveBeenCalled();
    expect(screen.queryByText(PDF_POPUP_BLOCKED_MESSAGE)).toBeNull();

    fireLoad();
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('目标窗口 readyState=complete 但未收到 load 时同样不立即打印', async () => {
    const user = userEvent.setup();
    const print = vi.fn();
    const opened: Record<string, unknown> = {
      opener: {} as Window | null,
      document: { readyState: 'complete' },
      focus: vi.fn(),
      print,
    };
    const fireLoad = captureLoadListener(opened);
    vi.spyOn(window, 'open').mockReturnValue(opened as unknown as Window);

    renderPdf(1);
    const printButton = screen.getByRole('button', { name: '打印' });
    await waitFor(() => expect(printButton).toBeEnabled());
    await user.click(printButton);

    expect(print).not.toHaveBeenCalled();
    fireLoad();
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('打印弹窗被拦截时显示内联提示与下载原件回退', async () => {
    const user = userEvent.setup();
    const onDownload = vi.fn();
    vi.spyOn(window, 'open').mockReturnValue(null);

    renderPdf(1, onDownload);
    const printButton = screen.getByRole('button', { name: '打印' });
    await waitFor(() => expect(printButton).toBeEnabled());
    await user.click(printButton);

    expect(await screen.findByText(PDF_POPUP_BLOCKED_MESSAGE)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '下载原件' }));
    expect(onDownload).toHaveBeenCalledTimes(1);
  });

  it('新窗口打开经 about:blank 取得引用并导航到原件，opener 断开；拦截时提示', async () => {
    const user = userEvent.setup();
    const opened = {
      opener: {} as Window | null,
      location: { href: 'about:blank' },
    } as unknown as Window;
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(opened);
    renderPdf(1);
    const openButton = screen.getByRole('button', { name: '新窗口打开' });
    await waitFor(() => expect(openButton).toBeEnabled());

    await user.click(openButton);
    expect(openSpy).toHaveBeenCalledWith('about:blank', '_blank');
    expect((opened as unknown as { opener: unknown }).opener).toBeNull();
    expect((opened as unknown as { location: { href: string } }).location.href)
      .toBe('blob:pdf-139b');
    expect(screen.queryByText(PDF_POPUP_BLOCKED_MESSAGE)).toBeNull();

    openSpy.mockReturnValue(null);
    await user.click(openButton);
    expect(await screen.findByText(PDF_POPUP_BLOCKED_MESSAGE)).toBeInTheDocument();
  });

  it('文档加载中时缩略图、打印、新窗口打开按钮禁用，加载完成后可用', async () => {
    let release!: () => void;
    mockState.documentGate = {
      promise: new Promise<void>((resolve) => { release = resolve; }),
      release: () => release(),
    };
    renderPdf(12);

    expect(screen.getByRole('button', { name: '缩略图' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '打印' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '新窗口打开' })).toBeDisabled();

    act(() => { mockState.documentGate?.release(); });
    await waitFor(() => expect(screen.getByRole('button', { name: '打印' })).toBeEnabled());
    expect(screen.getByRole('button', { name: '缩略图' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '新窗口打开' })).toBeEnabled();
  });
});

describe('PDF 缩略图布局/缓存/并发', () => {
  it('可视区 ± 缓冲只覆盖少量页，未达 120 页', () => {
    const ratios = Array.from({ length: 120 }, () => 800 / 600);
    const layout = buildPdfThumbnailLayout(120, ratios);
    const range = pdfThumbnailVisibleRange(layout, 0, 600, 2, 1);
    expect(range.first).toBe(1);
    expect(range.last).toBeLessThan(10);
    expect(range.last - range.first + 1).toBeLessThan(10);
  });

  it('可视区外缓存最多保留 30 页，可视区始终保留', () => {
    const previous = Array.from({ length: 120 }, (_, index) => index + 1);
    const mounted = nextPdfThumbnailCache(previous, 50, 55, 120);
    const extra = mounted.filter((page) => page < 50 || page > 55);
    expect(extra.length).toBeLessThanOrEqual(30);
    for (let page = 50; page <= 55; page += 1) expect(mounted).toContain(page);
  });

  it('缩略图 render 队列并发 ≤2，取消排队任务后不再启动', async () => {
    const queue = createPdfThumbnailQueue(2);
    const started: string[] = [];
    const releases: Array<() => void> = [];
    const makeTask = (id: string) => () => new Promise<void>((resolve) => {
      started.push(id);
      releases.push(resolve);
    });

    queue.enqueue(makeTask('a'));
    queue.enqueue(makeTask('b'));
    const cancelThird = queue.enqueue(makeTask('c'));
    cancelThird();

    expect(started).toEqual(['a', 'b']);
    releases.shift()?.();
    await Promise.resolve();
    await Promise.resolve();
    // 第 3 个任务已取消，空出的并发位不会启动它。
    expect(started).toEqual(['a', 'b']);
    releases.forEach((release) => release());
  });
});

describe('T-20261213-139d PDF Range 装载', () => {
  it('range 值不 fetch 整包；pdf.js 开区间转换为闭区间并在卸载时 abort', async () => {
    let capturedSignal: AbortSignal | undefined;
    const loadRange = vi.fn((_start: number, _endInclusive: number, signal: AbortSignal): Promise<never> => {
      capturedSignal = signal;
      return new Promise<never>(() => undefined);
    });

    const { unmount } = render(<PdfArtifactRenderer
      preview={{ kind: 'pdf-range', totalSize: 5 * 1024 * 1024, loadRange }}
      scrollRootRef={createRef<HTMLDivElement>()}
      loadViewerCss={() => Promise.resolve()}
    />);

    await waitFor(() => expect(loadRange).toHaveBeenCalled());
    expect(loadRange.mock.calls[0].slice(0, 2)).toEqual([0, 64 * 1024 - 1]);
    expect(fetch).not.toHaveBeenCalled();
    // T-20261213-169：range 装载禁用 pdf.js 预取；url/整包路径不得带此参数。
    const rangeParams = mockState.documentParams.find((params) => params.range);
    expect(rangeParams?.disableAutoFetch).toBe(true);
    expect(screen.getByRole('region', { name: 'PDF 页面滚动区' })).toBeInTheDocument();
    expect(capturedSignal?.aborted).toBe(false);

    unmount();
    expect(capturedSignal?.aborted).toBe(true);
  });

  it('range 请求成功后卸载会 cleanup document 并 destroy loading task', async () => {
    const loadRange = vi.fn().mockResolvedValue({
      bytes: new Uint8Array(64 * 1024),
      totalSize: 5 * 1024 * 1024,
    });
    const { unmount } = render(<PdfArtifactRenderer
      preview={{ kind: 'pdf-range', totalSize: 5 * 1024 * 1024, loadRange }}
      scrollRootRef={createRef<HTMLDivElement>()}
      loadViewerCss={() => Promise.resolve()}
    />);

    await waitFor(() => expect(mockState.receivedRanges.length).toBeGreaterThan(0));
    expect(mockState.receivedRanges[0].begin).toBe(0);
    expect(mockState.receivedRanges[0].chunk).toBeInstanceOf(Uint8Array);

    unmount();
    await waitFor(() => expect(mockState.cleanupCount).toBeGreaterThanOrEqual(1));
    expect(mockState.destroyCount).toBeGreaterThanOrEqual(1);
  });
});

describe('T-20261213-169 PDF Range 按需字节与打印', () => {
  const renderRange = (
    numPages: number,
    loadRange = vi.fn(async () => ({ bytes: new Uint8Array(8), totalSize: 1000 })),
  ) => {
    mockState.numPages = numPages;
    mockState.pageWidth = 600;
    mockState.pageHeight = 800;
    return render(<PdfArtifactRenderer
      preview={{ kind: 'pdf-range', totalSize: 1000, loadRange }}
      scrollRootRef={createRef<HTMLDivElement>()}
      loadViewerCss={() => Promise.resolve()}
    />);
  };

  const createFakePopup = (initialReadyState: string) => {
    const order: string[] = [];
    const listeners: EventListener[] = [];
    let href = 'about:blank';
    let readyState = initialReadyState;
    const print = vi.fn();
    const focus = vi.fn();
    const close = vi.fn();
    const popup: Record<string, unknown> = {
      opener: {} as Window | null,
      focus,
      print,
      close,
      addEventListener: vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
        if (type !== 'load') return;
        order.push('listen');
        listeners.push(typeof listener === 'function'
          ? listener
          : (event) => listener.handleEvent(event));
      }),
    };
    Object.defineProperty(popup, 'document', {
      configurable: true,
      get: () => ({ get readyState() { return readyState; } }),
    });
    Object.defineProperty(popup, 'location', {
      configurable: true,
      get: () => ({
        get href() { return href; },
        set href(value: string) { href = value; order.push('navigate'); },
      }),
    });
    return {
      popup: popup as unknown as Window,
      order,
      print,
      focus,
      close,
      href: () => href,
      setReadyState: (value: string) => { readyState = value; },
      fireLoad: () => {
        act(() => {
          listeners.forEach((listener) => listener(new Event('load')));
          listeners.forEach((listener) => listener(new Event('load')));
        });
      },
    };
  };

  it('url 整包路径不传 disableAutoFetch', async () => {
    render(<PdfArtifactRenderer
      preview={{ kind: 'binary', objectUrl: 'blob:pdf-url' }}
      scrollRootRef={createRef<HTMLDivElement>()}
      loadViewerCss={() => Promise.resolve()}
    />);

    await waitFor(() => expect(mockState.documentParams.length).toBeGreaterThan(0));
    expect(fetch).toHaveBeenCalledWith('blob:pdf-url');
    expect(mockState.documentParams[0].disableAutoFetch).toBeUndefined();
  });

  it('range 打印在导航前注册 load 监听，load 只触发一次 print()', async () => {
    const user = userEvent.setup();
    const fake = createFakePopup('loading');
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(fake.popup);

    renderRange(1);
    const printButton = screen.getByRole('button', { name: '打印' });
    await waitFor(() => expect(printButton).toBeEnabled());
    await user.click(printButton);

    await waitFor(() => expect(fake.href()).toBe('blob:stub-original'));
    expect(openSpy).toHaveBeenCalledWith('about:blank', '_blank');
    // 旧实现先导航后挂监听；这里必须是监听先于导航，才接得到 blob 的 load。
    expect(fake.order).toEqual(['listen', 'navigate']);
    expect(fake.print).not.toHaveBeenCalled();

    fake.fireLoad();
    expect(fake.print).toHaveBeenCalledTimes(1);
    expect(fake.focus).toHaveBeenCalled();
  });

  it('range 打印漏掉 load 时由 readyState 短轮询兜底，同样只 print() 一次', async () => {
    const user = userEvent.setup();
    const fake = createFakePopup('loading');
    vi.spyOn(window, 'open').mockReturnValue(fake.popup);

    renderRange(1);
    const printButton = screen.getByRole('button', { name: '打印' });
    await waitFor(() => expect(printButton).toBeEnabled());
    await user.click(printButton);
    await waitFor(() => expect(fake.href()).toBe('blob:stub-original'));

    // 模拟 load 事件丢失，只把弹窗文档置为 complete。
    fake.setReadyState('complete');
    await waitFor(() => expect(fake.print).toHaveBeenCalledTimes(1));

    fake.fireLoad();
    expect(fake.print).toHaveBeenCalledTimes(1);
  });

  it('range 首屏不为可视区外缓冲页预渲染，跳末页才挂载并渲染该页', async () => {
    const user = userEvent.setup();
    renderRange(3);
    await waitFor(() => expect(document.querySelectorAll('[data-pdf-page]')).toHaveLength(3));
    resizeScrollerTo(400, 700);

    await waitFor(() => expect(pageSlot(1)).toHaveAttribute('data-mounted', 'true'));
    // 视口 700 / 页高 ≈533：第 1–2 页可见，第 3 页是离屏缓冲页，range 模式不得预渲染，
    // 否则会为了末页大图像提前发整段 Range，跳页时自然看不到“新请求”。
    await waitFor(() => expect(pageSlot(2)).toHaveAttribute('data-mounted', 'true'));
    expect(pageSlot(3)).toHaveAttribute('data-mounted', 'false');
    expect(mockState.renderedPages).not.toContain(3);

    const pageInput = screen.getByLabelText('页码');
    await user.clear(pageInput);
    await user.type(pageInput, '3{Enter}');

    await waitFor(() => expect(pageSlot(3)).toHaveAttribute('data-mounted', 'true'));
    await waitFor(() => expect(mockState.renderedPages).toContain(3));
  });
});

function ExternalPdfHarness({ onDownload }: { onDownload?: () => void }) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  return <>
    <div data-testid="pdf-toolbar-slot" ref={setSlot} />
    {slot && <PdfArtifactRenderer
      preview={{ kind: 'binary', objectUrl: 'blob:pdf-external' }}
      scrollRootRef={createRef<HTMLDivElement>()}
      loadViewerCss={() => Promise.resolve()}
      toolbarSlot={slot}
      onDownload={onDownload}
    />}
  </>;
}

describe('T-20261216-267 PDF 外部工具栏 portal', () => {
  it('专属控件 portal 到宿主槽，旧内部工具栏不渲染；缩略图默认展开可收合', async () => {
    mockState.numPages = 3;
    mockState.pageWidth = 600;
    mockState.pageHeight = 800;
    const user = userEvent.setup();
    render(<ExternalPdfHarness />);
    const slot = screen.getByTestId('pdf-toolbar-slot');
    await waitFor(() => expect(within(slot).getByLabelText('页码')).toBeEnabled());

    expect(within(slot).getByRole('group', { name: '翻页' })).toBeInTheDocument();
    expect(within(slot).getByRole('group', { name: '缩放' })).toBeInTheDocument();
    expect(within(slot).getByRole('button', { name: '适宽' })).toBeInTheDocument();
    expect(within(slot).getByRole('button', { name: '更多操作' })).toBeInTheDocument();
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '新窗口打开' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: '缩略图' })).toHaveLength(1);
    expect(document.querySelector('[data-external-toolbar="true"]')).not.toBeNull();

    const rail = screen.getByRole('navigation', { name: '页面缩略图' });
    expect(rail).toHaveAttribute('data-orientation', 'vertical');
    const toggle = within(slot).getByRole('button', { name: '缩略图' });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('navigation', { name: '页面缩略图' })).not.toBeInTheDocument();
    await user.click(toggle);
    expect(screen.getByRole('navigation', { name: '页面缩略图' })).toBeInTheDocument();
  });

  it('更多菜单桌面只有打印/新窗口原件，打开聚焦首项、Esc 关闭并回焦；点击打印走既有 window.open 通道', async () => {
    mockState.numPages = 2;
    mockState.pageWidth = 600;
    mockState.pageHeight = 800;
    const user = userEvent.setup();
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    render(<ExternalPdfHarness />);
    const slot = screen.getByTestId('pdf-toolbar-slot');
    const more = within(slot).getByRole('button', { name: '更多操作' });
    await waitFor(() => expect(more).toBeEnabled());

    await user.click(more);
    expect(screen.getByRole('menu', { name: '更多操作' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '打印' })).toHaveFocus();
    expect(screen.queryByRole('menuitem', { name: '适应宽度' })).not.toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '新窗口打开原件' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu', { name: '更多操作' })).not.toBeInTheDocument();
    expect(more).toHaveFocus();

    await user.click(more);
    await user.click(screen.getByRole('menuitem', { name: '打印' }));
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0][0]).toBe('blob:pdf-external');
  });

  it('≤640 时更多菜单加入“适应宽度”且工具栏不渲染桌面“适宽”，缩略图轨横排', async () => {
    mockState.numPages = 2;
    mockState.pageWidth = 600;
    mockState.pageHeight = 800;
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes('640'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    })) as unknown as typeof window.matchMedia;
    try {
      const user = userEvent.setup();
      render(<ExternalPdfHarness />);
      const slot = screen.getByTestId('pdf-toolbar-slot');
      const more = within(slot).getByRole('button', { name: '更多操作' });
      await waitFor(() => expect(more).toBeEnabled());
      expect(within(slot).queryByRole('button', { name: '适宽' })).not.toBeInTheDocument();
      expect(screen.getByRole('navigation', { name: '页面缩略图' })).toHaveAttribute('data-orientation', 'horizontal');

      await user.click(more);
      expect(screen.getByRole('menuitem', { name: '适应宽度' })).toBeInTheDocument();
      await user.click(screen.getByRole('menuitem', { name: '适应宽度' }));
      expect(screen.queryByRole('menu', { name: '更多操作' })).not.toBeInTheDocument();
    } finally {
      window.matchMedia = original;
    }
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

describe('T-20261217-314 R3 末页判定/页码夹取', () => {
  function renderPdfPages(numPages: number) {
    mockState.numPages = numPages;
    mockState.pageWidth = 600;
    mockState.pageHeight = 800;
    return render(<PdfArtifactRenderer
      preview={{ kind: 'binary', objectUrl: 'blob:pdf-r3' }}
      scrollRootRef={createRef<HTMLDivElement>()}
      loadViewerCss={() => Promise.resolve()}
    />);
  }

  const maxScrollFor = (pageNumber: number, viewportHeight: number): number => {
    const slot = pageSlot(pageNumber);
    return Number(slot.dataset.pageTop) + Number(slot.dataset.pageHeight) + 24 - viewportHeight;
  };

  it('2 页：滚动到文末/下一页不回落第 1 页；输入 999/0 正确夹取且禁用状态一致', async () => {
    const user = userEvent.setup();
    renderPdfPages(2);
    await waitFor(() => expect(document.querySelectorAll('[data-pdf-page]')).toHaveLength(2));
    const scroller = resizeScrollerTo(820, 1400);
    // 等真实页尺寸（600×800）落地：预取批次晚于初帧时 fallback 比例会把布局改高，滚动目标必须按最终布局计算。
    await waitFor(() => expect(Number(pageSlot(2).dataset.pageHeight)).toBeCloseTo(800 * 800 / 600, 0));
    await waitFor(() => expect(Number(pageSlot(2).dataset.pageTop)).toBeGreaterThan(0));

    const maxScrollTop = maxScrollFor(2, 1400);
    expect(maxScrollTop).toBeGreaterThan(0);
    act(() => { scroller.scrollTop = maxScrollTop; fireEvent.scroll(scroller); });
    await waitFor(() => expect(screen.getByLabelText('页码')).toHaveValue(2));
    expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '上一页' })).toBeEnabled();

    const input = screen.getByLabelText('页码') as HTMLInputElement;
    await user.clear(input);
    await user.type(input, '999{Enter}');
    await waitFor(() => expect(input).toHaveValue(2));
    expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled();

    await user.clear(input);
    await user.type(input, '0{Enter}');
    await waitFor(() => expect(input).toHaveValue(1));
    expect(screen.getByRole('button', { name: '上一页' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '下一页' })).toBeEnabled();
  });

  it('120 页：输入 120 后滚到文末仍为 120，下一页禁用', async () => {
    const user = userEvent.setup();
    renderPdfPages(120);
    await waitFor(() => expect(document.querySelectorAll('[data-pdf-page]')).toHaveLength(120));
    const scroller = resizeScrollerTo(820, 1400);
    await waitFor(() => expect(Number(pageSlot(120).dataset.pageHeight)).toBeCloseTo(800 * 800 / 600, 0));
    await waitFor(() => expect(Number(pageSlot(120).dataset.pageTop)).toBeGreaterThan(0));

    const input = screen.getByLabelText('页码') as HTMLInputElement;
    await user.clear(input);
    await user.type(input, '120{Enter}');
    await waitFor(() => expect(input).toHaveValue(120));

    // 模拟浏览器把超出范围的跳页目标夹到 maxScrollTop，再派发滚动事件。
    const maxScrollTop = maxScrollFor(120, 1400);
    expect(maxScrollTop).toBeGreaterThan(0);
    act(() => { scroller.scrollTop = maxScrollTop; fireEvent.scroll(scroller); });
    await waitFor(() => expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled());
    expect(input).toHaveValue(120);
  });
});
