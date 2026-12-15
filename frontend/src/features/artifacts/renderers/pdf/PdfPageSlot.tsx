/**
 * T-20261212-150：单个 PDF 页面槽。
 *
 * 所有页槽始终存在于 DOM 中并占好精确高度；只有 `mounted`（可视区 ±1 页）
 * 才渲染 canvas 与文字层。未 mounted 的页槽不保留 `<canvas>` 元素，
 * 离开窗口时释放 canvas 宽高、取消 render task；单页失败只在本槽显示错误与重试，
 * 不阻塞其他页。
 */
import { memo, useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, PDFPageProxy, RenderTask, TextLayer } from 'pdfjs-dist';
import type { PdfPageStatus, PdfTextLayerStatus } from './pdfTypes';
import styles from '../PdfArtifactRenderer.module.css';

/** 允许手动重试 2 次；仍失败后提供下载原件出口。 */
export const PDF_MAX_PAGE_RETRIES = 2;

interface PdfPageSlotProps {
  document: PDFDocumentProxy;
  pageNumber: number;
  /** 页槽在页面流中的 top；仅用于诊断/测试布局重算。 */
  top: number;
  /** 当前缩放下的 CSS 宽度。 */
  width: number;
  /** 当前缩放下的 CSS 高度（与 natural 比例一致）。 */
  height: number;
  mounted: boolean;
  textLayerStatus: PdfTextLayerStatus;
  onDownload?: () => void;
  onSettled?: (pageNumber: number, status: 'ready' | 'error') => void;
}

function isCancelledRender(error: unknown): boolean {
  return error instanceof Error && error.name === 'RenderingCancelledException';
}

function releaseCanvas(canvas: HTMLCanvasElement | null): void {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
  canvas.style.width = '0';
  canvas.style.height = '0';
}

export const PdfPageSlot = memo(function PdfPageSlot({
  document,
  pageNumber,
  top,
  width,
  height,
  mounted,
  textLayerStatus,
  onDownload,
  onSettled,
}: PdfPageSlotProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<PDFPageProxy | undefined>(undefined);
  const onSettledRef = useRef(onSettled);
  onSettledRef.current = onSettled;
  const [status, setStatus] = useState<PdfPageStatus>('idle');
  const [retries, setRetries] = useState(0);

  useEffect(() => {
    if (!mounted) return;
    let cancelled = false;
    let renderTask: RenderTask | undefined;
    const canvas = canvasRef.current;
    const textRoot = textRef.current;
    setStatus('rendering');
    void (async () => {
      try {
        const page = await document.getPage(pageNumber);
        if (cancelled) return;
        pageRef.current = page;
        const natural = page.getViewport({ scale: 1 });
        const scale = natural.width > 0 ? width / natural.width : 1;
        const viewport = page.getViewport({ scale });
        if (!canvas) throw new Error('Canvas 不可用');
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas 不可用');
        canvas.width = Math.max(1, Math.ceil(viewport.width));
        canvas.height = Math.max(1, Math.ceil(viewport.height));
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        if (textRoot) {
          textRoot.style.width = `${viewport.width}px`;
          textRoot.style.height = `${viewport.height}px`;
          textRoot.style.setProperty('--scale-factor', String(viewport.scale));
        }
        renderTask = page.render({ canvas, canvasContext: context, viewport });
        await renderTask.promise;
        if (cancelled) return;
        setStatus('ready');
        onSettledRef.current?.(pageNumber, 'ready');
      } catch (error) {
        if (cancelled || isCancelledRender(error)) return;
        setStatus('error');
        onSettledRef.current?.(pageNumber, 'error');
      }
    })();
    return () => {
      cancelled = true;
      renderTask?.cancel();
      releaseCanvas(canvas);
      textRoot?.replaceChildren();
    };
  }, [document, mounted, pageNumber, retries, width]);

  useEffect(() => {
    if (!mounted || textLayerStatus !== 'ready' || status !== 'ready') return;
    let cancelled = false;
    let textLayer: TextLayer | undefined;
    const textRoot = textRef.current;
    if (!textRoot) return;
    void (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        const page = pageRef.current ?? await document.getPage(pageNumber);
        if (cancelled) return;
        pageRef.current = page;
        const natural = page.getViewport({ scale: 1 });
        const scale = natural.width > 0 ? width / natural.width : 1;
        const viewport = page.getViewport({ scale });
        textRoot.replaceChildren();
        textRoot.style.width = `${viewport.width}px`;
        textRoot.style.height = `${viewport.height}px`;
        textRoot.style.setProperty('--scale-factor', String(viewport.scale));
        // 文本层使用与 canvas 完全相同的 viewport；失败只降级文字层。
        textLayer = new pdfjs.TextLayer({
          textContentSource: await page.getTextContent(),
          container: textRoot,
          viewport,
        });
        await textLayer.render();
      } catch { /* 页面图像仍可读；文字层失败不升级为整页错误。 */ }
    })();
    return () => {
      cancelled = true;
      textLayer?.cancel?.();
      textRoot.replaceChildren();
    };
  }, [document, mounted, pageNumber, status, textLayerStatus, width]);

  const retry = () => {
    if (retries >= PDF_MAX_PAGE_RETRIES) return;
    setStatus('rendering');
    setRetries((value) => value + 1);
  };

  return <div
    className={styles.page}
    role="group"
    aria-label={`第 ${pageNumber} 页`}
    data-pdf-page={pageNumber}
    data-mounted={mounted ? 'true' : 'false'}
    data-status={status}
    data-page-top={top}
    data-page-height={height}
    style={{ width: `${width}px`, height: `${height}px` }}
  >
    {/* 未 mounted 的页槽不渲染 canvas：120 页时首屏 DOM 只保留可视区少量 canvas。 */}
    {mounted && <canvas
      ref={canvasRef}
      className={styles.pageCanvas}
      hidden={status === 'error'}
      aria-hidden="true"
    />}
    <div ref={textRef} className={`textLayer ${styles.textLayer}`} />
    {status !== 'ready' && status !== 'error' && <div className={styles.pagePlaceholder} aria-hidden="true">
      第 {pageNumber} 页
    </div>}
    {status === 'error' && <div className={styles.pageError} role="alert">
      <p>第 {pageNumber} 页渲染失败</p>
      <div className={styles.pageErrorActions}>
        {retries < PDF_MAX_PAGE_RETRIES && <button type="button" onClick={retry}>重试</button>}
        {retries >= PDF_MAX_PAGE_RETRIES && onDownload && <button type="button" onClick={onDownload}>下载原件</button>}
      </div>
    </div>}
  </div>;
});
