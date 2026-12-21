import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  MousePointer2,
  PanelLeft,
  RefreshCw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { createPortal } from 'react-dom';
import { Spinner } from '@/components/ui';
import type { ArtifactRendererProps } from '../MarkdownArtifactRenderer';
import { ToolbarIconButton, ViewerPageGroup, ViewerZoomGroup } from '../../viewer/ViewerToolbar';
import {
  PPTX_MAX_ZOOM_PERCENT,
  PPTX_MIN_ZOOM_PERCENT,
  PPTX_ZOOM_STEP_PERCENT,
  clampPresentationPageNumber,
  clampPresentationZoomPercent,
} from './presentationPreviewControls';
import type {
  PresentationPageElement,
  PresentationPreviewDocument,
  PresentationRenderHandle,
} from './types';
import styles from './PptxArtifactRenderer.module.css';

/**
 * PPTX 在线预览渲染器。
 *
 * 外壳沿用 master `PptxRenderer` 的缩略图轨 / 翻页 / 缩放 / 元素选择四段交互，
 * 但样式全部改成本仓库 CSS Modules + theme token，并接入 `chrome:'viewport'`
 * 的无 padding 容器；不引入 master 的 Tailwind/cn 依赖。
 */

const SOURCE_ERROR_MESSAGE = '预览服务暂时不可用，请稍后重试。';
const PARSE_ERROR_MESSAGE = '演示文稿无法预览，可下载原件查看。';

class PptxSourceError extends Error {
  constructor() {
    super('PPTX source is not readable');
    this.name = 'PptxSourceError';
  }
}

function isSameElement(
  left: PresentationPageElement | null | undefined,
  right: PresentationPageElement | null | undefined,
) {
  if (!left || !right) return false;
  return (
    left.nodeId === right.nodeId
    && left.nodeType === right.nodeType
    && left.rowIndex === right.rowIndex
    && left.cellIndex === right.cellIndex
  );
}

function elementKey(element: PresentationPageElement) {
  return [element.nodeId, element.nodeType, element.rowIndex ?? '', element.cellIndex ?? ''].join(':');
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 落回 execCommand 兜底，避免非安全上下文直接失败。
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    const copied = document.execCommand?.('copy') ?? false;
    area.remove();
    return copied;
  } catch {
    return false;
  }
}

interface RenderedPageProps {
  document: PresentationPreviewDocument;
  pageIndex: number;
  scale: number;
  generation: number;
  interactive?: boolean;
  selectionMode?: boolean;
  elements?: readonly PresentationPageElement[];
  selectedElement?: PresentationPageElement | null;
  onSelectElement?: (element: PresentationPageElement) => void;
  onElementButtonRef?: (key: string, node: HTMLButtonElement | null) => void;
  onNavigate?: (pageIndex: number) => void;
  onRenderError?: (generation: number, error: Error) => void;
  frameRef?: RefObject<HTMLDivElement | null>;
}

