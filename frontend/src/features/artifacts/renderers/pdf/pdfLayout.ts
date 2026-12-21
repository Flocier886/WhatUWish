/**
 * T-20261212-150：PDF 连续阅读器的纯布局/缩放数学。
 *
 * 页面在 `.pages` 内纵向排列，坐标以 `.pages` 内容盒顶部为 0；
 * 页面槽高度由 natural viewport 比例 × 当前渲染宽度得到，因此
 * 滚动、跳页与缩放锚点都能在真实布局提交前精确算出。
 */
import type {
  PdfPageLayoutEntry,
  PdfPageSize,
  PdfScrollAnchor,
} from './pdfTypes';

/** 相对适宽：25%–400%。 */
export const PDF_ZOOM_MIN = 0.25;
export const PDF_ZOOM_MAX = 4;
/** 工具栏 −/+ 的单步（10%）。 */
export const PDF_ZOOM_STEP = 0.1;
/** Ctrl/⌘+wheel 灵敏度：deltaY 100 ≈ 1.16 倍。 */
export const PDF_ZOOM_WHEEL_SENSITIVITY = 0.0015;

/** 页面流内边距与页间距，必须与 `PdfArtifactRenderer.module.css` 的 `.pages` 一致。 */
export const PDF_READER_PADDING_X = 10;
export const PDF_READER_PADDING_TOP = 16;
export const PDF_READER_PADDING_BOTTOM = 24;
export const PDF_PAGE_GAP = 14;

/** 尺寸尚未取回的页面先用 A4 纵向比例占位，避免滚动条突兀跳变。 */
export const PDF_DEFAULT_PAGE_RATIO = Math.SQRT2;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** 把任意输入收拢到 25%–400%，并保留两位小数避免浮点噪声。 */
export function clampPdfZoom(value: number): number {
  if (!Number.isFinite(value)) return 1;
  const clamped = Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, value));
  return Math.round(clamped * 100) / 100;
}

/** 页高 = 页宽 × natural 高宽比；未知尺寸时用 fallback（首屏不至于空白）。 */
export function pdfPageRatio(size: PdfPageSize | undefined, fallback = PDF_DEFAULT_PAGE_RATIO): number {
  if (!size || !(size.width > 0) || !(size.height > 0)) return fallback;
  return size.height / size.width;
}

/** 适宽内容宽度（滚动区内容盒宽度减去左右内边距）乘缩放百分比。 */
export function pdfRenderWidth(contentWidth: number, zoom: number): number {
  const available = Math.max(1, contentWidth - PDF_READER_PADDING_X * 2);
  return available * zoom;
}

/** 页面在 `.pages` 内的水平偏移（与 flex 居中和 fit-content 宽度一致）。 */
export function pdfPageLeft(pageWidth: number, contentWidth: number): number {
  const available = Math.max(1, contentWidth - PDF_READER_PADDING_X * 2);
  return PDF_READER_PADDING_X + Math.max(0, (available - pageWidth) / 2);
}

export interface BuildPdfLayoutOptions {
  numPages: number;
  renderWidth: number;
  pageSizes: ReadonlyArray<PdfPageSize | undefined>;
  fallbackRatio?: number;
}

/** 生成全部页槽的位置。120 页也只是纯数组计算，不触发 pdf.js 渲染。 */
export function buildPdfLayout({
  numPages,
  renderWidth,
  pageSizes,
  fallbackRatio = PDF_DEFAULT_PAGE_RATIO,
}: BuildPdfLayoutOptions): PdfPageLayoutEntry[] {
  const entries: PdfPageLayoutEntry[] = [];
  let top = PDF_READER_PADDING_TOP;
  for (let index = 0; index < numPages; index += 1) {
    const height = renderWidth * pdfPageRatio(pageSizes[index], fallbackRatio);
    entries.push({ pageNumber: index + 1, top, width: renderWidth, height });
    top += height + PDF_PAGE_GAP;
  }
  return entries;
}

/**
 * 文档纵坐标（相对 `.pages`）落在哪一页。
 * 落在页间距时归到更近的一侧；超出末尾归末页。
 */
export function findPdfPageAtOffset(layout: ReadonlyArray<PdfPageLayoutEntry>, offset: number): number {
  if (layout.length === 0) return 1;
  const first = layout[0];
  if (offset < first.top) return first.pageNumber;
  for (let index = 0; index < layout.length; index += 1) {
    const entry = layout[index];
    const bottom = entry.top + entry.height;
    if (offset <= bottom) return entry.pageNumber;
    const next = layout[index + 1];
    if (next && offset < next.top) {
      const previousDistance = offset - bottom;
      const nextDistance = next.top - offset;
      return previousDistance <= nextDistance ? entry.pageNumber : next.pageNumber;
    }
  }
  return layout[layout.length - 1].pageNumber;
}

/** 内容末尾判定容差（px）：浏览器 scrollTop 可能是小数，滚动到文末时允许 2px 误差。 */
const PDF_END_TOLERANCE = 2;

