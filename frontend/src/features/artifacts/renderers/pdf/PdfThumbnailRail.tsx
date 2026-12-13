/**
 * T-20261212-139b：PDF 缩略图轨。
 *
 * 复用正文同一个 pdf.js document；只渲染缩略图滚动区可见范围 ± 缓冲，
 * 可视区外最多缓存 30 个 canvas。当前页高亮随正文滚动同步；
 * 点击/Enter 走正文的跳页通道（焦点回到正文滚动区），Esc 关闭轨。
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { X } from 'lucide-react';
import { PdfThumbnail } from './PdfThumbnail';
import {
  PDF_THUMBNAIL_BUFFER,
  PDF_THUMBNAIL_CACHE_LIMIT,
  PDF_THUMBNAIL_CONCURRENCY,
  PDF_THUMBNAIL_PADDING,
  buildPdfThumbnailLayout,
  createPdfThumbnailQueue,
  nextPdfThumbnailCache,
  pdfThumbnailVisibleRange,
} from './pdfThumbnails';
import styles from '../PdfArtifactRenderer.module.css';

interface PdfThumbnailRailProps {
  document: PDFDocumentProxy;
  numPages: number;
  currentPage: number;
  /** 每页高宽比（与正文布局一致）；未知时用 A4 占位。 */
  pageRatios: ReadonlyArray<number | undefined>;
  onJumpPage: (pageNumber: number) => void;
  onClose: () => void;
}

export function PdfThumbnailRail({
  document,
  numPages,
  currentPage,
  pageRatios,
  onJumpPage,
  onClose,
}: PdfThumbnailRailProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const lastSyncedPageRef = useRef(0);
  const queueRef = useRef(createPdfThumbnailQueue(PDF_THUMBNAIL_CONCURRENCY));
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [cachedPages, setCachedPages] = useState<number[]>([]);

  const layout = useMemo(
    () => buildPdfThumbnailLayout(numPages, pageRatios),
    [numPages, pageRatios],
  );

  // 首帧同步测量，避免以 viewportHeight=0 误判可见范围。
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    setScrollTop(scroller.scrollTop);
    if (scroller.clientHeight > 0) {
      setViewportHeight((value) => value === scroller.clientHeight ? value : scroller.clientHeight);
    }
  }, []);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const measure = (height: number) => {
      if (height > 0) setViewportHeight((value) => value === height ? value : height);
    };
    measure(scroller.clientHeight);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) measure(entry.contentRect.height);
    });
    observer.observe(scroller);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        setScrollTop(scroller.scrollTop);
      });
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  const range = useMemo(
    () => pdfThumbnailVisibleRange(
      layout,
      scrollTop,
      viewportHeight,
      PDF_THUMBNAIL_BUFFER,
      currentPage,
    ),
    [currentPage, layout, scrollTop, viewportHeight],
  );

  // 可视区 ± 缓冲始终挂载；离开后按距离保留，最多 30 个额外 canvas。
  useEffect(() => {
    setCachedPages((previous) => nextPdfThumbnailCache(
      previous,
      range.first,
      range.last,
      numPages,
      PDF_THUMBNAIL_CACHE_LIMIT,
    ));
  }, [numPages, range.first, range.last]);

  // 正文当前页变化（滚动/页码/缩略图跳页）时，让对应缩略图进入轨内可视区。
  useEffect(() => {
    if (lastSyncedPageRef.current === currentPage) return;
    lastSyncedPageRef.current = currentPage;
    const scroller = scrollerRef.current;
    const entry = layout[currentPage - 1];
    if (!scroller || !entry) return;
    const height = viewportHeight > 0 ? viewportHeight : entry.height;
    const top = scroller.scrollTop;
    const above = entry.top < top + PDF_THUMBNAIL_PADDING;
    const below = entry.top + entry.height > top + height - PDF_THUMBNAIL_PADDING;
    if (!above && !below) return;
    const next = Math.max(0, entry.top - PDF_THUMBNAIL_PADDING);
    scroller.scrollTop = next;
    setScrollTop(next);
  }, [currentPage, layout, viewportHeight]);

  const mountedPages = useMemo(() => new Set(cachedPages), [cachedPages]);

  const onKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  }, [onClose]);

  return <div
    className={styles.thumbnailRail}
    role="navigation"
    aria-label="页面缩略图"
    data-pdf-thumbnail-rail="true"
    onKeyDown={onKeyDown}
  >
    <div className={styles.thumbnailRailHeader}>
      <span>页面缩略图</span>
      <button
        type="button"
        className={styles.thumbnailClose}
        aria-label="关闭页面缩略图"
        onClick={onClose}
      ><X size={15} /></button>
    </div>
    <div
      ref={scrollerRef}
      className={styles.thumbnailScroller}
      data-pdf-thumbnail-scroller="true"
    >
      <div className={styles.thumbnailList}>
        {layout.map((entry) => <PdfThumbnail
          key={entry.pageNumber}
          document={document}
          pageNumber={entry.pageNumber}
          height={entry.height}
          current={entry.pageNumber === currentPage}
          rendered={mountedPages.has(entry.pageNumber)}
          queue={queueRef.current}
          onJump={onJumpPage}
        />)}
      </div>
    </div>
  </div>;
}
