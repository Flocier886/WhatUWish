import type { ConversationFile } from '@/gateways/ConversationFileApi';

export interface ConversationFileGroup {
  sessionId: string;
  files: ConversationFile[];
  latestAt: string;
}

export function formatFileSize(size: number): string {
  if (!Number.isFinite(size) || size < 0) return '大小未知';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  if (size < 1024 * 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
  return `${(size / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

export function formatFileTime(value?: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
}

export function filePreviewLabel(file: ConversationFile): string {
  const kind = file.preview?.kind?.toLowerCase();
  if (kind === 'image') return '图片';
  if (kind === 'pdf') return 'PDF';
  if (kind === 'docx') return '文档';
  if (kind === 'spreadsheet') return '表格';
  if (kind === 'html') return '网页';
  if (kind === 'markdown') return 'Markdown';
  if (kind === 'text') return '文本';
  return file.mimeType || '文件';
}

/** 组按最近上传倒序；组内同样倒序，与服务端 (created_at DESC, file_id DESC) 一致。 */
export function groupFilesBySession(files: ConversationFile[]): ConversationFileGroup[] {
  const groups = new Map<string, ConversationFile[]>();
  files.forEach((file) => {
    const list = groups.get(file.sessionId);
    if (list) list.push(file);
    else groups.set(file.sessionId, [file]);
  });
  return Array.from(groups, ([sessionId, group]) => {
    const sorted = [...group].sort((left, right) => right.createdAt.localeCompare(left.createdAt));
    return { sessionId, files: sorted, latestAt: sorted[0]?.createdAt ?? '' };
  }).sort((left, right) => right.latestAt.localeCompare(left.latestAt));
}

export function fileSessionName(sessionId: string, titles: Record<string, string>): string {
  return titles[sessionId]?.trim() || '会话';
}

/** 上传成功后判断文件是否属于当前视图；与服务端 sessionId + q(display_name) 筛选一致。 */
export function fileMatchesLibraryFilters(
  file: ConversationFile,
  filters: { sessionId?: string; q?: string },
): boolean {
  const sessionId = filters.sessionId?.trim();
  if (sessionId && file.sessionId !== sessionId) return false;
  const q = filters.q?.trim().toLowerCase();
  if (q && !file.name.toLowerCase().includes(q)) return false;
  return true;
}

export function saveFileBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
