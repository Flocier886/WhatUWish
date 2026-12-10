import {
  AlignLeft, FileCode2, FileSpreadsheet, FileText, Image as ImageIcon,
  type LucideIcon,
} from 'lucide-react';

/**
 * 7 个 renderer 组件 / 8 个 preview kind 的展示身份。
 * 只用于图标/语义色/源码能力；renderer 仍由 artifactRendererRegistry 按 preview 解析。
 */
export type ArtifactVisualKind = 'markdown' | 'html' | 'image' | 'pdf' | 'docx' | 'spreadsheet' | 'text';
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
  spreadsheet: { kind: 'spreadsheet', label: 'Spreadsheet', icon: FileSpreadsheet, tone: 'success', sourceCapable: true },
  text: { kind: 'text', label: 'Text', icon: AlignLeft, tone: 'neutral', sourceCapable: true },
};

const kindByPreview: Record<string, ArtifactVisualKind> = {
  markdown: 'markdown',
  html: 'html',
  'html-slides': 'html',
  image: 'image',
  pdf: 'pdf',
  docx: 'docx',
  spreadsheet: 'spreadsheet',
  text: 'text',
};

export interface ArtifactTypeInput {
  preview?: { kind: string } | null;
  mimeType?: string | null;
}

/**
 * 展示类型优先取受控 preview.kind（8 个 kind 全覆盖）；只有缺失时才用 MIME 兜底图标，
 * 不参与 renderer 解析。未知 MIME 落文本中性态。
 */
export function artifactVisualKind(input: ArtifactTypeInput): ArtifactVisualKind {
  const byPreview = input.preview?.kind ? kindByPreview[input.preview.kind] : undefined;
  if (byPreview) return byPreview;
  const mime = (input.mimeType ?? '').toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime === 'application/pdf') return 'pdf';
  if (mime === 'application/msword' || mime.includes('wordprocessingml')) return 'docx';
  if (mime.includes('spreadsheetml') || mime.includes('ms-excel')
    || mime === 'text/csv' || mime === 'text/tab-separated-values') return 'spreadsheet';
  if (mime === 'text/html') return 'html';
  if (mime === 'text/markdown' || mime === 'text/x-markdown') return 'markdown';
  return 'text';
}

export function artifactTypePresentation(input: ArtifactTypeInput): ArtifactTypePresentation {
  return presentations[artifactVisualKind(input)];
}