/**
 * 当前页判定：视口约 30% 处的阅读线（上限 160px），顶部时稳定落在第 1 页。
 *
 * T-20261217-314 R3：文末的阅读线可能仍落在倒数第二页（末页高度较小或视口较高时，
 * 滚动位置被 maxScrollTop 夹住，阅读线反而回到上一页）。当内容确实可滚动且滚动条
 * 已到文末时固定返回末页，保证 2 页与 120 页的末页判定、下一页禁用与页码夹取一致。
 */
export function pdfCurrentPage(
  layout: ReadonlyArray<PdfPageLayoutEntry>,
  scrollTop: number,
  viewportHeight: number,
): number {
  if (layout.length === 0) return 1;
  if (viewportHeight > 0) {
    const last = layout[layout.length - 1];
    const contentHeight = last.top + last.height + PDF_READER_PADDING_BOTTOM;
    const maxScrollTop = Math.max(0, contentHeight - viewportHeight);
    if (maxScrollTop > 0 && scrollTop >= maxScrollTop - PDF_END_TOLERANCE) {
      return last.pageNumber;
    }
  }
  const reference = scrollTop + (viewportHeight > 0 ? Math.min(viewportHeight * 0.3, 160) : 0);
  return findPdfPageAtOffset(layout, reference);
}

/** 可见页范围；视口尚未测量（0）时按当前页单页处理，避免 jsdom/首帧误判。 */
export function pdfVisibleRange(
  layout: ReadonlyArray<PdfPageLayoutEntry>,
  scrollTop: number,
  viewportHeight: number,
): { first: number; last: number } {
  if (layout.length === 0) return { first: 1, last: 1 };
  if (viewportHeight <= 0) {
    const page = findPdfPageAtOffset(layout, scrollTop);
    return { first: page, last: page };
  }
  // 视口顶部若落在页间距里，上一页已经没有内容进入视口；首个可见页是下一页。
  let first = layout[layout.length - 1].pageNumber;
  for (let index = 0; index < layout.length; index += 1) {
    const entry = layout[index];
    if (entry.top + entry.height > scrollTop) {
      first = entry.pageNumber;
      break;
    }
  }
  return {
    first,
    last: findPdfPageAtOffset(layout, scrollTop + viewportHeight - 1),
  };
}

/**
 * 从滚动区内的一点捕获锚点。`pointY/pointX` 相对滚动区左上角；
 * 用于 Ctrl/⌘+wheel 的指针锚定和容器重排前的当前位置保存。
 */
export function pdfCaptureAnchor(
  layout: ReadonlyArray<PdfPageLayoutEntry>,
  contentWidth: number,
  scrollTop: number,
  scrollLeft: number,
  pointX: number,
  pointY: number,
): PdfScrollAnchor | null {
  if (layout.length === 0) return null;
  const documentY = scrollTop + pointY;
  let entry = layout[0];
  let ratioY = 0;

  if (documentY >= layout[0].top) {
    entry = layout[layout.length - 1];
    ratioY = 1;
    for (let index = 0; index < layout.length; index += 1) {
      const candidate = layout[index];
      const bottom = candidate.top + candidate.height;
      if (documentY <= bottom) {
        entry = candidate;
        ratioY = clamp01((documentY - candidate.top) / candidate.height);
        break;
      }
      const next = layout[index + 1];
      if (next && documentY < next.top) {
        const distanceToPrevious = documentY - bottom;
        const distanceToNext = next.top - documentY;
        if (distanceToPrevious <= distanceToNext) {
          entry = candidate;
          ratioY = 1;
        } else {
          entry = next;
          ratioY = 0;
        }
        break;
      }
    }
  }

  const left = pdfPageLeft(entry.width, contentWidth);
  const ratioX = entry.width > 0 ? clamp01((scrollLeft + pointX - left) / entry.width) : 0;
  return {
    pageNumber: entry.pageNumber,
    ratioY,
    ratioX,
    viewportY: pointY,
    viewportX: pointX,
  };
}

/**
 * 把锚点换算成新的 scrollTop/scrollLeft。
 * 页面排列、滚动区尺寸或缩放变化后执行，保证锚点内容仍在同一视口位置。
 */
export function pdfAnchorScrollTarget(
  layout: ReadonlyArray<PdfPageLayoutEntry>,
  anchor: PdfScrollAnchor,
  contentWidth: number,
): { scrollTop: number; scrollLeft: number } {
  const entry = layout[anchor.pageNumber - 1] ?? layout[layout.length - 1];
  if (!entry) return { scrollTop: 0, scrollLeft: 0 };
  const top = entry.top + clamp01(anchor.ratioY) * entry.height - anchor.viewportY;
  const left = pdfPageLeft(entry.width, contentWidth) + clamp01(anchor.ratioX) * entry.width - anchor.viewportX;
  return { scrollTop: Math.max(0, top), scrollLeft: Math.max(0, left) };
}
