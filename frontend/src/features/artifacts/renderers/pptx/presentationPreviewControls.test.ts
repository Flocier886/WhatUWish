import { describe, expect, it } from 'vitest';
import {
  PPTX_MAX_ZOOM_PERCENT,
  PPTX_MIN_ZOOM_PERCENT,
  PPTX_ZOOM_STEP_PERCENT,
  clampPresentationPageNumber,
  clampPresentationZoomPercent,
} from './presentationPreviewControls';

describe('presentationPreviewControls', () => {
  it('缩放契约严格对齐 master：25%–300%、步进 25%', () => {
    expect(PPTX_MIN_ZOOM_PERCENT).toBe(25);
    expect(PPTX_MAX_ZOOM_PERCENT).toBe(300);
    expect(PPTX_ZOOM_STEP_PERCENT).toBe(25);
  });

  it('页码 clamp：越界、NaN、小数与 0 页', () => {
    expect(clampPresentationPageNumber(0, 5)).toBe(1);
    expect(clampPresentationPageNumber(-3, 5)).toBe(1);
    expect(clampPresentationPageNumber(9, 5)).toBe(5);
    expect(clampPresentationPageNumber(3.6, 5)).toBe(4);
    expect(clampPresentationPageNumber(Number.NaN, 5)).toBe(1);
    expect(clampPresentationPageNumber(Number.POSITIVE_INFINITY, 5)).toBe(1);
    expect(clampPresentationPageNumber(2, 0)).toBe(1);
    expect(clampPresentationPageNumber(2, Number.NaN)).toBe(1);
  });

  it('缩放 clamp：下界/上界/NaN', () => {
    expect(clampPresentationZoomPercent(10)).toBe(25);
    expect(clampPresentationZoomPercent(25)).toBe(25);
    expect(clampPresentationZoomPercent(130)).toBe(130);
    expect(clampPresentationZoomPercent(299.6)).toBe(300);
    expect(clampPresentationZoomPercent(600)).toBe(300);
    expect(clampPresentationZoomPercent(Number.NaN)).toBe(100);
    expect(clampPresentationZoomPercent(Number.NEGATIVE_INFINITY)).toBe(100);
  });
});
