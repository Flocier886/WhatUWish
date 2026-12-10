/**
 * PPTX 预览的翻页 / 缩放取值约束。
 *
 * 严格对齐 master `ui/src/lib/pptx/presentationPreviewControls.ts`：
 * 缩放范围 25%–300%，步进 25%。
 */

export const PPTX_MIN_ZOOM_PERCENT = 25;
export const PPTX_MAX_ZOOM_PERCENT = 300;
export const PPTX_ZOOM_STEP_PERCENT = 25;

/** 页码 clamp 到 [1, pageCount]；NaN/Infinity 回落到 1，小数四舍五入。 */
export function clampPresentationPageNumber(target: number, pageCount: number): number {
  const safePageCount = Number.isFinite(pageCount) ? Math.max(1, Math.floor(pageCount)) : 1;
  if (!Number.isFinite(target)) {
    return 1;
  }
  return Math.min(Math.max(1, Math.round(target)), safePageCount);
}

/** 缩放 clamp 到 [25, 300]；非法值回落到 100%。 */
export function clampPresentationZoomPercent(target: number): number {
  if (!Number.isFinite(target)) {
    return 100;
  }
  return Math.min(Math.max(PPTX_MIN_ZOOM_PERCENT, Math.round(target)), PPTX_MAX_ZOOM_PERCENT);
}
