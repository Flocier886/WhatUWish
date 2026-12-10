import { describe, expect, it } from 'vitest';
import { calculateDocPreviewFit, isSameDocPreviewFit } from './previewFit';

describe('legacy-doc previewFit', () => {
  it('宽面板保持原始尺寸，不放大', () => {
    expect(calculateDocPreviewFit({
      availableWidth: 1200,
      naturalWidth: 794,
      naturalHeight: 1123,
    })).toEqual({ scale: 1, width: 794, height: 1123 });
  });

  it('窄屏按可用宽度等比缩小，390 下不会撑破容器', () => {
    // 390 视口减去两侧留白后的典型可用宽度。
    const fit = calculateDocPreviewFit({
      availableWidth: 358,
      naturalWidth: 794,
      naturalHeight: 1123,
    });

    expect(fit).not.toBeNull();
    expect(fit!.scale).toBeCloseTo(358 / 794, 5);
    expect(fit!.width).toBeCloseTo(358, 5);
    expect(fit!.height).toBeCloseTo(1123 * (358 / 794), 5);
    expect(fit!.width).toBeLessThanOrEqual(358);
  });

  it('非法尺寸返回 null', () => {
    expect(calculateDocPreviewFit({ availableWidth: 0, naturalWidth: 794, naturalHeight: 1123 })).toBeNull();
    expect(calculateDocPreviewFit({ availableWidth: 400, naturalWidth: Number.NaN, naturalHeight: 1123 })).toBeNull();
    expect(calculateDocPreviewFit({ availableWidth: 400, naturalWidth: 794, naturalHeight: -1 })).toBeNull();
  });

  it('亚像素抖动视为同一 fit，避免 ResizeObserver 每帧重渲染', () => {
    const base = { scale: 0.5, width: 397, height: 561.5 };
    expect(isSameDocPreviewFit(base, { scale: 0.5004, width: 397.2, height: 561.7 })).toBe(true);
    expect(isSameDocPreviewFit(base, { scale: 0.52, width: 413, height: 584 })).toBe(false);
    expect(isSameDocPreviewFit(null, base)).toBe(false);
  });
});
