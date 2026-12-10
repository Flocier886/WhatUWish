/**
 * 文档预览的「适应宽度」换算（从 master `lib/office/previewFit.ts` 移植）。
 *
 * 语义与 master 保持一致：**只缩小、不放大** —— 纸张按原始像素宽度排版
 * （A4 ≈ 794px），窄面板下若不缩放就会撑破容器并出现横向滚动条。
 */

export interface DocPreviewFit {
  scale: number;
  width: number;
  height: number;
}

export function calculateDocPreviewFit({
  availableWidth,
  naturalHeight,
  naturalWidth,
}: {
  availableWidth: number;
  naturalHeight: number;
  naturalWidth: number;
}): DocPreviewFit | null {
  if (
    !Number.isFinite(availableWidth)
    || !Number.isFinite(naturalHeight)
    || !Number.isFinite(naturalWidth)
    || availableWidth <= 0
    || naturalHeight <= 0
    || naturalWidth <= 0
  ) {
    return null;
  }

  const scale = Math.min(1, availableWidth / naturalWidth);
  return {
    scale,
    width: naturalWidth * scale,
    height: naturalHeight * scale,
  };
}

/**
 * 拖动面板时 ResizeObserver 会按帧触发；用阈值吸收亚像素抖动，避免每帧重渲染。
 */
export function isSameDocPreviewFit(
  current: DocPreviewFit | null,
  next: DocPreviewFit,
): boolean {
  return current !== null
    && Math.abs(current.scale - next.scale) < 0.001
    && Math.abs(current.width - next.width) < 0.5
    && Math.abs(current.height - next.height) < 0.5;
}
