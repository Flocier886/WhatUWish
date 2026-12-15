import { createElement, lazy, Suspense, type ComponentType, type ReactNode } from 'react';
import type { ArtifactPreviewDescriptor } from '@/domain/runtime/types';
import { previewUsesDiffRenderer, type ArtifactPreviewDescriptorWithParams } from '../preview/previewKindCatalog';
import { ArtifactRendererRegistry } from './ArtifactRendererRegistry';
import { MarkdownArtifactRenderer, type ArtifactRendererProps } from './MarkdownArtifactRenderer';
import { SandboxedHtmlArtifactRenderer, type HtmlPickerMountOptions } from './SandboxedHtmlArtifactRenderer';
import { ImageArtifactRenderer } from './ImageArtifactRenderer';
import { DocxArtifactRenderer } from './DocxArtifactRenderer';
import { SpreadsheetArtifactRenderer } from './SpreadsheetArtifactRenderer';
import { PptxArtifactRenderer } from './pptx/PptxArtifactRenderer';
import { LegacyDocArtifactRenderer } from './legacy-doc/LegacyDocArtifactRenderer';
import fallbackStyles from './PdfPreviewFallback.module.css';

const PdfArtifactRenderer = lazy(() => import('./PdfArtifactRenderer')
  .then((module) => ({ default: module.PdfArtifactRenderer })));

// T-134：新预览家族按需装载，避免进入对话首屏；高亮 tokenizer 再按 code 渲染懒加载。
const SvgArtifactRenderer = lazy(() => import('./SvgArtifactRenderer')
  .then((module) => ({ default: module.SvgArtifactRenderer })));
const MediaArtifactRenderer = lazy(() => import('./MediaArtifactRenderer')
  .then((module) => ({ default: module.MediaArtifactRenderer })));
const JsonArtifactRenderer = lazy(() => import('./JsonArtifactRenderer')
  .then((module) => ({ default: module.JsonArtifactRenderer })));
const CodeArtifactRenderer = lazy(() => import('./CodeArtifactRenderer')
  .then((module) => ({ default: module.CodeArtifactRenderer })));
const DiffArtifactRenderer = lazy(() => import('./DiffArtifactRenderer')
  .then((module) => ({ default: module.DiffArtifactRenderer })));
const Model3dArtifactRenderer = lazy(() => import('./Model3dArtifactRenderer')
  .then((module) => ({ default: module.Model3dArtifactRenderer })));

function lazyFallback(label: string): ReactNode {
  return createElement('div', { role: 'status', className: fallbackStyles.fallback }, label);
}

function withSuspense(component: ComponentType<ArtifactRendererProps>, label: string): ArtifactRendererComponent {
  return function LazyArtifactRenderer(props: ArtifactRendererProps): ReactNode {
    return createElement(Suspense, { fallback: lazyFallback(label) }, createElement(component, props));
  };
}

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

/** T-20261214-198：renderer 透传可选 HTML picker 挂载点；其它 renderer 忽略该字段。 */
export type ArtifactRendererComponent = ComponentType<ArtifactRendererProps & { picker?: HtmlPickerMountOptions }>;

/** T-20261214-185：源码模式也只有代码/文本产物复用可评论代码查看器；其余格式给出可读原因。 */
export function previewKindSupportsLineComments(kind?: string | null): boolean {
  return kind === 'code' || kind === 'text';
}

/**
 * 展示分派：`.diff/.patch` 或 `language=diff|patch` 复用 diff renderer。
 * 只改前端读取面，不改变后端默认 preview 派生。
 */
export function resolveArtifactPreviewDescriptor(
  descriptor?: ArtifactPreviewDescriptorWithParams | ArtifactPreviewDescriptor | null,
  fileName?: string | null,
): ArtifactPreviewDescriptorWithParams | undefined {
  if (!descriptor) return undefined;
  const withParams = descriptor as ArtifactPreviewDescriptorWithParams;
  if (withParams.kind === 'diff' || !previewUsesDiffRenderer(withParams, fileName)) return withParams;
  return { ...withParams, kind: 'diff' };
}

export const artifactRendererRegistry = new ArtifactRendererRegistry<ArtifactRendererComponent>()
  .register({ kind: 'markdown', schemaVersion: 'v1' }, MarkdownArtifactRenderer)
  .register({ kind: 'html', schemaVersion: 'v1' }, SandboxedHtmlArtifactRenderer)
  .register({ kind: 'html-slides', schemaVersion: 'v1' }, SandboxedHtmlArtifactRenderer)
  .register({ kind: 'image', schemaVersion: 'v1' }, ImageArtifactRenderer)
  .register({ kind: 'pdf', schemaVersion: 'v1' }, LazyPdfArtifactRenderer)
  .register({ kind: 'docx', schemaVersion: 'v1' }, DocxArtifactRenderer)
  .register({ kind: 'spreadsheet', schemaVersion: 'v1' }, SpreadsheetArtifactRenderer)
  .register({ kind: 'text', schemaVersion: 'v1' }, withSuspense(CodeArtifactRenderer, '正在加载文本预览…'))
  .register({ kind: 'pptx', schemaVersion: 'v1' }, PptxArtifactRenderer, { chrome: 'viewport' })
  .register({ kind: 'legacy-doc', schemaVersion: 'v1' }, LegacyDocArtifactRenderer)
  .register({ kind: 'svg', schemaVersion: 'v1' }, withSuspense(SvgArtifactRenderer, '正在加载 SVG 预览…'))
  .register({ kind: 'video', schemaVersion: 'v1' }, withSuspense(MediaArtifactRenderer, '正在加载视频预览…'))
  .register({ kind: 'audio', schemaVersion: 'v1' }, withSuspense(MediaArtifactRenderer, '正在加载音频预览…'))
  .register({ kind: 'json', schemaVersion: 'v1' }, withSuspense(JsonArtifactRenderer, '正在加载 JSON 预览…'))
  .register({ kind: 'code', schemaVersion: 'v1' }, withSuspense(CodeArtifactRenderer, '正在加载代码预览…'))
  .register({ kind: 'diff', schemaVersion: 'v1' }, withSuspense(DiffArtifactRenderer, '正在加载 diff 预览…'))
  .register({ kind: 'model3d', schemaVersion: 'v1' }, withSuspense(Model3dArtifactRenderer, '正在加载 3D 预览…'));