/** 页面渲染必须挂到独立 leaf；overlay 与 mount 不能共用节点。 */
function RenderedPage({
  document,
  pageIndex,
  scale,
  generation,
  interactive = false,
  selectionMode = false,
  elements = [],
  selectedElement = null,
  onSelectElement,
  onElementButtonRef,
  onNavigate,
  onRenderError,
  frameRef,
}: RenderedPageProps) {
  const internalFrameRef = useRef<HTMLDivElement | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const frame = frameRef ?? internalFrameRef;

  useEffect(() => {
    const frameEl = frame.current;
    if (!frameEl) return;
    // 幻灯片内部 overflow:hidden 容器仍可能被原生行为滚动；捕获监听把偏移复位。
    const resetScroll = (event: Event) => {
      const target = event.target;
      if (target instanceof HTMLElement && (target.scrollTop !== 0 || target.scrollLeft !== 0)) {
        target.scrollTop = 0;
        target.scrollLeft = 0;
      }
    };
    frameEl.addEventListener('scroll', resetScroll, true);
    return () => frameEl.removeEventListener('scroll', resetScroll, true);
  }, [frame]);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    let handle: PresentationRenderHandle | null = null;
    let cancelled = false;
    const reportRenderError = (error: unknown) => {
      if (cancelled) return;
      onRenderError?.(generation, error instanceof Error ? error : new Error(String(error)));
    };
    // pptx-renderer 会把 OOXML 外链直接写成 <a href>；预览内不允许默认导航，
    // 页内跳转仍由 onNavigate 处理。委托监听可覆盖异步追加的链接节点。
    const blockDocumentLinks = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('a[href]')) event.preventDefault();
    };
    mount.addEventListener('click', blockDocumentLinks);
    try {
      handle = document.renderPage(pageIndex, mount, {
        onNavigate: (target) => {
          if (target.pageIndex !== undefined) onNavigate?.(target.pageIndex);
        },
      });
      void handle.ready.catch(reportRenderError);
    } catch (error) {
      reportRenderError(error);
    }

    return () => {
      cancelled = true;
      mount.removeEventListener('click', blockDocumentLinks);
      handle?.dispose();
      mount.replaceChildren();
    };
  }, [document, generation, onNavigate, onRenderError, pageIndex]);

  return <div
    ref={frame}
    className={styles.slideFrame}
    data-testid="pptx-slide"
    data-page-index={pageIndex}
    style={{ width: document.pageSize.width * scale, height: document.pageSize.height * scale }}
  >
    <div
      className={styles.slideSurface}
      data-pptx-render-surface=""
      style={{
        width: document.pageSize.width,
        height: document.pageSize.height,
        transform: `scale(${scale})`,
      }}
    >
      <div
        ref={mountRef}
        className={`${styles.slideMount} ${interactive && !selectionMode ? styles.slideMountInteractive : ''}`}
      />
      {selectionMode ? <div className={styles.selectionOverlay} data-pptx-element-selection-overlay="true">
        {elements.map((element) => {
          const selected = isSameElement(selectedElement, element);
          return <button
            key={elementKey(element)}
            ref={(node) => onElementButtonRef?.(elementKey(element), node)}
            type="button"
            aria-pressed={selected}
            aria-label={element.text || element.nodeName || element.nodeType}
            className={styles.selectionTarget}
            style={{
              left: element.bounds.x,
              top: element.bounds.y,
              width: element.bounds.width,
              height: element.bounds.height,
              zIndex: element.zIndex * 2 + (element.nodeType === 'table-cell' ? 1 : 0),
            }}
            onClick={() => onSelectElement?.(element)}
          />;
        })}
      </div> : null}
    </div>
  </div>;
}

interface ThumbnailProps {
  document: PresentationPreviewDocument;
  pageIndex: number;
  generation: number;
  selected: boolean;
  scrollRoot: HTMLElement | null;
  onSelect: () => void;
}

function PptxThumbnail({ document, pageIndex, generation, selected, scrollRoot, onSelect }: ThumbnailProps) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const button = buttonRef.current;
    if (!button || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(entry?.isIntersecting ?? false),
      { root: scrollRoot, rootMargin: '200px 0px' },
    );
    observer.observe(button);
    return () => observer.disconnect();
  }, [scrollRoot]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    // 直接量渲染框内容宽度：按钮只是覆盖在上层的可选区，不再承载 padding。
    const updateWidth = () => setWidth(Math.max(0, frame.clientWidth));
    updateWidth();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateWidth);
      return () => window.removeEventListener('resize', updateWidth);
    }
    const observer = new ResizeObserver(updateWidth);
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (selected) buttonRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);

  const scale = width > 0 ? width / document.pageSize.width : 0;
  // 渲染幻灯片文字是装饰性预览，不能作为按钮的可见文本（否则 axe
  // label-content-name-mismatch 判定 aria-label 未包含可见文字）。把预览与页码放在
  // 按钮外层的 aria-hidden 容器里，按钮本身只作为覆盖整块的透明可点击层并保留 aria-label。
  return <div
    className={styles.thumbnailItem}
    data-current={selected ? 'true' : undefined}
  >
    <div
      ref={frameRef}
      className={styles.thumbnailFrame}
      aria-hidden="true"
      style={{ aspectRatio: `${document.pageSize.width} / ${document.pageSize.height}` }}
    >
      {visible && scale > 0
        ? <RenderedPage document={document} generation={generation} pageIndex={pageIndex} scale={scale} />
        : null}
    </div>
    <span className={styles.thumbnailNumber} aria-hidden="true">{pageIndex + 1}</span>
    <button
      ref={buttonRef}
      type="button"
      aria-current={selected ? 'page' : undefined}
      aria-label={`第 ${pageIndex + 1} 页缩略图`}
      className={styles.thumbnail}
      onClick={onSelect}
    />
  </div>;
}

