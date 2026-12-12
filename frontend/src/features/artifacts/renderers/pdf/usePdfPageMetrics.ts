/**
 * T-20261212-150：批量预取每页 natural size。
 *
 * 只调用 `getPage()` 并读取 `getViewport({scale:1})`，不创建 operator list、
 * 不渲染任何页面；并发 ≤4，组件卸载/切产物时停止派发并清除批量刷新定时器。
 */
import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { PDF_DEFAULT_PAGE_RATIO, pdfPageRatio } from './pdfLayout';
import type { PdfPageSize } from './pdfTypes';

const METRICS_CONCURRENCY = 4;

export interface PdfPageMetricsState {
  pageSizes: ReadonlyArray<PdfPageSize | undefined>;
  /** 每完成一批尺寸更新时递增；布局 memo 以新数组身份重算。 */
  version: number;
  /** 已取得尺寸的页面高宽比；首屏优先使用第 1 页。 */
  fallbackRatio: number;
}

export function usePdfPageMetrics(
  document: PDFDocumentProxy | undefined,
  onBeforeChange: () => void,
): PdfPageMetricsState {
  const sizesRef = useRef<Array<PdfPageSize | undefined>>([]);
  const [version, setVersion] = useState(0);
  const [fallbackRatio, setFallbackRatio] = useState(PDF_DEFAULT_PAGE_RATIO);
  const onBeforeChangeRef = useRef(onBeforeChange);
  onBeforeChangeRef.current = onBeforeChange;

  useEffect(() => {
    if (!document) {
      sizesRef.current = [];
      setFallbackRatio(PDF_DEFAULT_PAGE_RATIO);
      return;
    }

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active = 0;
    let nextIndex = 0;
    const sizes: Array<PdfPageSize | undefined> = new Array(document.numPages);

    const flush = () => {
      if (cancelled) return;
      // 每批都换数组身份：父组件 layout 的 useMemo 以 pageSizes 身份为依赖，
      // 否则原地修改会让第一批之后的页槽高度永远停留在 fallback 比例。
      sizesRef.current = [...sizes];
      const first = sizes[0];
      if (first) {
        const ratio = pdfPageRatio(first);
        setFallbackRatio((previous) => Math.abs(previous - ratio) < 0.001 ? previous : ratio);
      }
      onBeforeChangeRef.current();
      setVersion((value) => value + 1);
    };

    const scheduleFlush = () => {
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        flush();
      }, 0);
    };

    const pump = () => {
      if (cancelled) return;
      while (active < METRICS_CONCURRENCY && nextIndex < document.numPages) {
        const index = nextIndex;
        nextIndex += 1;
        active += 1;
        void document.getPage(index + 1)
          .then((page) => {
            if (cancelled) return;
            const viewport = page.getViewport({ scale: 1 });
            if (viewport.width > 0 && viewport.height > 0) {
              sizes[index] = { width: viewport.width, height: viewport.height };
            }
          })
          .catch(() => { /* 单页尺寸失败时保留 fallback 比例，渲染阶段仍会再次尝试并给出单页错误。 */ })
          .finally(() => {
            active -= 1;
            if (cancelled) return;
            scheduleFlush();
            pump();
          });
      }
    };

    pump();
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [document]);

  return { pageSizes: sizesRef.current, version, fallbackRatio };
}
