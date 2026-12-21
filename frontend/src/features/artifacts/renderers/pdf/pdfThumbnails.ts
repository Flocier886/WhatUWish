/**
 * T-20261212-139b：PDF 缩略图轨的纯布局/缓存数学与并发队列。
 *
 * 缩略图只渲染可视区 ± 缓冲；离开可视区的 canvas 作为缓存保留，
 * 但可视区外最多保留 `PDF_THUMBNAIL_CACHE_LIMIT` 个，超出即释放。
 * 缩略图与正文共用同一个 pdf.js document，本文件不下载/解析文档。
 */

/** 缩略图宽度上限（契约：≤140px）；供构建/直接渲染回退。 */
export const PDF_THUMBNAIL_WIDTH = 140;
/** T-20261216-267：方向 A 桌面 64px 左栏 / ≤640 横排的紧凑缩略图宽。 */
export const PDF_THUMBNAIL_RAIL_WIDTH = 44;
/** 缩略图之间的纵向间距，必须与 CSS `.thumbnailList` 的 gap 一致。 */
export const PDF_THUMBNAIL_GAP = 8;
/** 列表上下内边距，必须与 CSS `.thumbnailList` 的 padding 一致。 */
export const PDF_THUMBNAIL_PADDING = 8;
/** 可视区上下各预渲染的页数。 */
export const PDF_THUMBNAIL_BUFFER = 2;
/** 可视区外的 canvas 缓存上限。 */
export const PDF_THUMBNAIL_CACHE_LIMIT = 30;
/** 同时进行的缩略图 render 任务上限。 */
export const PDF_THUMBNAIL_CONCURRENCY = 2;
/** 尺寸未知时的 A4 纵向高宽比，与正文的 PDF_DEFAULT_PAGE_RATIO 一致。 */
const THUMBNAIL_FALLBACK_RATIO = Math.SQRT2;

export interface PdfThumbnailLayoutEntry {
  pageNumber: number;
  /** 相对缩略图列表内容盒顶部。 */
  top: number;
  /** 按缩略图宽度与页面高宽比算出的 CSS 高度。 */
  height: number;
}

function normalizedRatio(ratio: number | undefined): number {
  return typeof ratio === 'number' && Number.isFinite(ratio) && ratio > 0
    ? ratio
    : THUMBNAIL_FALLBACK_RATIO;
}

/** 生成全部缩略图的位置；纯数组计算，不触发 pdf.js。 */
export function buildPdfThumbnailLayout(
  numPages: number,
  pageRatios: ReadonlyArray<number | undefined>,
  width = PDF_THUMBNAIL_WIDTH,
): PdfThumbnailLayoutEntry[] {
  const entries: PdfThumbnailLayoutEntry[] = [];
  let top = PDF_THUMBNAIL_PADDING;
  for (let index = 0; index < numPages; index += 1) {
    const height = width * normalizedRatio(pageRatios[index]);
    entries.push({ pageNumber: index + 1, top, height });
    top += height + PDF_THUMBNAIL_GAP;
  }
  return entries;
}

/**
 * 缩略图可视区（含缓冲）。
 * 滚动区尚未测量（`viewportHeight <= 0`）时退化为“当前页 ± buffer”，
 * 避免 jsdom/首帧把 120 页全部当成可见。
 */
export function pdfThumbnailVisibleRange(
  layout: ReadonlyArray<PdfThumbnailLayoutEntry>,
  scrollTop: number,
  viewportHeight: number,
  buffer = PDF_THUMBNAIL_BUFFER,
  anchorPage = 1,
): { first: number; last: number } {
  if (layout.length === 0) return { first: 1, last: 0 };
  const maxPage = layout[layout.length - 1].pageNumber;
  if (viewportHeight <= 0) {
    return {
      first: Math.max(1, Math.round(anchorPage) - buffer),
      last: Math.min(maxPage, Math.round(anchorPage) + buffer),
    };
  }

  let firstIndex = layout.length - 1;
  for (let index = 0; index < layout.length; index += 1) {
    if (layout[index].top + layout[index].height > scrollTop) {
      firstIndex = index;
      break;
    }
  }
  let lastIndex = firstIndex;
  for (let index = firstIndex; index < layout.length; index += 1) {
    if (layout[index].top < scrollTop + viewportHeight) lastIndex = index;
    else break;
  }
  return {
    first: Math.max(1, layout[firstIndex].pageNumber - buffer),
    last: Math.min(maxPage, layout[lastIndex].pageNumber + buffer),
  };
}

/**
 * 计算下一次要挂载 canvas 的页面集合。
 *
 * - 可视区（含缓冲）全部保留；
 * - 之前挂载但已离开可视区的页面按“离可视区中心最近”保留，最多 `limit` 页；
 * - 其余页面从结果中移除，对应组件卸载并释放 canvas。
 */
export function nextPdfThumbnailCache(
  previousMounted: ReadonlyArray<number>,
  first: number,
  last: number,
  numPages: number,
  limit = PDF_THUMBNAIL_CACHE_LIMIT,
): number[] {
  const visible: number[] = [];
  for (let page = Math.max(1, first); page <= Math.min(numPages, last); page += 1) {
    visible.push(page);
  }
  if (limit <= 0 || visible.length >= numPages) return visible;

  const visibleSet = new Set(visible);
  const center = (first + last) / 2;
  const extras = previousMounted
    .filter((page) => page >= 1 && page <= numPages && !visibleSet.has(page))
    .sort((left, right) => Math.abs(left - center) - Math.abs(right - center) || left - right);
  const kept = extras.slice(0, limit);
  return [...visible, ...kept].sort((left, right) => left - right);
}

export interface PdfThumbnailQueue {
  /** 入队一个 render 任务；返回的函数只取消尚未开始的任务。 */
  enqueue(run: () => Promise<void>): () => void;
}

/**
 * 全局/轨内共享的并发队列：同时最多 `concurrency` 个 render 任务。
 * 取消只阻止尚未开始的任务；已开始的任务由调用方通过 cancel 标记自行忽略结果。
 */
export function createPdfThumbnailQueue(
  concurrency = PDF_THUMBNAIL_CONCURRENCY,
): PdfThumbnailQueue {
  let active = 0;
  const pending: Array<{ run: () => Promise<void>; cancelled: boolean }> = [];

  const pump = () => {
    while (active < concurrency && pending.length > 0) {
      const job = pending.shift();
      if (!job || job.cancelled) continue;
      active += 1;
      void job.run()
        .catch(() => undefined)
        .finally(() => {
          active -= 1;
          pump();
        });
    }
  };

  return {
    enqueue(run) {
      const job = { run, cancelled: false };
      pending.push(job);
      pump();
      return () => { job.cancelled = true; };
    },
  };
}
