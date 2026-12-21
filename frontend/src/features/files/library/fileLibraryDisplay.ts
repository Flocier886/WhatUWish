import { conversationFilePresentation } from '@/domain/files/filePresentation';
import { isAppError } from '@/gateways/app-error';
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

/** V-08：统一用 filePresentation 的人类类型；绝不回退裸 MIME（如 application/pdf）。 */
export function filePreviewLabel(file: ConversationFile): string {
  return conversationFilePresentation(file).label;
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
  return titles[sessionId]?.trim() || '未命名会话';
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

/**
 * C4：文件下载失败主文案只说明结果与下一步，不暴露 “HTTP 409” 等技术细节。
 * 已知业务码映射为可读中文；未知状态/错误统一回退为可重试文案。
 */
export function fileDownloadErrorMessage(cause: unknown): string {
  if (isAppError(cause)) {
    if (cause.status === 0 || cause.code === 'NETWORK_ERROR') return '网络不可用，下载失败，请重试。';
    if (cause.status === 404 || cause.code === 'NOT_FOUND') return '文件不存在或已被移除，请刷新文件库后重试。';
    if (cause.status === 403 || cause.code === 'FORBIDDEN') return '没有权限下载这个文件。';
    if (cause.status === 413 || cause.code === 'FILE_TOO_LARGE') return '文件超过下载大小限制。';
    if (cause.status === 409 || cause.code === 'CONFLICT') return '文件暂时不可用，请刷新文件库后重试。';
    if (cause.status >= 500) return '服务暂时不可用，下载失败，请稍后重试。';
    const message = cause.message.trim();
    if (message && !/HTTP\s*\d{3}/i.test(message)) return message;
    return '下载失败，请重试。';
  }
  if (cause instanceof Error) {
    const message = cause.message.trim();
    if (message && !/HTTP\s*\d{3}/i.test(message)) return message;
  }
  return '下载失败，请重试。';
}
