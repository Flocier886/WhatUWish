import { createRef } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PdfArtifactRenderer } from './PdfArtifactRenderer';

const events: string[] = [];

vi.mock('pdfjs-dist', () => {
  class TextLayer {
    constructor() { events.push('text-layer'); }
    render() { return Promise.resolve(); }
  }
  return {
    GlobalWorkerOptions: {},
    TextLayer,
    getDocument: () => ({
      promise: Promise.resolve({
        numPages: 1,
        cleanup: () => Promise.resolve(),
        getPage: () => Promise.resolve({
          getViewport: () => ({ width: 100, height: 100, scale: 1 }),
          getTextContent: () => Promise.resolve({ items: [] }),
          render: () => ({ promise: Promise.resolve(), cancel: () => undefined }),
        }),
      }),
    }),
  };
});

vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: 'worker.js' }));

const cleanPdfCssLinks = () => {
  document.head.querySelectorAll('link[data-pdf-viewer-css]').forEach((node) => node.remove());
};

beforeEach(() => {
  events.length = 0;
  cleanPdfCssLinks();
  vi.stubGlobal('ResizeObserver', class {
    observe() { /* noop */ }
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
