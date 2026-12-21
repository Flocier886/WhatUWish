/**
 * T-20261212-139b：单个 PDF 缩略图。
 *
 * 只有进入可视区 ± 缓冲/缓存窗口（`rendered`）时才创建 canvas；
 * render 任务经共享队列限流（并发 ≤2），失败只影响本缩略图并可重试。
 * 卸载/离开缓存窗口时释放 canvas 宽高。
 */
import { memo, useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { RotateCw } from 'lucide-react';
import {
  PDF_THUMBNAIL_WIDTH,
  type PdfThumbnailQueue,
} from './pdfThumbnails';
import styles from '../PdfArtifactRenderer.module.css';

/** 缩略图手动重试上限；耗尽后仅保留页码占位。 */
export const PDF_THUMBNAIL_MAX_RETRIES = 2;

interface PdfThumbnailProps {
  document: PDFDocumentProxy;
  pageNumber: number;
  width?: number;
  height: number;
  current: boolean;
  /** 是否在可视区 ± 缓冲/缓存窗口内；false 时不创建 canvas。 */
  rendered: boolean;
  queue: PdfThumbnailQueue;
  onJump: (pageNumber: number) => void;
}

type ThumbnailStatus = 'idle' | 'rendering' | 'ready' | 'error';

function isCancelledRender(error: unknown): boolean {
  return error instanceof Error && error.name === 'RenderingCancelledException';
}

function releaseCanvas(canvas: HTMLCanvasElement | null): void {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

export const PdfThumbnail = memo(function PdfThumbnail({
  document,
  pageNumber,
  width = PDF_THUMBNAIL_WIDTH,
  height,
  current,
  rendered,
  queue,
  onJump,
}: PdfThumbnailProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<ThumbnailStatus>('idle');
  const [retries, setRetries] = useState(0);

  useEffect(() => {
    // effect 开始时捕获 canvas：即使 React 已把 ref 置空，cleanup 仍能释放宽高。
    const canvas = canvasRef.current;
    if (!rendered) {
      releaseCanvas(canvas);
      setStatus('idle');
      setRetries(0);
      return;
    }

    let cancelled = false;
    let renderTask: RenderTask | undefined;
    setStatus('rendering');

    const cancelQueued = queue.enqueue(async () => {
      if (cancelled) return;
      try {
        const page = await document.getPage(pageNumber);
        if (cancelled) return;
        const natural = page.getViewport({ scale: 1 });
        const scale = natural.width > 0 ? width / natural.width : 1;
        const viewport = page.getViewport({ scale });
        if (!canvas) throw new Error('Canvas 不可用');
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas 不可用');
        canvas.width = Math.max(1, Math.ceil(viewport.width));
        canvas.height = Math.max(1, Math.ceil(viewport.height));
        renderTask = page.render({ canvas, canvasContext: context, viewport });
        await renderTask.promise;
        if (cancelled) return;
        setStatus('ready');
      } catch (error) {
        if (cancelled || isCancelledRender(error)) return;
        setStatus('error');
      }
    });

    return () => {
      cancelled = true;
      cancelQueued();
      renderTask?.cancel();
      releaseCanvas(canvas);
    };
  }, [document, pageNumber, queue, rendered, retries, width]);

  const retry = () => {
    if (retries >= PDF_THUMBNAIL_MAX_RETRIES) return;
    setStatus('rendering');
    setRetries((value) => value + 1);
  };

  return <div
    className={styles.thumbnailItem}
    data-pdf-thumbnail={pageNumber}
    data-thumbnail-mounted={rendered ? 'true' : 'false'}
    data-thumbnail-current={current ? 'true' : 'false'}
    style={{ width: `${width}px`, height: `${height}px` }}
  >
    <button
      type="button"
      className={styles.thumbnailJump}
      aria-label={`第 ${pageNumber} 页`}
      aria-current={current ? 'page' : undefined}
      onClick={() => onJump(pageNumber)}
    >
      {rendered && <canvas
        ref={canvasRef}
        className={styles.thumbnailCanvas}
        data-pdf-thumbnail-canvas="true"
        aria-hidden="true"
      />}
      {status !== 'ready' && <span className={styles.thumbnailPlaceholder} aria-hidden="true">{pageNumber}</span>}
    </button>
    {status === 'error' && retries < PDF_THUMBNAIL_MAX_RETRIES && <button
      type="button"
      className={styles.thumbnailRetry}
      aria-label="缩略图加载失败，重试"
      onClick={retry}
    ><RotateCw size={12} /><span>重试</span></button>}
  </div>;
});
