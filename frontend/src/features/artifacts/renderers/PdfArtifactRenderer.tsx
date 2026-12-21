import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  MoreHorizontal,
  ExternalLink,
  PanelLeft,
  Printer,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import pdfViewerCssUrl from 'pdfjs-dist/web/pdf_viewer.css?url';
import { DropdownMenu, DropdownMenuItem } from '@/components/ui';
import type { ArtifactRendererProps } from './MarkdownArtifactRenderer';
import { ToolbarIconButton, ViewerPageGroup, ViewerZoomGroup } from '../viewer/ViewerToolbar';
import { useNarrowViewer } from '../viewer/useMediaQuery';
import { PdfPageSlot } from './pdf/PdfPageSlot';
import { PdfThumbnailRail } from './pdf/PdfThumbnailRail';
import { usePdfDocument, PDF_GENERIC_ERROR, type PdfDocumentSource } from './pdf/usePdfDocument';
import { usePdfPageMetrics } from './pdf/usePdfPageMetrics';
import {
  PDF_READER_PADDING_TOP,
  PDF_ZOOM_MAX,
  PDF_ZOOM_MIN,
  PDF_ZOOM_STEP,
  PDF_ZOOM_WHEEL_SENSITIVITY,
  buildPdfLayout,
  clampPdfZoom,
  pdfAnchorScrollTarget,
  pdfCaptureAnchor,
  pdfCurrentPage,
  pdfPageLeft,
  pdfRenderWidth,
  pdfVisibleRange,
} from './pdf/pdfLayout';
import type { PdfPageLayoutEntry, PdfScrollAnchor, PdfTextLayerStatus, PdfZoomMode } from './pdf/pdfTypes';
import styles from './PdfArtifactRenderer.module.css';

let pdfViewerCssPromise: Promise<unknown> | undefined;

/**
 * T-20261211-109：pdf viewer 样式只在首次打开 PDF 并创建 TextLayer 前装载。
 * `?url` 只把样式文件登记为独立资源，不进入入口/路由的 modulepreload 依赖表；
 * 不得回到静态 `import 'pdfjs-dist/web/pdf_viewer.css'`——那会随首页/对话首屏下载。
 *
 * 失败时清除模块级缓存并移除失败的 link，`forceReload` 可重新装载；
 * 正常路径下同一 Promise 仍被并发调用方共享（去重不变）。
 */
export function loadPdfViewerCss(forceReload = false): Promise<unknown> {
  if (forceReload) {
    pdfViewerCssPromise = undefined;
    if (typeof document !== 'undefined') {
      document.querySelectorAll('link[data-pdf-viewer-css]').forEach((node) => node.remove());
    }
  }
  pdfViewerCssPromise ??= new Promise<void>((resolve, reject) => {
    if (typeof document === 'undefined') { resolve(); return; }
    if (document.querySelector('link[data-pdf-viewer-css]')) { resolve(); return; }
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = pdfViewerCssUrl;
    link.dataset.pdfViewerCss = 'true';
    link.onload = () => resolve();
    link.onerror = () => {
      // 不缓存 rejected Promise：移除失败 link，下一次调用（含重试）重新插入并请求。
      link.remove();
      pdfViewerCssPromise = undefined;
      reject(new Error('PDF viewer 样式加载失败'));
    };
    document.head.appendChild(link);
  });
  return pdfViewerCssPromise;
}

/** 跳页后页槽顶部与滚动区顶部的间距。 */
const PAGE_JUMP_MARGIN = 8;

/** 弹窗被拦截时的统一提示；打印/新窗口共用。 */
export const PDF_POPUP_BLOCKED_MESSAGE = '浏览器拦截了新窗口，请允许弹窗或下载原件。';

/**
 * T-20261212-150：PDF 连续阅读器。
 *
 * - 所有页槽始终存在并占位；只有可视区 ±1 页挂载 canvas/文字层。
 * - 当前页随滚动更新；页码输入、上一页/下一页、Home/End 都走同一跳转通道。
 * - 缩放百分比相对适宽（100%），范围 25%–400%；Ctrl/⌘+wheel 以指针为锚。
 * - 单页失败只影响本槽；文字层 CSS 失败沿用顶部提示与重试。
 */
