import { createElement, lazy, Suspense, type ComponentType, type ReactNode } from 'react';
import { ArtifactRendererRegistry } from './ArtifactRendererRegistry';
import { MarkdownArtifactRenderer, type ArtifactRendererProps } from './MarkdownArtifactRenderer';
import { SandboxedHtmlArtifactRenderer } from './SandboxedHtmlArtifactRenderer';
import { ImageArtifactRenderer } from './ImageArtifactRenderer';
import { TextArtifactRenderer } from './TextArtifactRenderer';
import { DocxArtifactRenderer } from './DocxArtifactRenderer';
import { SpreadsheetArtifactRenderer } from './SpreadsheetArtifactRenderer';
import { PptxArtifactRenderer } from './pptx/PptxArtifactRenderer';
import { LegacyDocArtifactRenderer } from './legacy-doc/LegacyDocArtifactRenderer';
import fallbackStyles from './PdfPreviewFallback.module.css';

const PdfArtifactRenderer = lazy(() => import('./PdfArtifactRenderer')
  .then((module) => ({ default: module.PdfArtifactRenderer })));

/**
 * 懒加载 PDF 阅读器时的占位：高度与 `PdfArtifactRenderer.module.css` 的 `.reader`
 * 一致（桌面 min(72vh, 850px)、≤640px 为 calc(100dvh - 130px)），
 * 因此延迟装载不会把后续内容顶开。
 */
export function PdfPreviewFallback(): ReactNode {
  return createElement('div', {
    role: 'status',
    className: fallbackStyles.fallback,
  }, '正在加载 PDF 预览…');
}

/** T-20261211-109：PDF 代码与文本层样式都在首次打开 PDF 时才装载。 */
function LazyPdfArtifactRenderer(props: ArtifactRendererProps): ReactNode {
  return createElement(Suspense, {
    fallback: createElement(PdfPreviewFallback),
  }, createElement(PdfArtifactRenderer, props));
}

export type ArtifactRendererComponent = ComponentType<ArtifactRendererProps>;

export const artifactRendererRegistry = new ArtifactRendererRegistry<ArtifactRendererComponent>()
  .register({ kind: 'markdown', schemaVersion: 'v1' }, MarkdownArtifactRenderer)
  .register({ kind: 'html', schemaVersion: 'v1' }, SandboxedHtmlArtifactRenderer)
  .register({ kind: 'html-slides', schemaVersion: 'v1' }, SandboxedHtmlArtifactRenderer)
  .register({ kind: 'image', schemaVersion: 'v1' }, ImageArtifactRenderer)
  .register({ kind: 'pdf', schemaVersion: 'v1' }, LazyPdfArtifactRenderer)
  .register({ kind: 'docx', schemaVersion: 'v1' }, DocxArtifactRenderer)
  .register({ kind: 'spreadsheet', schemaVersion: 'v1' }, SpreadsheetArtifactRenderer)
  .register({ kind: 'text', schemaVersion: 'v1' }, TextArtifactRenderer)
  .register({ kind: 'pptx', schemaVersion: 'v1' }, PptxArtifactRenderer, { chrome: 'viewport' })
  .register({ kind: 'legacy-doc', schemaVersion: 'v1' }, LegacyDocArtifactRenderer);
