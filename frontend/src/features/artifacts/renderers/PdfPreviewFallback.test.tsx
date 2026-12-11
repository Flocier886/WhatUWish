import { readFileSync } from 'node:fs';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PdfPreviewFallback } from './artifactRenderers';
import fallbackStyles from './PdfPreviewFallback.module.css';

describe('PdfPreviewFallback', () => {
  it('可访问占位且高度与 PDF 阅读器一致（1440/390 不跳）', () => {
    render(<PdfPreviewFallback />);

    const fallback = screen.getByRole('status');
    expect(fallback).toHaveTextContent('正在加载 PDF 预览…');
    expect(fallback).toHaveClass(fallbackStyles.fallback);

    const css = readFileSync('src/features/artifacts/renderers/PdfPreviewFallback.module.css', 'utf8');
    expect(css).toMatch(/min-height:\s*350px/);
    expect(css).toMatch(/\.fallback\s*\{[^}]*height:\s*min\(72vh,\s*850px\)/);
    expect(css).toMatch(/@media\s*\(max-width:\s*640px\)[\s\S]*height:\s*calc\(100dvh\s*-\s*130px\)/);
  });
});
