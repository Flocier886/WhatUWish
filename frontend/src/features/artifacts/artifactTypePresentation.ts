import {
  AlignLeft, Box, Braces, FileCode2, FileDiff, FileSpreadsheet, FileText, FileVideo,
  Image as ImageIcon, Music, Presentation as PresentationIcon,
  type LucideIcon,
} from 'lucide-react';

/**
 * 预览家族展示身份：原有 7 个 renderer 组件 / 8 个 kind，
 * 加 T-134 的 svg/video/audio/json/code/model3d，以及 T-171 的 pptx/legacy-doc。
 * 只用于图标/语义色/源码能力；renderer 仍由 artifactRendererRegistry 按 preview 解析。
 */
export type ArtifactVisualKind = 'markdown' | 'html' | 'image' | 'pdf' | 'docx' | 'spreadsheet' | 'text'
  | 'svg' | 'video' | 'audio' | 'json' | 'code' | 'diff' | 'model3d' | 'pptx' | 'legacy-doc';
export type ArtifactTone = 'neutral' | 'brand' | 'danger' | 'success';

export interface ArtifactTypePresentation {
  kind: ArtifactVisualKind;
  label: string;
  icon: LucideIcon;
  tone: ArtifactTone;
  /** 文本类：可复用内容 API 的 raw 文本切换“预览/源码”。 */
  sourceCapable: boolean;
}

const presentations: Record<ArtifactVisualKind, ArtifactTypePresentation> = {
  markdown: { kind: 'markdown', label: 'Markdown', icon: FileText, tone: 'neutral', sourceCapable: true },
  html: { kind: 'html', label: 'HTML', icon: FileCode2, tone: 'brand', sourceCapable: true },
  image: { kind: 'image', label: 'Image', icon: ImageIcon, tone: 'neutral', sourceCapable: false },
  pdf: { kind: 'pdf', label: 'PDF', icon: FileText, tone: 'danger', sourceCapable: false },
  docx: { kind: 'docx', label: 'DOCX', icon: FileText, tone: 'neutral', sourceCapable: false },
  pptx: { kind: 'pptx', label: 'PPTX', icon: PresentationIcon, tone: 'neutral', sourceCapable: false },
  'legacy-doc': { kind: 'legacy-doc', label: 'Word', icon: FileText, tone: 'neutral', sourceCapable: false },
  spreadsheet: { kind: 'spreadsheet', label: 'Spreadsheet', icon: FileSpreadsheet, tone: 'success', sourceCapable: true },
  text: { kind: 'text', label: 'Text', icon: AlignLeft, tone: 'neutral', sourceCapable: true },
  svg: { kind: 'svg', label: 'SVG', icon: ImageIcon, tone: 'brand', sourceCapable: true },
  video: { kind: 'video', label: '视频', icon: FileVideo, tone: 'brand', sourceCapable: false },
  audio: { kind: 'audio', label: '音频', icon: Music, tone: 'brand', sourceCapable: false },
  json: { kind: 'json', label: 'JSON', icon: Braces, tone: 'neutral', sourceCapable: true },
  code: { kind: 'code', label: '代码', icon: FileCode2, tone: 'neutral', sourceCapable: true },
  diff: { kind: 'diff', label: 'Diff', icon: FileDiff, tone: 'neutral', sourceCapable: true },
  model3d: { kind: 'model3d', label: '3D 模型', icon: Box, tone: 'success', sourceCapable: false },
};

const kindByPreview: Record<string, ArtifactVisualKind> = {
  markdown: 'markdown',
  html: 'html',
  'html-slides': 'html',
  image: 'image',
  pdf: 'pdf',
  docx: 'docx',
  'legacy-doc': 'legacy-doc',
  pptx: 'pptx',
  spreadsheet: 'spreadsheet',
  text: 'text',
  svg: 'svg',
  video: 'video',
  audio: 'audio',
  json: 'json',
  code: 'code',
  diff: 'diff',
  model3d: 'model3d',
};

export interface ArtifactTypeInput {
  preview?: { kind: string } | null;
  mimeType?: string | null;
}

/**
 * 展示类型优先取受控 preview.kind（含 pptx/legacy-doc 的独立身份）；只有缺失时才用 MIME 兜底图标，
 * 不参与 renderer 解析。未知 MIME 落文本中性态。
 */
export function artifactVisualKind(input: ArtifactTypeInput): ArtifactVisualKind {
  const byPreview = input.preview?.kind ? kindByPreview[input.preview.kind] : undefined;
  if (byPreview) return byPreview;
  const mime = (input.mimeType ?? '').toLowerCase();
  if (mime === 'image/svg+xml') return 'svg';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime === 'application/json' || mime === 'text/json') return 'json';
  if (mime.startsWith('model/gltf')) return 'model3d';
  if (mime === 'application/pdf') return 'pdf';
  if (mime.includes('presentationml') || mime.includes('ms-powerpoint')) return 'pptx';
  if (mime === 'application/msword') return 'legacy-doc';
  if (mime.includes('wordprocessingml')) return 'docx';
  if (mime.includes('spreadsheetml') || mime.includes('ms-excel')
    || mime === 'text/csv' || mime === 'text/tab-separated-values') return 'spreadsheet';
  if (mime === 'text/html') return 'html';
  if (mime === 'text/markdown' || mime === 'text/x-markdown') return 'markdown';
  if (mime === 'text/x-diff' || mime === 'text/x-patch' || mime === 'application/x-patch') return 'diff';
  return 'text';
}

export function artifactTypePresentation(input: ArtifactTypeInput): ArtifactTypePresentation {
  return presentations[artifactVisualKind(input)];
}
