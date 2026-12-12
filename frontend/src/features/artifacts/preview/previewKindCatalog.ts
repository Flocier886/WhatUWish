import type { ArtifactPreviewDescriptor } from '@/domain/runtime/types';

/** domain 合同暂未带 params；这里只在读取端做受控扩展，不修改共享 DTO。 */
export type ArtifactPreviewDescriptorWithParams = ArtifactPreviewDescriptor & {
  params?: Record<string, unknown> | null;
};

/**
 * T-20261212-134：受控预览 kind 的前端元数据。
 *
 * 只按后端声明的 `preview.kind` 读取，**不按文件名/扩展名猜类型**。
 * `maxBytes` 与 T-20261212-135 产品口径一致：超限时不发起整块预览请求，
 * 只给下载态；上限不限制下载。
 */
export type PreviewFamily =
  | 'document'
  | 'image'
  | 'svg'
  | 'video'
  | 'audio'
  | 'json'
  | 'code'
  | 'diff'
  | 'model3d'
  | 'table'
  | 'binary'
  | 'unknown';

export interface PreviewKindMeta {
  kind: string;
  family: PreviewFamily;
  label: string;
  /** 预览上限；undefined 表示由后端策略自行决定，前端不额外拦截。 */
  maxBytes?: number;
  /** 文本内容可切换“预览/源码”。 */
  sourceCapable: boolean;
  /** 可缩放/适应宽度（图片、SVG）。 */
  zoomable: boolean;
}

const metaByKind: Record<string, PreviewKindMeta> = {
  markdown: { kind: 'markdown', family: 'document', label: 'Markdown', sourceCapable: true, zoomable: false },
  html: { kind: 'html', family: 'document', label: 'HTML', sourceCapable: true, zoomable: false },
  'html-slides': { kind: 'html-slides', family: 'document', label: 'HTML 演示', sourceCapable: true, zoomable: false },
  image: { kind: 'image', family: 'image', label: '图片', sourceCapable: false, zoomable: true },
  pdf: { kind: 'pdf', family: 'document', label: 'PDF', sourceCapable: false, zoomable: false },
  docx: { kind: 'docx', family: 'document', label: 'Word 文档', sourceCapable: false, zoomable: false },
  'legacy-doc': { kind: 'legacy-doc', family: 'document', label: 'Word 文档', sourceCapable: false, zoomable: false },
  pptx: { kind: 'pptx', family: 'document', label: '演示文稿', sourceCapable: false, zoomable: false },
  spreadsheet: { kind: 'spreadsheet', family: 'table', label: '表格', sourceCapable: true, zoomable: false },
  text: { kind: 'text', family: 'binary', label: '文本', sourceCapable: true, zoomable: false },
  svg: { kind: 'svg', family: 'svg', label: 'SVG 图形', maxBytes: 5 * 1024 * 1024, sourceCapable: true, zoomable: true },
  video: { kind: 'video', family: 'video', label: '视频', maxBytes: 64 * 1024 * 1024, sourceCapable: false, zoomable: false },
  audio: { kind: 'audio', family: 'audio', label: '音频', maxBytes: 32 * 1024 * 1024, sourceCapable: false, zoomable: false },
  json: { kind: 'json', family: 'json', label: 'JSON', maxBytes: 2 * 1024 * 1024, sourceCapable: true, zoomable: false },
  code: { kind: 'code', family: 'code', label: '代码', maxBytes: 512 * 1024, sourceCapable: true, zoomable: false },
  diff: { kind: 'diff', family: 'diff', label: 'Diff', maxBytes: 1024 * 1024, sourceCapable: true, zoomable: false },
  model3d: { kind: 'model3d', family: 'model3d', label: '3D 模型', maxBytes: 32 * 1024 * 1024, sourceCapable: false, zoomable: false },
};

const unknownMeta: PreviewKindMeta = {
  kind: 'unknown',
  family: 'unknown',
  label: '未知类型',
  sourceCapable: false,
  zoomable: false,
};

export function previewKindMeta(kind?: string | null): PreviewKindMeta {
  if (!kind) return unknownMeta;
  return metaByKind[kind] ?? { ...unknownMeta, kind };
}

export function previewKindSupportsSource(kind?: string | null): boolean {
  return previewKindMeta(kind).sourceCapable;
}

export interface PreviewOversizeResult {
  oversize: boolean;
  limit?: number;
}

/** 只用受控 kind + 已登记大小判断；缺大小不拦截。 */
export function previewOversize(kind: string | null | undefined, size?: number): PreviewOversizeResult {
  const limit = previewKindMeta(kind).maxBytes;
  if (limit === undefined || size === undefined || !Number.isFinite(size)) return { oversize: false };
  return { oversize: size > limit, limit };
}

/** code kind 的语言只读受控 `params.language`，其余一律视为纯文本。 */
export function previewCodeLanguage(descriptor?: ArtifactPreviewDescriptorWithParams | null): string {
  const language = descriptor?.params?.language;
  return typeof language === 'string' ? language.trim().toLowerCase() : '';
}

/**
 * T-20261212-140：`.diff/.patch`、受控 `language=diff|patch` 或显式 diff kind
 * 交给 diff renderer；只在读取端做展示分派，不改后端默认派生。
 */
export function previewUsesDiffRenderer(
  descriptor?: ArtifactPreviewDescriptorWithParams | null,
  fileName?: string | null,
): boolean {
  if (!descriptor) return false;
  if (descriptor.kind === 'diff') return true;
  if (descriptor.kind !== 'code' && descriptor.kind !== 'text') return false;
  const language = previewCodeLanguage(descriptor);
  if (language === 'diff' || language === 'patch') return true;
  const name = (fileName ?? '').trim().toLowerCase();
  return name.endsWith('.diff') || name.endsWith('.patch');
}

/** 受控 facet：只看 preview.kind，不看扩展名。 */
export type ArtifactFacet = 'image' | 'document' | 'table' | 'web' | 'code' | 'media' | 'model3d' | 'other';

const facetByKind: Record<string, ArtifactFacet> = {
  image: 'image',
  svg: 'image',
  markdown: 'document',
  pdf: 'document',
  docx: 'document',
  'legacy-doc': 'document',
  pptx: 'document',
  spreadsheet: 'table',
  html: 'web',
  'html-slides': 'web',
  code: 'code',
  diff: 'code',
  video: 'media',
  audio: 'media',
  model3d: 'model3d',
  text: 'other',
};

export function artifactFacet(kind?: string | null): ArtifactFacet {
  return (kind && facetByKind[kind]) || 'other';
}

export function formatByteSize(size?: number | null): string | undefined {
  if (size === undefined || size === null || !Number.isFinite(size) || size < 0) return undefined;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}