export function PdfArtifactRenderer({ preview, onDownload, toolbarSlot, loadViewerCss = loadPdfViewerCss }: ArtifactRendererProps & {
  /** 测试注入点；生产路径固定为动态 `import()`，保证首屏闭包不含 pdf 样式。 */
  loadViewerCss?: (forceReload?: boolean) => Promise<unknown>;
}) {
  const externalToolbar = toolbarSlot !== undefined;
  const narrow = useNarrowViewer();
  const objectUrl = preview.kind === 'binary' ? preview.objectUrl : undefined;
  const rangePreview = preview.kind === 'pdf-range' ? preview : undefined;
  // source 必须稳定：usePdfDocument 以 source 身份作为装载/清理边界。
  const documentSource = useMemo<PdfDocumentSource | undefined>(() => {
    if (objectUrl) return { kind: 'url', objectUrl };
    if (rangePreview) {
      return { kind: 'range', totalSize: rangePreview.totalSize, loadRange: rangePreview.loadRange };
    }
    return undefined;
  }, [objectUrl, rangePreview]);
  const { document, status: documentStatus, errorMessage, retry: retryDocument } = usePdfDocument(documentSource);

  const scrollerRef = useRef<HTMLDivElement>(null);
  const pageInputRef = useRef<HTMLInputElement>(null);
  const thumbnailsButtonRef = useRef<HTMLButtonElement>(null);
  const pendingScrollRef = useRef<PdfScrollAnchor | null>(null);
  const currentPageRef = useRef(1);
  const zoomRef = useRef(1);
  const zoomModeRef = useRef<PdfZoomMode>('fit');
  const contentWidthRef = useRef(0);
  const layoutRef = useRef<PdfPageLayoutEntry[]>([]);
  const forceCssReloadRef = useRef(false);

  const [contentWidth, setContentWidth] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [scrollRequest, setScrollRequest] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [zoomMode, setZoomMode] = useState<PdfZoomMode>('fit');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageDraft, setPageDraft] = useState('1');
  const [textLayerStatus, setTextLayerStatus] = useState<PdfTextLayerStatus>('idle');
  const [cssAttempt, setCssAttempt] = useState(0);
  const [firstPageSettled, setFirstPageSettled] = useState(false);
  const [thumbnailsOpen, setThumbnailsOpen] = useState(externalToolbar);
  const [moreOpen, setMoreOpen] = useState(false);
  const [popupNotice, setPopupNotice] = useState<string>();
  const originalBlobUrlRef = useRef<string | undefined>(undefined);
  const originalLoadRef = useRef<AbortController | undefined>(undefined);

  // range 模式打印/新窗口需要整包；只在用户触发时获取，并在卸载时释放。
  useEffect(() => () => {
    originalLoadRef.current?.abort();
    if (originalBlobUrlRef.current) {
      URL.revokeObjectURL(originalBlobUrlRef.current);
      originalBlobUrlRef.current = undefined;
    }
  }, []);

  // 首帧适宽：在 paint 前同步测量，避免以 contentWidth=0 的 1px 页槽先上屏。
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const width = scroller.clientWidth;
    const height = scroller.clientHeight;
    setContentWidth((value) => value === width ? value : width);
    if (height > 0) setViewportHeight((value) => value === height ? value : height);
  }, []);

  const numPages = document?.numPages ?? 0;

  /**
   * 重排前按“当前页 + 视口内纵向比例”保存锚点。
   * 优先使用页码而不是滚动位置：跳页发生在尺寸预取完成前时，几何位置可能落在别的页上，
   * 而页码才是用户刚选择的页。
   */
  const captureCurrentPageAnchor = useCallback(() => {
    const scroller = scrollerRef.current;
    const entry = layoutRef.current[currentPageRef.current - 1];
    if (!scroller || !entry) return;
    const contentWidth = contentWidthRef.current;
    const ratioY = Math.min(1, Math.max(0, (scroller.scrollTop + PDF_READER_PADDING_TOP - entry.top) / entry.height));
    const left = pdfPageLeft(entry.width, contentWidth);
    const ratioX = entry.width > 0 ? Math.min(1, Math.max(0, (scroller.scrollLeft - left) / entry.width)) : 0;
    pendingScrollRef.current = {
      pageNumber: currentPageRef.current,
      ratioY,
      ratioX,
      viewportX: 0,
      viewportY: PDF_READER_PADDING_TOP,
    };
  }, []);

  const handleMetricsWillChange = useCallback(() => {
    captureCurrentPageAnchor();
  }, [captureCurrentPageAnchor]);

  const { pageSizes, fallbackRatio } = usePdfPageMetrics(document, handleMetricsWillChange);

  const layout = useMemo(() => buildPdfLayout({
    numPages,
    renderWidth: pdfRenderWidth(contentWidth, zoom),
    pageSizes,
    fallbackRatio,
  }), [contentWidth, fallbackRatio, numPages, pageSizes, zoom]);

  useLayoutEffect(() => {
    layoutRef.current = layout;
    zoomRef.current = zoom;
    zoomModeRef.current = zoomMode;
    contentWidthRef.current = contentWidth;
  }, [contentWidth, layout, zoom, zoomMode]);

  // 缩放/重排/跳页后恢复锚点：新布局已提交，直接用布局数学换算滚动位置。
  useLayoutEffect(() => {
    const pending = pendingScrollRef.current;
    const scroller = scrollerRef.current;
    if (!pending || !scroller || layout.length === 0) return;
    const target = pdfAnchorScrollTarget(layout, pending, contentWidth);
    pendingScrollRef.current = null;
    scroller.scrollTop = target.scrollTop;
    scroller.scrollLeft = target.scrollLeft;
    setScrollTop(scroller.scrollTop);
  }, [contentWidth, layout, scrollRequest]);

  // 切产物/重新打开时必须从第 1 页开始；页码持久化不在本卡。
  useEffect(() => {
    if (!document) return;
    currentPageRef.current = 1;
    setCurrentPage(1);
    setPageDraft('1');
    setZoom(1);
    setZoomMode('fit');
    setFirstPageSettled(false);
    setThumbnailsOpen(externalToolbar);
    setMoreOpen(false);
    setPopupNotice(undefined);
    pendingScrollRef.current = null;
    const scroller = scrollerRef.current;
    if (scroller) {
      scroller.scrollTop = 0;
      scroller.scrollLeft = 0;
    }
    setScrollTop(0);
  }, [document, externalToolbar]);

  // 文字层样式按需装载：失败只降级文字层；重试复用同一 forceReload 语义。
  useEffect(() => {
    if (!document) { setTextLayerStatus('idle'); return; }
    let cancelled = false;
    const force = forceCssReloadRef.current;
    forceCssReloadRef.current = false;
    setTextLayerStatus('loading');
    void loadViewerCss(force).then(() => {
      if (!cancelled) setTextLayerStatus('ready');
    }).catch(() => {
      if (!cancelled) setTextLayerStatus('error');
    });
    return () => { cancelled = true; };
  }, [cssAttempt, document, loadViewerCss]);

  // 宽度变化（检查器展开/收起）在适宽模式下重排；先保存锚点再提交新宽度。
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const measure = (nextWidth: number, nextHeight: number, capture: boolean) => {
      const roundedWidth = Math.max(0, Math.round(nextWidth));
      if (capture && Math.abs(roundedWidth - contentWidthRef.current) > 0.5) {
        captureCurrentPageAnchor();
      }
      setContentWidth(roundedWidth);
      if (nextHeight > 0) setViewportHeight((value) => value === nextHeight ? value : nextHeight);
    };
    // 滚动区 padding 为 0（内边距在 .pages 上），clientWidth 即适宽基准。
    measure(scroller.clientWidth, scroller.clientHeight, true);
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      // 滚动区本身 padding 为 0，contentRect 宽度即适宽基准。
      measure(entry.contentRect.width, scroller.clientHeight, true);
    });
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [captureCurrentPageAnchor]);

  const syncScrollState = useCallback((scroller: HTMLDivElement) => {
    setScrollTop(scroller.scrollTop);
    const height = scroller.clientHeight;
    if (height > 0) setViewportHeight((value) => value === height ? value : height);
    const page = pdfCurrentPage(layoutRef.current, scroller.scrollTop, height);
    if (page !== currentPageRef.current) {
      currentPageRef.current = page;
      setCurrentPage(page);
    }
  }, []);

  // 滚动跟踪：rAF 节流；卸载时取消未执行帧。
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        syncScrollState(scroller);
      });
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [syncScrollState]);

  const changeZoom = useCallback((nextZoom: number, nextMode: PdfZoomMode, pointX?: number, pointY?: number) => {
    const clamped = clampPdfZoom(nextZoom);
    if (Math.abs(clamped - zoomRef.current) < 0.001 && nextMode === zoomModeRef.current) return;
    const scroller = scrollerRef.current;
    if (scroller) {
      const rect = scroller.getBoundingClientRect();
      const anchor = pdfCaptureAnchor(
        layoutRef.current,
        contentWidthRef.current,
        scroller.scrollTop,
        scroller.scrollLeft,
        pointX ?? rect.width / 2,
        pointY ?? rect.height / 2,
      );
      if (anchor) {
        pendingScrollRef.current = anchor;
        if (anchor.pageNumber !== currentPageRef.current) {
          currentPageRef.current = anchor.pageNumber;
          setCurrentPage(anchor.pageNumber);
        }
      }
    }
    setZoomMode(nextMode);
    setZoom(clamped);
    setScrollRequest((value) => value + 1);
  }, []);

  // Ctrl/⌘+wheel：只在 PDF 滚动区拦截，使用非 passive 原生监听才能 preventDefault。
  // 触控板 pinch 也会带 ctrlKey，本卡不做双指缩放，统一按缩放处理。
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = scroller.getBoundingClientRect();
      const factor = Math.exp(-event.deltaY * PDF_ZOOM_WHEEL_SENSITIVITY);
      changeZoom(
        zoomRef.current * factor,
        'manual',
        event.clientX - rect.left,
        event.clientY - rect.top,
      );
    };
    scroller.addEventListener('wheel', onWheel, { passive: false });
    return () => scroller.removeEventListener('wheel', onWheel);
  }, [changeZoom]);

  const jumpToPage = useCallback((target: number, focusScroller = false) => {
    if (numPages < 1) return;
    const page = Math.min(numPages, Math.max(1, Math.round(target)));
    currentPageRef.current = page;
    setCurrentPage(page);
    setPageDraft(String(page));
    pendingScrollRef.current = {
      pageNumber: page,
      ratioX: 0,
      ratioY: 0,
      viewportX: 0,
      viewportY: PAGE_JUMP_MARGIN,
    };
    setScrollRequest((value) => value + 1);
    if (focusScroller) scrollerRef.current?.focus({ preventScroll: true });
  }, [numPages]);

  const jumpToThumbnailPage = useCallback((page: number) => {
    // 与页码输入/Home-End 共用 jumpToPage；焦点回到正文滚动区。
    jumpToPage(page, true);
  }, [jumpToPage]);

  const closeThumbnails = useCallback(() => {
    setThumbnailsOpen(false);
    thumbnailsButtonRef.current?.focus();
  }, []);

  const toggleThumbnails = useCallback(() => {
    setThumbnailsOpen((value) => !value);
  }, []);

  /**
   * T-139d：range 模式没有整包 object URL。仅当用户打印/新窗口时按需取整包，
   * 生成只在会话内存在的 blob URL，并在卸载时释放；不暴露 storageKey。
   */
  const ensureOriginalUrl = useCallback(async (): Promise<string | undefined> => {
    if (objectUrl) return objectUrl;
    if (!rangePreview) return undefined;
    if (originalBlobUrlRef.current) return originalBlobUrlRef.current;
    originalLoadRef.current?.abort();
    const controller = new AbortController();
    originalLoadRef.current = controller;
    try {
      const result = await rangePreview.loadRange(0, Math.max(0, rangePreview.totalSize - 1), controller.signal);
      if (controller.signal.aborted) return undefined;
      const { bytes } = result;
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const url = URL.createObjectURL(new Blob([buffer], { type: 'application/pdf' }));
      originalBlobUrlRef.current = url;
      return url;
    } finally {
      if (originalLoadRef.current === controller) originalLoadRef.current = undefined;
    }
  }, [objectUrl, rangePreview]);

  /**
   * 新窗口/打印统一通道：先打开 about:blank 取得可检测的 Window 引用，
   * 同步断开 opener 后再导航到原件 blob URL。
   *
   * 不能使用 `noopener` feature：Chromium 按规范会直接返回 null，
   * 导致“实际已打开”被误判为拦截，且拿不到引用无法 print()。
   */
  const openOriginalWindow = useCallback((): Window | null => {
    if (!objectUrl && !rangePreview) return null;
    setPopupNotice(undefined);
    const opened = window.open('about:blank', '_blank');
    if (!opened) {
      setPopupNotice(PDF_POPUP_BLOCKED_MESSAGE);
      return null;
    }
    try {
      opened.opener = null;
    } catch {
      // 跨源/受限窗口由浏览器自行隔离；这里只保证同源窗口同步断开。
    }
    if (objectUrl) {
      try {
        opened.location.href = objectUrl;
      } catch {
        setPopupNotice(PDF_POPUP_BLOCKED_MESSAGE);
        return null;
      }
      return opened;
    }
    // range 模式：先保住弹窗引用，再异步取整包导航。
    void ensureOriginalUrl().then((url) => {
      if (!url) {
        setPopupNotice(PDF_POPUP_BLOCKED_MESSAGE);
        try { opened.close(); } catch { /* 已关闭 */ }
        return;
      }
      try {
        opened.location.href = url;
      } catch {
        setPopupNotice(PDF_POPUP_BLOCKED_MESSAGE);
      }
    }).catch(() => {
      setPopupNotice(PDF_POPUP_BLOCKED_MESSAGE);
      try { opened.close(); } catch { /* 已关闭 */ }
    });
    return opened;
  }, [ensureOriginalUrl, objectUrl, rangePreview]);

  /** 新窗口打开同一 blob 原件；不暴露 opener/storageKey。 */
  const openOriginalInNewWindow = useCallback(() => {
    openOriginalWindow();
  }, [openOriginalWindow]);

  /**
   * 打印走原件窗口，绝不打印正文已挂载的少量页面。
   *
   * 直接打开 objectUrl（不使用 about:blank 中转）：about:blank 的
   * `readyState` 在 `window.open()` 返回时通常已是 `complete`，用它触发
   * print() 会打印空白页。这里只注册目标窗口的 `load` 后打印，且用
   * `printed` 防重入；拿不到窗口引用按弹窗拦截处理。
   *
   * T-20261213-169：range 模式必须**在导航前**注册监听。blob 原件可能在
   * `location.href = url` 后立刻完成 load，旧实现导航后才挂监听会漏掉事件
   * （W5 `printCalls=0`）。另加短轮询兜底，但必须已离开 about:blank 且
   * `readyState === 'complete'` 才打印，避免把空白中转页打出；两条通道共用
   * `printed`，保证恰好一次。
   */
  const printOriginal = useCallback(() => {
    if (!objectUrl && !rangePreview) return;
    setPopupNotice(undefined);

    interface PrintAttachment {
      markNavigated: () => void;
      cancel: () => void;
    }

    const attachPrint = (opened: Window, pollReady: boolean): PrintAttachment => {
      let printed = false;
      let navigated = false;
      let timer: ReturnType<typeof setTimeout> | undefined;

      const triggerPrint = () => {
        if (printed) return;
        printed = true;
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }
        try {
          opened.focus?.();
          opened.print?.();
        } catch {
          setPopupNotice(PDF_POPUP_BLOCKED_MESSAGE);
        }
      };

      if (typeof opened.addEventListener === 'function') {
        opened.addEventListener('load', triggerPrint, { once: true });
      } else {
        opened.onload = triggerPrint;
      }

      if (pollReady) {
        let attempts = 0;
        const poll = () => {
          if (printed) return;
          if (navigated) {
            let complete = false;
            try {
              complete = opened.document?.readyState === 'complete'
                && opened.location?.href !== 'about:blank';
            } catch {
              complete = false;
            }
            if (complete) {
              triggerPrint();
              return;
            }
          }
          attempts += 1;
          // 约 3s：原件已整包加载到内存，blob 导航通常很快；超时后不再轮询。
          if (attempts >= 60) return;
          timer = setTimeout(poll, 50);
        };
        timer = setTimeout(poll, 50);
      }

      return {
        markNavigated: () => { navigated = true; },
        cancel: () => {
          if (timer !== undefined) {
            clearTimeout(timer);
            timer = undefined;
          }
          printed = true;
        },
      };
    };

    if (!objectUrl) {
      // range 模式：先同步打开窗口避免拦截；监听先于整包就绪/导航挂载。
      const opened = window.open('about:blank', '_blank');
      if (!opened) {
        setPopupNotice(PDF_POPUP_BLOCKED_MESSAGE);
        return;
      }
      try {
        opened.opener = null;
      } catch {
        // 跨源/受限窗口由浏览器自行隔离。
      }
      const attachment = attachPrint(opened, true);
      void ensureOriginalUrl().then((url) => {
        if (!url) {
          attachment.cancel();
          setPopupNotice(PDF_POPUP_BLOCKED_MESSAGE);
          try { opened.close(); } catch { /* 已关闭 */ }
          return;
        }
        try {
          opened.location.href = url;
          attachment.markNavigated();
        } catch {
          attachment.cancel();
          setPopupNotice(PDF_POPUP_BLOCKED_MESSAGE);
          return;
        }
      }).catch(() => {
        attachment.cancel();
        setPopupNotice(PDF_POPUP_BLOCKED_MESSAGE);
        try { opened.close(); } catch { /* 已关闭 */ }
      });
      return;
    }

    const opened = window.open(objectUrl, '_blank');
    if (!opened) {
      setPopupNotice(PDF_POPUP_BLOCKED_MESSAGE);
      return;
    }
    try {
      opened.opener = null;
    } catch {
      // 跨源/受限窗口由浏览器自行隔离；这里只保证同源窗口同步断开。
    }
    attachPrint(opened, false);
  }, [ensureOriginalUrl, objectUrl, rangePreview]);

  /** 缩略图与正文页槽使用同一套页宽高比，尺寸未知时回到 A4 占位。 */
  const thumbnailRatios = useMemo(
    () => layout.map((entry) => entry.width > 0 ? entry.height / entry.width : undefined),
    [layout],
  );

  useEffect(() => {
    if (window.document.activeElement !== pageInputRef.current) setPageDraft(String(currentPage));
  }, [currentPage]);

  const commitPageDraft = useCallback((focusScroller: boolean) => {
    const parsed = Number.parseInt(pageDraft, 10);
    if (!Number.isFinite(parsed)) {
      setPageDraft(String(currentPageRef.current));
      return;
    }
    jumpToPage(parsed, focusScroller);
  }, [jumpToPage, pageDraft]);

  const onScrollerKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'PageDown') {
      event.preventDefault();
      const el = event.currentTarget;
      el.scrollTop += Math.max(1, el.clientHeight * 0.8);
      syncScrollState(el);
      return;
    }
    if (event.key === 'PageUp') {
      event.preventDefault();
      const el = event.currentTarget;
      el.scrollTop = Math.max(0, el.scrollTop - Math.max(1, el.clientHeight * 0.8));
      syncScrollState(el);
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      jumpToPage(1, true);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      jumpToPage(numPages, true);
    }
  }, [jumpToPage, numPages, syncScrollState]);

  const handlePageSettled = useCallback((pageNumber: number, settledStatus: 'ready' | 'error') => {
    // 用户可能在首屏渲染完成前就跳走；任意页先完成都足以撤掉全局 loading。
    if (pageNumber === 1 || settledStatus) setFirstPageSettled(true);
  }, []);

  /**
   * 可视区 ±1 页 + 当前页 ±1 页；视口未测量时退化为当前页窗口。
   *
   * T-20261213-169：range 模式不加可视区外缓冲页。整包 (`url`) 已在本机，
   * 预渲染下一页只影响绘制；range 模式的缓冲页会为了离屏页提前拉取大对象
   * （例如末页图像），让“按需 Range”失效。range 只挂载真正进入视口的页与
   * 当前页 ±1，离屏页在用户滚动/跳页后才请求并渲染。
   */
  const isRangeSource = documentSource?.kind === 'range';
  const mountedPages = useMemo(() => {
    const mounted = new Set<number>();
    if (numPages < 1) return mounted;
    if (viewportHeight > 0) {
      const range = pdfVisibleRange(layout, scrollTop, viewportHeight);
      const buffer = isRangeSource ? 0 : 1;
      for (let page = Math.max(1, range.first - buffer); page <= Math.min(numPages, range.last + buffer); page += 1) {
        mounted.add(page);
      }
    }
    for (let page = Math.max(1, currentPage - 1); page <= Math.min(numPages, currentPage + 1); page += 1) {
      mounted.add(page);
    }
    return mounted;
  }, [currentPage, isRangeSource, layout, numPages, scrollTop, viewportHeight]);

  const retryTextLayer = () => {
    forceCssReloadRef.current = true;
    setTextLayerStatus('loading');
    setCssAttempt((value) => value + 1);
  };

  const readerStatus: 'loading' | 'ready' | 'error' = documentStatus === 'error'
    ? 'error'
    : documentStatus === 'loading' || !document || !firstPageSettled ? 'loading' : 'ready';
  const zoomPercent = Math.round(zoom * 100);

  if (!documentSource) return null;
  const externalControls = externalToolbar ? <>
    <ViewerPageGroup
      pageInput={pageDraft}
      total={numPages || '-'}
      inputRef={pageInputRef}
      inputType="number"
      min={1}
      max={numPages || 1}
      prevDisabled={!document || currentPage <= 1}
      nextDisabled={!document || currentPage >= numPages}
      disabled={!document}
      onPageInputChange={setPageDraft}
      onCommit={(trigger) => commitPageDraft(trigger === 'enter')}
      onPrev={() => jumpToPage(currentPage - 1)}
      onNext={() => jumpToPage(currentPage + 1)}
    />
    <ViewerZoomGroup
      zoomPercent={zoomPercent}
      canZoomOut={zoom > PDF_ZOOM_MIN + 0.001}
      canZoomIn={zoom < PDF_ZOOM_MAX - 0.001}
      disabled={!document}
      fit={!narrow ? {
        label: '适宽',
        pressed: zoomMode === 'fit',
        before: true,
        onToggle: () => changeZoom(1, 'fit'),
      } : undefined}
      onZoomOut={() => changeZoom(zoom - PDF_ZOOM_STEP, 'manual')}
      onZoomIn={() => changeZoom(zoom + PDF_ZOOM_STEP, 'manual')}
    />
    <ToolbarIconButton
      ref={thumbnailsButtonRef}
      label="缩略图"
      pressed={thumbnailsOpen}
      disabled={!document}
      onClick={toggleThumbnails}
    ><PanelLeft size={16} aria-hidden="true" /></ToolbarIconButton>
    <span className={styles.moreWrap}>
      <DropdownMenu
        open={moreOpen}
        onOpenChange={setMoreOpen}
        label="更多操作"
        portal={false}
        trigger={(triggerProps) => <ToolbarIconButton
          ref={triggerProps.ref}
          label="更多操作"
          title="更多操作"
          aria-haspopup="menu"
          aria-expanded={triggerProps['aria-expanded']}
          aria-controls={triggerProps['aria-controls']}
          disabled={!document}
          onClick={triggerProps.onClick}
          onKeyDown={triggerProps.onKeyDown}
        ><MoreHorizontal size={16} aria-hidden="true" /></ToolbarIconButton>}
      >
        {narrow && <DropdownMenuItem
          className={styles.moreItem}
          disabled={!document}
          onSelect={() => changeZoom(1, 'fit')}
        >适应宽度</DropdownMenuItem>}
        <DropdownMenuItem
          className={styles.moreItem}
          disabled={!document}
          onSelect={printOriginal}
        >打印</DropdownMenuItem>
        <DropdownMenuItem
          className={styles.moreItem}
          disabled={!document}
          onSelect={openOriginalInNewWindow}
        >新窗口打开原件</DropdownMenuItem>
      </DropdownMenu>
    </span>
  </> : null;
  return <div className={styles.reader} data-external-toolbar={externalToolbar ? 'true' : undefined}>
    {externalToolbar && toolbarSlot ? createPortal(externalControls, toolbarSlot) : null}
    {!externalToolbar && <div className={styles.toolbar}>
      <div className={styles.toolbarGroup}>
        <button
          type="button"
          title="上一页"
          aria-label="上一页"
          disabled={!document || currentPage <= 1}
          onClick={() => jumpToPage(currentPage - 1)}
        ><ChevronLeft size={17} /></button>
        <label className={styles.pageInput}>
          <input
            ref={pageInputRef}
            aria-label="页码"
            type="number"
            inputMode="numeric"
            min={1}
            max={numPages || 1}
            value={pageDraft}
            onChange={(event) => setPageDraft(event.target.value)}
            onBlur={() => commitPageDraft(false)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                commitPageDraft(true);
              }
            }}
          />
          {' / '}
          {numPages || '-'}
        </label>
        <button
          type="button"
          title="下一页"
          aria-label="下一页"
          disabled={!document || currentPage >= numPages}
          onClick={() => jumpToPage(currentPage + 1)}
        ><ChevronRight size={17} /></button>
      </div>
      <span className={styles.separator} />
      <div className={styles.toolbarGroup}>
        <button
          type="button"
          title="适宽"
          aria-label="适宽"
          aria-pressed={zoomMode === 'fit'}
          className={styles.fitButton}
          disabled={!document}
          onClick={() => changeZoom(1, 'fit')}
        >适宽</button>
        <button
          type="button"
          title="缩小"
          aria-label="缩小"
          disabled={!document || zoom <= PDF_ZOOM_MIN + 0.001}
          onClick={() => changeZoom(zoom - PDF_ZOOM_STEP, 'manual')}
        ><ZoomOut size={17} /></button>
        <span className={styles.zoom} aria-live="polite">{zoomPercent}%</span>
        <button
          type="button"
          title="放大"
          aria-label="放大"
          disabled={!document || zoom >= PDF_ZOOM_MAX - 0.001}
          onClick={() => changeZoom(zoom + PDF_ZOOM_STEP, 'manual')}
        ><ZoomIn size={17} /></button>
      </div>
      <span className={styles.separator} />
      <div className={styles.toolbarGroup}>
        <button
          ref={thumbnailsButtonRef}
          type="button"
          title="缩略图"
          aria-label="缩略图"
          aria-pressed={thumbnailsOpen}
          disabled={!document}
          onClick={toggleThumbnails}
        ><PanelLeft size={17} /></button>
        <button
          type="button"
          title="打印"
          aria-label="打印"
          disabled={!document}
          onClick={printOriginal}
        ><Printer size={17} /></button>
        <button
          type="button"
          title="新窗口打开"
          aria-label="新窗口打开"
          disabled={!document}
          onClick={openOriginalInNewWindow}
        ><ExternalLink size={17} /></button>
      </div>
    </div>}
    {readerStatus === 'error' && <div className={styles.state} role="alert"><p>{errorMessage ?? PDF_GENERIC_ERROR}</p><div>
      <button type="button" onClick={() => { setFirstPageSettled(false); retryDocument(); }}><RotateCw size={15} />重试</button>
      {onDownload && <button type="button" onClick={onDownload}><Download size={15} />下载原件</button>}
    </div></div>}
    {readerStatus === 'loading' && <p className={styles.loading} role="status">正在渲染 PDF 页面</p>}
    {textLayerStatus === 'error' && readerStatus !== 'error' && <div className={styles.textLayerAlert} role="alert">
      <span>PDF 文字层样式加载失败，页面图像仍可查看</span>
      <button type="button" onClick={retryTextLayer}><RotateCw size={15} />重新加载文字层</button>
    </div>}
    {popupNotice && <div className={styles.popupNotice} role="alert">
      <span>{popupNotice}</span>
      {onDownload && <button type="button" onClick={onDownload}><Download size={15} />下载原件</button>}
    </div>}
    <div className={styles.body}>
      {document && thumbnailsOpen && readerStatus !== 'error' && <PdfThumbnailRail
        document={document}
        numPages={numPages}
        currentPage={currentPage}
        pageRatios={thumbnailRatios}
        onJumpPage={jumpToThumbnailPage}
        onClose={closeThumbnails}
      />}
      <div
        ref={scrollerRef}
        className={styles.pageScroller}
        role="region"
        aria-label="PDF 页面滚动区"
        tabIndex={0}
        hidden={readerStatus === 'error'}
        onKeyDown={onScrollerKeyDown}
      >
        <div className={styles.pages}>
          {document && layout.map((entry) => <PdfPageSlot
            key={entry.pageNumber}
            document={document}
            pageNumber={entry.pageNumber}
            top={entry.top}
            width={entry.width}
            height={entry.height}
            mounted={mountedPages.has(entry.pageNumber)}
            textLayerStatus={textLayerStatus}
            onDownload={onDownload}
            onSettled={handlePageSettled}
          />)}
        </div>
      </div>
    </div>
  </div>;
}
