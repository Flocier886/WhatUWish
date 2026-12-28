import { createElement, lazy, Suspense, type ComponentType, type ReactNode } from 'react';
import type { ArtifactPreviewDescriptor } from '@/domain/runtime/types';
import { previewUsesDiffRenderer, type ArtifactPreviewDescriptorWithParams } from '../preview/previewKindCatalog';
import { ArtifactRendererRegistry } from './ArtifactRendererRegistry';
import type { ArtifactRendererProps } from './MarkdownArtifactRenderer';
import type { HtmlPickerMountOptions } from './SandboxedHtmlArtifactRenderer';
import { ImageArtifactRenderer } from './ImageArtifactRenderer';
import { DocxArtifactRenderer } from './DocxArtifactRenderer';
import { LegacyDocArtifactRenderer } from './legacy-doc/LegacyDocArtifactRenderer';
import fallbackStyles from './PdfPreviewFallback.module.css';

// T-20261216-257：重 renderer 外壳按需装载。此前 html/pptx/spreadsheet 的外壳、
// picker bootstrap 脚本与 Markdown（react-markdown/remark/rehype）会经 registry
// 进入对话/首页静态闭包；正文数据与接口均不变。
const PdfArtifactRenderer = lazy(() => import('./PdfArtifactRenderer')
  .then((module) => ({ default: module.PdfArtifactRenderer })));
const MarkdownArtifactRenderer = lazy(() => import('./MarkdownArtifactRenderer')
  .then((module) => ({ default: module.MarkdownArtifactRenderer })));
const SandboxedHtmlArtifactRenderer = lazy(() => import('./SandboxedHtmlArtifactRenderer')
  .then((module) => ({ default: module.SandboxedHtmlArtifactRenderer })));
const SlidesArtifactRenderer = lazy(() => import('./SlidesArtifactRenderer')
  .then((module) => ({ default: module.SlidesArtifactRenderer })));
const SpreadsheetArtifactRenderer = lazy(() => import('./SpreadsheetArtifactRenderer')
  .then((module) => ({ default: module.SpreadsheetArtifactRenderer })));
const PptxArtifactRenderer = lazy(() => import('./pptx/PptxArtifactRenderer')
  .then((module) => ({ default: module.PptxArtifactRenderer })));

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

type ArtifactRendererComponentProps = ArtifactRendererProps & { picker?: HtmlPickerMountOptions };

function withSuspense(component: ComponentType<ArtifactRendererComponentProps>, label: string): ArtifactRendererComponent {
  return function LazyArtifactRenderer(props: ArtifactRendererComponentProps): ReactNode {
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

const LazyMarkdownArtifactRenderer = withSuspense(MarkdownArtifactRenderer, '正在加载 Markdown 预览…');
const LazyHtmlArtifactRenderer = withSuspense(SandboxedHtmlArtifactRenderer, '正在加载 HTML 预览…');
const LazySlidesArtifactRenderer = withSuspense(SlidesArtifactRenderer, '正在加载演示预览…');
const LazySpreadsheetArtifactRenderer = withSuspense(SpreadsheetArtifactRenderer, '正在加载表格预览…');
const LazyPptxArtifactRenderer = withSuspense(PptxArtifactRenderer, '正在加载演示文稿预览…');

export const artifactRendererRegistry = new ArtifactRendererRegistry<ArtifactRendererComponent>()
  .register({ kind: 'markdown', schemaVersion: 'v1' }, LazyMarkdownArtifactRenderer)
  .register({ kind: 'html', schemaVersion: 'v1' }, LazyHtmlArtifactRenderer)
  .register({ kind: 'html-slides', schemaVersion: 'v1' }, LazySlidesArtifactRenderer)
  .register({ kind: 'image', schemaVersion: 'v1' }, ImageArtifactRenderer)
  .register({ kind: 'pdf', schemaVersion: 'v1' }, LazyPdfArtifactRenderer)
  .register({ kind: 'docx', schemaVersion: 'v1' }, DocxArtifactRenderer)
  .register({ kind: 'spreadsheet', schemaVersion: 'v1' }, LazySpreadsheetArtifactRenderer)
  .register({ kind: 'text', schemaVersion: 'v1' }, withSuspense(CodeArtifactRenderer, '正在加载文本预览…'))
  .register({ kind: 'pptx', schemaVersion: 'v1' }, LazyPptxArtifactRenderer, { chrome: 'viewport' })
  .register({ kind: 'legacy-doc', schemaVersion: 'v1' }, LegacyDocArtifactRenderer)
  .register({ kind: 'svg', schemaVersion: 'v1' }, withSuspense(SvgArtifactRenderer, '正在加载 SVG 预览…'))
  .register({ kind: 'video', schemaVersion: 'v1' }, withSuspense(MediaArtifactRenderer, '正在加载视频预览…'))
  .register({ kind: 'audio', schemaVersion: 'v1' }, withSuspense(MediaArtifactRenderer, '正在加载音频预览…'))
  .register({ kind: 'json', schemaVersion: 'v1' }, withSuspense(JsonArtifactRenderer, '正在加载 JSON 预览…'))
  .register({ kind: 'code', schemaVersion: 'v1' }, withSuspense(CodeArtifactRenderer, '正在加载代码预览…'))
  .register({ kind: 'diff', schemaVersion: 'v1' }, withSuspense(DiffArtifactRenderer, '正在加载 diff 预览…'))
  .register({ kind: 'model3d', schemaVersion: 'v1' }, withSuspense(Model3dArtifactRenderer, '正在加载 3D 预览…'));
