/**
 * T-20261212-150：PDF 连续阅读器的内部类型。
 *
 * 这些类型只在 renderer 内部使用，不导出到共享契约；对外仍是
 * `ArtifactRendererProps.preview.kind === 'binary'` 的 objectUrl。
 */

/** 适合宽度 = `fit`（百分比恒为 100%）；其余手动缩放 = `manual`。 */
export type PdfZoomMode = 'fit' | 'manual';

/** 页面槽的生命周期状态；错误只影响本槽。 */
export type PdfPageStatus = 'idle' | 'rendering' | 'ready' | 'error';

/** pdf_viewer.css 的按需装载状态；失败只降级文字层。 */
export type PdfTextLayerStatus = 'idle' | 'loading' | 'ready' | 'error';

/** 页面 natural size（scale = 1 的 viewport），只用于计算页高，不建 operator list。 */
export interface PdfPageSize {
  width: number;
  height: number;
}

/** 布局中的一个页面位置；坐标相对 `.pages`（含顶部/底部内边距）。 */
export interface PdfPageLayoutEntry {
  pageNumber: number;
  top: number;
  width: number;
  height: number;
}

/**
 * 缩放/重排前捕获的阅读锚点：
 * - `pageNumber` + `ratioY`：文档内位置；
 * - `viewportY`：该位置在滚动视口内的像素偏移；
 * - `ratioX` / `viewportX`：水平锚点（指针缩放时保持指针下内容不跳）。
 */
export interface PdfScrollAnchor {
  pageNumber: number;
  ratioY: number;
  ratioX: number;
  viewportY: number;
  viewportX: number;
}
