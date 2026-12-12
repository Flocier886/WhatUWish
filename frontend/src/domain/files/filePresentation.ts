import {
  AlignLeft, Box, Braces, FileCode2, FileSpreadsheet, FileText, FileVideo, Image as ImageIcon,
  Music, type LucideIcon,
} from 'lucide-react';
import { createElement } from 'react';

/**
 * 会话输入文件的展示类型。受控 preview.kind 优先，MIME 只做兜底；
 * 未知类型落到 text/neutral，避免按扩展名猜类型。
 */
export type ConversationFileKind = 'markdown' | 'html' | 'image' | 'svg' | 'pdf' | 'docx' | 'pptx'
  | 'legacy-doc' | 'spreadsheet' | 'json' | 'code' | 'video' | 'audio' | 'model3d' | 'text';
export type FileKindTone = 'neutral' | 'brand' | 'danger' | 'success';

export interface FileKindPresentation {
  kind: ConversationFileKind;
  label: string;
  tone: FileKindTone;
  icon: LucideIcon;
}

/** 只要求展示所需字段，便于纯函数测试与两个文件列表复用。 */
export interface ConversationFileKindSource {
  preview?: { kind: string } | null;
  mimeType?: string | null;
}

const presentations: Record<ConversationFileKind, FileKindPresentation> = {
  markdown: { kind: 'markdown', label: 'Markdown', tone: 'neutral', icon: FileText },
  html: { kind: 'html', label: 'HTML', tone: 'brand', icon: FileCode2 },
  image: { kind: 'image', label: '图片', tone: 'neutral', icon: ImageIcon },
  pdf: { kind: 'pdf', label: 'PDF', tone: 'danger', icon: FileText },
  docx: { kind: 'docx', label: 'DOCX', tone: 'neutral', icon: FileText },
  pptx: { kind: 'pptx', label: 'PPTX', tone: 'neutral', icon: FileText },
  'legacy-doc': { kind: 'legacy-doc', label: 'Word', tone: 'neutral', icon: FileText },
  spreadsheet: { kind: 'spreadsheet', label: '表格', tone: 'success', icon: FileSpreadsheet },
  svg: { kind: 'svg', label: 'SVG', tone: 'brand', icon: ImageIcon },
  json: { kind: 'json', label: 'JSON', tone: 'neutral', icon: Braces },
  code: { kind: 'code', label: '代码', tone: 'neutral', icon: FileCode2 },
  video: { kind: 'video', label: '视频', tone: 'brand', icon: FileVideo },
  audio: { kind: 'audio', label: '音频', tone: 'brand', icon: Music },
  model3d: { kind: 'model3d', label: '3D 模型', tone: 'success', icon: Box },
  text: { kind: 'text', label: '文本', tone: 'neutral', icon: AlignLeft },
};

const kindByPreview: Record<string, ConversationFileKind> = {
  markdown: 'markdown',
  html: 'html',
  'html-slides': 'html',
  image: 'image',
  svg: 'svg',
  pdf: 'pdf',
  docx: 'docx',
  pptx: 'pptx',
  'legacy-doc': 'legacy-doc',
  spreadsheet: 'spreadsheet',
  json: 'json',
  code: 'code',
  video: 'video',
  audio: 'audio',
  model3d: 'model3d',
  text: 'text',
};

/**
 * 文件展示类型：preview.kind 是服务端受控合同，优先于 MIME；
 * 两者都缺失或无法识别时落 text，不按文件名/扩展名猜测。
 */
export function conversationFileKind(file: ConversationFileKindSource): ConversationFileKind {
  const byPreview = file.preview?.kind ? kindByPreview[file.preview.kind] : undefined;
  if (byPreview) return byPreview;

  const mime = (file.mimeType ?? '').toLowerCase();
  if (mime === 'image/svg+xml') return 'svg';
  if (mime.startsWith('image/')) return 'image';
  if (mime === 'application/pdf') return 'pdf';
  if (mime.includes('presentationml') || mime === 'application/vnd.ms-powerpoint') return 'pptx';
  if (mime === 'application/msword') return 'legacy-doc';
  if (mime.includes('wordprocessingml')) return 'docx';
  if (mime.includes('spreadsheetml') || mime.includes('ms-excel')
    || mime === 'text/csv' || mime === 'text/tab-separated-values') return 'spreadsheet';
  if (mime === 'application/json' || mime === 'text/json') return 'json';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('model/gltf')) return 'model3d';
  if (mime === 'text/html') return 'html';
  if (mime === 'text/markdown' || mime === 'text/x-markdown') return 'markdown';
  return 'text';
}

export function conversationFilePresentation(file: ConversationFileKindSource): FileKindPresentation {
  return presentations[conversationFileKind(file)];
}

export interface FileKindIconProps {
  file: ConversationFileKindSource;
  size?: number;
  className?: string;
}

/** 纯装饰图标：可访问名称来自同行的可见文件名/类型文本。 */
export function FileKindIcon({ file, size = 16, className }: FileKindIconProps) {
  const { icon: Icon } = conversationFilePresentation(file);
  return createElement(Icon, { size, className, 'aria-hidden': true });
}