function useElementSize(node: HTMLElement | null) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!node) return;
    const update = () => setSize({ width: node.clientWidth, height: node.clientHeight });
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return size;
}

type ViewerStatus = 'loading' | 'ready' | 'error';
type ErrorKind = 'source' | 'parse';

export function PptxArtifactRenderer({ preview, onDownload, toolbarSlot }: ArtifactRendererProps) {
  const externalToolbar = toolbarSlot !== undefined;
  const objectUrl = preview.kind === 'binary' ? preview.objectUrl : undefined;
  const [presentation, setPresentation] = useState<{
    generation: number;
    document: PresentationPreviewDocument;
  } | null>(null);
  const [status, setStatus] = useState<ViewerStatus>('loading');
  const [errorKind, setErrorKind] = useState<ErrorKind>('parse');
  const [attempt, setAttempt] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [zoomPercent, setZoomPercent] = useState(100);
  const [selectionMode, setSelectionMode] = useState(false);
  const [thumbnailsOpen, setThumbnailsOpen] = useState(true);
  const [selectedElement, setSelectedElement] = useState<PresentationPageElement | null>(null);
  const [copied, setCopied] = useState(false);
  const [anchor, setAnchor] = useState<{ left: number; top: number } | null>(null);
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const [thumbnailRoot, setThumbnailRoot] = useState<HTMLElement | null>(null);
  const generationRef = useRef(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const mainFrameRef = useRef<HTMLDivElement | null>(null);
  const copiedTimerRef = useRef<number | undefined>(undefined);
  const elementButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const pendingElementFocusRef = useRef<string | null>(null);
  const viewportSize = useElementSize(viewport);
  const document = presentation?.document ?? null;
  const documentGeneration = presentation?.generation ?? 0;

  useEffect(() => {
    if (!objectUrl) {
      setPresentation(null);
      setStatus('error');
      setErrorKind('source');
      return;
    }

    const generation = generationRef.current + 1;
    generationRef.current = generation;
    let cancelled = false;
    let openedDocument: PresentationPreviewDocument | null = null;

    setPresentation(null);
    setStatus('loading');
    setPageNumber(1);
    setPageInput('1');
    setZoomPercent(100);
    setSelectionMode(false);
    setThumbnailsOpen(true);
    setSelectedElement(null);
    setCopied(false);
    setAnchor(null);

    void (async () => {
      try {
        const response = await fetch(objectUrl);
        if (!response.ok) throw new PptxSourceError();
        let data: ArrayBuffer;
        try {
          data = await response.arrayBuffer();
        } catch {
          throw new PptxSourceError();
        }
        const { pptxRendererPreviewEngine } = await import('./pptxRendererPreviewEngine');
        const nextDocument = await pptxRendererPreviewEngine.open(data);
        openedDocument = nextDocument;
        if (cancelled || generation !== generationRef.current) {
          nextDocument.dispose();
          return;
        }
        setPresentation({ generation, document: nextDocument });
        setStatus('ready');
      } catch (error) {
        if (cancelled || generation !== generationRef.current) return;
        setErrorKind(error instanceof PptxSourceError ? 'source' : 'parse');
        setStatus('error');
      }
    })();

    return () => {
      // open()/fetch 的 Promise 不会自动取消；generation 保证旧会话的迟到结果只释放资源。
      cancelled = true;
      if (generation === generationRef.current) generationRef.current += 1;
      openedDocument?.dispose();
    };
  }, [objectUrl, attempt]);

  useEffect(() => () => {
    if (copiedTimerRef.current !== undefined) window.clearTimeout(copiedTimerRef.current);
  }, []);

  useEffect(() => {
    setPageInput(String(pageNumber));
  }, [pageNumber]);

  useEffect(() => {
    setSelectedElement(null);
    setCopied(false);
    setAnchor(null);
  }, [documentGeneration, pageNumber]);

  const pageCount = document?.pageCount ?? 0;

  const goToPage = useCallback((target: number) => {
    if (!document || document.pageCount === 0) return;
    const nextPage = clampPresentationPageNumber(target, document.pageCount);
    setPageNumber(nextPage);
    setPageInput(String(nextPage));
  }, [document]);

  const commitPageInput = useCallback(() => {
    const parsed = Number.parseInt(pageInput.trim(), 10);
    if (Number.isNaN(parsed)) {
      setPageInput(String(pageNumber));
      return;
    }
    goToPage(parsed);
  }, [goToPage, pageInput, pageNumber]);

  const zoomBy = useCallback((delta: number) => {
    setZoomPercent((current) => clampPresentationZoomPercent(current + delta));
  }, []);

  const exitSelection = useCallback(() => {
    setSelectionMode(false);
    setSelectedElement(null);
    setCopied(false);
    setAnchor(null);
  }, []);

  const handleKeyDown = useCallback((event: KeyboardEvent) => {
    // T-20261217-314 R4：选择模式下 Esc 分层由渲染器消费——
    // 1st 清 selectedElement 保留选择模式并回焦元素代理；2nd 退出选择模式并回焦 pptx-viewer。
    // 先于输入框 guard 处理，避免焦点在页码输入时 Esc 被吞；事件在宿主层被标记阻止关闭 Dialog。
    if (event.key === 'Escape' && selectionMode) {
      event.preventDefault();
      event.stopPropagation();
      if (selectedElement) {
        // 只关闭浮层、保留选择模式；卸载后把焦点交回该元素的可聚焦代理按钮。
        pendingElementFocusRef.current = elementKey(selectedElement);
        setSelectedElement(null);
        setCopied(false);
        setAnchor(null);
        return;
      }
      exitSelection();
      rootRef.current?.focus();
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
      return;
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      goToPage(pageNumber - 1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      goToPage(pageNumber + 1);
    } else if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      zoomBy(PPTX_ZOOM_STEP_PERCENT);
    } else if (event.key === '-' || event.key === '_') {
      event.preventDefault();
      zoomBy(-PPTX_ZOOM_STEP_PERCENT);
    }
  }, [exitSelection, goToPage, pageNumber, selectedElement, selectionMode, zoomBy]);

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleKeyDown]);

  const mainScale = useMemo(() => {
    if (!document) return 1;
    const zoom = zoomPercent / 100;
    if (viewportSize.width <= 0 || viewportSize.height <= 0) return zoom;
    const fitScale = Math.min(
      Math.max(1, viewportSize.width - 32) / document.pageSize.width,
      Math.max(1, viewportSize.height - 32) / document.pageSize.height,
    );
    return Math.max(0.01, fitScale) * zoom;
  }, [document, viewportSize.height, viewportSize.width, zoomPercent]);

  const handleRenderError = useCallback((generation: number, error: Error) => {
    if (generation !== generationRef.current) return;
    console.error('[PptxArtifactRenderer] PPTX 页面渲染失败', error);
    setErrorKind('parse');
    setStatus('error');
  }, []);

  const handlePageNavigate = useCallback((targetPageIndex: number) => {
    goToPage(targetPageIndex + 1);
  }, [goToPage]);

  const pageElements = useMemo(() => {
    if (!document || !selectionMode) return [];
    try {
      return document.getPageElements(pageNumber - 1);
    } catch {
      return [];
    }
  }, [document, pageNumber, selectionMode]);

  const handleSelectElement = useCallback((element: PresentationPageElement) => {
    setCopied(false);
    setSelectedElement(element);
  }, []);

  const registerElementButton = useCallback((key: string, node: HTMLButtonElement | null) => {
    if (node) elementButtonRefs.current.set(key, node);
    else elementButtonRefs.current.delete(key);
  }, []);

  // 浮层关闭后（selectedElement 置空）把焦点还给该元素仍挂载的 overlay 按钮。
  useLayoutEffect(() => {
    if (selectedElement) return;
    const key = pendingElementFocusRef.current;
    if (!key) return;
    pendingElementFocusRef.current = null;
    elementButtonRefs.current.get(key)?.focus();
  }, [selectedElement]);

  useLayoutEffect(() => {
    if (!selectionMode || !selectedElement) {
      setAnchor(null);
      return;
    }
    const compute = () => {
      const frameEl = mainFrameRef.current;
      if (!viewport || !frameEl) {
        setAnchor(null);
        return;
      }
      const viewportRect = viewport.getBoundingClientRect();
      const frameRect = frameEl.getBoundingClientRect();
      setAnchor({
        left: frameRect.left - viewportRect.left + (selectedElement.bounds.x + selectedElement.bounds.width / 2) * mainScale,
        top: frameRect.top - viewportRect.top + selectedElement.bounds.y * mainScale,
      });
    };
    compute();
    viewport?.addEventListener('scroll', compute, { passive: true });
    window.addEventListener('resize', compute);
    return () => {
      viewport?.removeEventListener('scroll', compute);
      window.removeEventListener('resize', compute);
    };
  }, [mainScale, selectedElement, selectionMode, viewport]);

  const handleCopyText = useCallback(async () => {
    const text = selectedElement?.text?.trim();
    if (!text) return;
    const ok = await copyText(text);
    setCopied(ok);
    if (copiedTimerRef.current !== undefined) window.clearTimeout(copiedTimerRef.current);
    if (ok) {
      copiedTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
    }
  }, [selectedElement]);

  if (preview.kind !== 'binary') return null;

  if (status === 'loading') {
    return <div className={styles.state} role="status" data-testid="pptx-loading">
      <Spinner size={22} />
      <p>正在解析演示文稿…</p>
    </div>;
  }

  if (status === 'error') {
    return <div className={styles.state} role="alert" data-testid="pptx-error">
      <p>{errorKind === 'source' ? SOURCE_ERROR_MESSAGE : PARSE_ERROR_MESSAGE}</p>
      {errorKind === 'parse' && <p className={styles.stateHint}>文件可能已损坏，或使用了当前渲染引擎尚不支持的 OOXML 特性。</p>}
      <div className={styles.stateActions}>
        <button type="button" className={styles.actionButton} onClick={() => setAttempt((value) => value + 1)}>
          <RefreshCw size={15} aria-hidden="true" />重试
        </button>
        {onDownload && <button type="button" className={styles.actionButton} onClick={onDownload}>
          <Download size={15} aria-hidden="true" />下载原件
        </button>}
      </div>
    </div>;
  }

  if (!document || document.pageCount === 0) {
    return <div className={styles.state} role="alert" data-testid="pptx-empty">
      <p>演示文稿没有可显示的页面</p>
      {onDownload && <div className={styles.stateActions}>
        <button type="button" className={styles.actionButton} onClick={onDownload}>
          <Download size={15} aria-hidden="true" />下载原件
        </button>
      </div>}
    </div>;
  }

  const pageIndex = pageNumber - 1;
  const selectedText = selectedElement?.text?.trim() || '';
  const hasPrev = pageNumber > 1;
  const hasNext = pageNumber < pageCount;
  const toggleSelection = () => {
    if (selectionMode) exitSelection();
    else setSelectionMode(true);
  };
  const externalControls = externalToolbar ? <>
    <ToolbarIconButton
      label={selectionMode ? '退出元素选择' : '选择元素'}
      title={selectionMode ? '退出元素选择' : '选择元素'}
      pressed={selectionMode}
      onClick={toggleSelection}
    ><MousePointer2 size={16} aria-hidden="true" /></ToolbarIconButton>
    <ViewerPageGroup
      pageInput={pageInput}
      total={pageCount}
      totalTestId="pptx-page-indicator"
      inputType="text"
      prevDisabled={!hasPrev}
      nextDisabled={!hasNext}
      onPageInputChange={setPageInput}
      onCommit={() => commitPageInput()}
      onPrev={() => goToPage(pageNumber - 1)}
      onNext={() => goToPage(pageNumber + 1)}
    />
    <ViewerZoomGroup
      zoomPercent={zoomPercent}
      zoomTestId="pptx-zoom"
      canZoomOut={zoomPercent > PPTX_MIN_ZOOM_PERCENT}
      canZoomIn={zoomPercent < PPTX_MAX_ZOOM_PERCENT}
      onZoomOut={() => zoomBy(-PPTX_ZOOM_STEP_PERCENT)}
      onZoomIn={() => zoomBy(PPTX_ZOOM_STEP_PERCENT)}
    />
    <ToolbarIconButton
      label="缩略图"
      pressed={thumbnailsOpen}
      onClick={() => setThumbnailsOpen((value) => !value)}
    ><PanelLeft size={16} aria-hidden="true" /></ToolbarIconButton>
  </> : null;

  return <div
    ref={rootRef}
    className={styles.viewer}
    tabIndex={0}
    aria-label="演示文稿预览"
    data-testid="pptx-viewer"
    data-pptx-selection-mode={selectionMode ? 'true' : undefined}
  >
    {externalToolbar && toolbarSlot ? createPortal(externalControls, toolbarSlot) : null}
    {thumbnailsOpen && <aside ref={setThumbnailRoot} className={styles.thumbnails} aria-label="幻灯片缩略图">
      {Array.from({ length: document.pageCount }, (_, index) => <PptxThumbnail
        key={index}
        document={document}
        generation={documentGeneration}
        pageIndex={index}
        selected={index === pageIndex}
        scrollRoot={thumbnailRoot}
        onSelect={() => goToPage(index + 1)}
      />)}
    </aside>}

    <div className={styles.main}>
      {!externalToolbar && <div className={styles.toolbar} role="toolbar" aria-label="演示文稿工具栏">
        <button
          type="button"
          aria-pressed={selectionMode}
          aria-label={selectionMode ? '退出元素选择' : '选择元素'}
          title={selectionMode ? '退出元素选择' : '选择元素'}
          className={`${styles.toolButton} ${selectionMode ? styles.toolButtonActive : ''}`}
          onClick={() => (selectionMode ? exitSelection() : setSelectionMode(true))}
        >
          <MousePointer2 size={15} aria-hidden="true" />
          {selectionMode ? '退出选择' : '选择元素'}
        </button>
        <span className={styles.toolbarSeparator} aria-hidden="true" />
        <button type="button" className={styles.iconButton} aria-label="上一页" title="上一页"
          disabled={!hasPrev} onClick={() => goToPage(pageNumber - 1)}>
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <input
          type="text"
          inputMode="numeric"
          aria-label="页码"
          className={styles.pageInput}
          value={pageInput}
          onChange={(event) => setPageInput(event.target.value)}
          onBlur={commitPageInput}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              commitPageInput();
              event.currentTarget.blur();
            }
          }}
        />
        <span className={styles.pageTotal} data-testid="pptx-page-indicator">/ {pageCount}</span>
        <button type="button" className={styles.iconButton} aria-label="下一页" title="下一页"
          disabled={!hasNext} onClick={() => goToPage(pageNumber + 1)}>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
        <span className={styles.toolbarSeparator} aria-hidden="true" />
        <button type="button" className={styles.iconButton} aria-label="缩小" title="缩小"
          disabled={zoomPercent <= PPTX_MIN_ZOOM_PERCENT} onClick={() => zoomBy(-PPTX_ZOOM_STEP_PERCENT)}>
          <ZoomOut size={16} aria-hidden="true" />
        </button>
        <span className={styles.zoomLabel} data-testid="pptx-zoom">{zoomPercent}%</span>
        <button type="button" className={styles.iconButton} aria-label="放大" title="放大"
          disabled={zoomPercent >= PPTX_MAX_ZOOM_PERCENT} onClick={() => zoomBy(PPTX_ZOOM_STEP_PERCENT)}>
          <ZoomIn size={16} aria-hidden="true" />
        </button>
        <span className={styles.toolbarSeparator} aria-hidden="true" />
        <button
          type="button"
          className={styles.iconButton}
          aria-label="缩略图"
          title="缩略图"
          aria-pressed={thumbnailsOpen}
          onClick={() => setThumbnailsOpen((value) => !value)}
        ><PanelLeft size={16} aria-hidden="true" /></button>
      </div>}

      <div ref={setViewport} className={styles.viewport} data-testid="pptx-viewport">
        <div className={styles.canvas}>
          <RenderedPage
            document={document}
            generation={documentGeneration}
            pageIndex={pageIndex}
            scale={mainScale}
            interactive
            selectionMode={selectionMode}
            elements={pageElements}
            selectedElement={selectedElement}
            onSelectElement={handleSelectElement}
            onElementButtonRef={registerElementButton}
            onNavigate={handlePageNavigate}
            onRenderError={handleRenderError}
            frameRef={mainFrameRef}
          />
        </div>

        {selectionMode && selectedElement && anchor ? <div
          className={styles.popover}
          style={{ left: anchor.left, top: anchor.top }}
        >
          <div className={styles.popoverCard}>
            <span className={styles.popoverText}>{selectedText || selectedElement.nodeName || '已选中元素'}</span>
            {selectedText && <button
              type="button"
              className={styles.copyButton}
              onClick={() => { void handleCopyText(); }}
            >
              {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
              {copied ? '已复制' : '复制文本'}
            </button>}
          </div>
        </div> : null}
      </div>
    </div>
  </div>;
}
