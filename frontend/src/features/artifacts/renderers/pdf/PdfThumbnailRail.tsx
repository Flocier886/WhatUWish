/**
 * T-20261212-139b：PDF 缩略图轨。
 *
 * 复用正文同一个 pdf.js document；只渲染缩略图滚动区可见范围 ± 缓冲，
 * 可视区外最多缓存 30 个 canvas。当前页高亮随正文滚动同步；
 * 点击/Enter 走正文的跳页通道（焦点回到正文滚动区），Esc 关闭轨。
 *
 * T-20261216-267：桌面左栏 64px 竖排；≤640 顶部横排（同一套可见区缓存数学）。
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
  PDF_THUMBNAIL_GAP,
  PDF_THUMBNAIL_PADDING,
  PDF_THUMBNAIL_RAIL_WIDTH,
  buildPdfThumbnailLayout,
  createPdfThumbnailQueue,
  nextPdfThumbnailCache,
  pdfThumbnailVisibleRange,
} from './pdfThumbnails';
import { useNarrowViewer } from '../../viewer/useMediaQuery';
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
  const narrow = useNarrowViewer();
  const orientation = narrow ? 'horizontal' : 'vertical';
  const [scrollPos, setScrollPos] = useState(0);
  const [viewportExtent, setViewportExtent] = useState(0);
  const [cachedPages, setCachedPages] = useState<number[]>([]);

  const layout = useMemo(
    () => buildPdfThumbnailLayout(numPages, pageRatios, PDF_THUMBNAIL_RAIL_WIDTH),
    [numPages, pageRatios],
  );

  // 横排时把 top 解释为 x 偏移、height 替换为单格轴向宽度；纵向保持原几何。
  const axisLayout = useMemo(() => {
    if (orientation === 'vertical') return layout;
    return layout.map((entry, index) => ({
      pageNumber: entry.pageNumber,
      top: PDF_THUMBNAIL_PADDING + index * (PDF_THUMBNAIL_RAIL_WIDTH + PDF_THUMBNAIL_GAP),
      height: PDF_THUMBNAIL_RAIL_WIDTH,
    }));
  }, [layout, orientation]);

  const measure = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    if (orientation === 'horizontal') {
      setScrollPos(scroller.scrollLeft);
      if (scroller.clientWidth > 0) {
        setViewportExtent((value) => value === scroller.clientWidth ? value : scroller.clientWidth);
      }
    } else {
      setScrollPos(scroller.scrollTop);
      if (scroller.clientHeight > 0) {
        setViewportExtent((value) => value === scroller.clientHeight ? value : scroller.clientHeight);
      }
    }
  }, [orientation]);

  // 首帧同步测量，避免以 viewportExtent=0 误判可见范围；切换竖/横排重新测量。
  useLayoutEffect(() => {
    setScrollPos(orientation === 'horizontal'
      ? scrollerRef.current?.scrollLeft ?? 0
      : scrollerRef.current?.scrollTop ?? 0);
    measure();
  }, [measure, orientation]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [measure]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        setScrollPos(orientation === 'horizontal' ? scroller.scrollLeft : scroller.scrollTop);
      });
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [orientation]);

  const range = useMemo(
    () => pdfThumbnailVisibleRange(
      axisLayout,
      scrollPos,
      viewportExtent,
      PDF_THUMBNAIL_BUFFER,
      currentPage,
    ),
    [axisLayout, currentPage, scrollPos, viewportExtent],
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
    const entry = axisLayout[currentPage - 1];
    if (!scroller || !entry) return;
    const extent = viewportExtent > 0 ? viewportExtent : entry.height;
    const position = orientation === 'horizontal' ? scroller.scrollLeft : scroller.scrollTop;
    const above = entry.top < position + PDF_THUMBNAIL_PADDING;
    const below = entry.top + entry.height > position + extent - PDF_THUMBNAIL_PADDING;
    if (!above && !below) return;
    const next = Math.max(0, entry.top - PDF_THUMBNAIL_PADDING);
    if (orientation === 'horizontal') scroller.scrollLeft = next;
    else scroller.scrollTop = next;
    setScrollPos(next);
  }, [axisLayout, currentPage, orientation, viewportExtent]);

  const mountedPages = useMemo(() => new Set(cachedPages), [cachedPages]);

  const onKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  }, [onClose]);

  return <div
    className={styles.thumbnailRail}
    data-orientation={orientation}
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
          width={PDF_THUMBNAIL_RAIL_WIDTH}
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
