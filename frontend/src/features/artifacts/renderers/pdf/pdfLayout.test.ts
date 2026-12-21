import { describe, expect, it } from 'vitest';
import {
  PDF_READER_PADDING_BOTTOM,
  buildPdfLayout,
  pdfCurrentPage,
} from './pdfLayout';

function contentHeight(layout: ReturnType<typeof buildPdfLayout>): number {
  const last = layout[layout.length - 1];
  return last.top + last.height + PDF_READER_PADDING_BOTTOM;
}

describe('T-20261217-314 R3 PDF 当前页/末页判定', () => {
  it('2 页：滚动到文末固定落在末页（即使阅读线在上一页），顶部仍是第 1 页', () => {
    const layout = buildPdfLayout({
      numPages: 2,
      renderWidth: 800,
      pageSizes: [{ width: 600, height: 800 }, { width: 600, height: 800 }],
    });
    // 视口比“末页高 + 底边距 + 160”更高：旧实现用阅读线会落回第 1 页。
    const viewportHeight = 1400;
    const maxScrollTop = contentHeight(layout) - viewportHeight;
    expect(maxScrollTop).toBeGreaterThan(0);
    expect(pdfCurrentPage(layout, maxScrollTop, viewportHeight)).toBe(2);
    expect(pdfCurrentPage(layout, 0, viewportHeight)).toBe(1);
    // 中间位置仍按阅读线落在第 1 页。
    expect(pdfCurrentPage(layout, 200, viewportHeight)).toBe(1);
  });

  it('120 页：输入夹取到 120 后滚到文末仍显示 120，不在 119 回落', () => {
    const layout = buildPdfLayout({
      numPages: 120,
      renderWidth: 800,
      pageSizes: Array.from({ length: 120 }, () => ({ width: 600, height: 800 })),
    });
    const viewportHeight = 1400;
    const maxScrollTop = contentHeight(layout) - viewportHeight;
    expect(pdfCurrentPage(layout, maxScrollTop, viewportHeight)).toBe(120);
    expect(pdfCurrentPage(layout, 0, viewportHeight)).toBe(1);
    // 中部页连续滚动保持页号。
    const page60 = layout[59];
    expect(pdfCurrentPage(layout, page60.top, viewportHeight)).toBe(60);
  });

  it('内容短于视口（maxScrollTop=0）时不因文末条件直接返回末页', () => {
    const layout = buildPdfLayout({
      numPages: 2,
      renderWidth: 200,
      pageSizes: [{ width: 600, height: 800 }, { width: 600, height: 800 }],
    });
    expect(contentHeight(layout)).toBeLessThan(1480);
    expect(pdfCurrentPage(layout, 0, 1480)).toBe(1);
  });
});
