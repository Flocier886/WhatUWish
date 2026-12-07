import type { ArtifactReference } from '@/domain/runtime/types';
import type { ArtifactViewV1 } from '../view/ArtifactView';

export const WORKBENCH_SOURCE_NAME = 'image_generation_workbench';

/** 后端摘要会带“工作区生成文件：outputs/…”；库页与主对话都不得显示内部路径。 */
export function humanArtifactSummary(value?: string | null): string | undefined {
  if (!value) return undefined;
  const cleaned = value
    .replace(/工作区生成文件\s*[:：]\s*[^\s，。；;]*/g, ' ')
    .replace(/(?:^|[\s(（/])(?:[A-Za-z]:[\\/]|[\\/])?(?:outputs|workspace|mnt|tmp|Users|home)[\\/][^\s，。；)）]*/g, ' ')
    .replace(/[，,]\s*。/g, '。')
    .replace(/[，,]\s*[，,]+/g, '，')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  return cleaned || undefined;
}

export function formatArtifactSize(size?: number | null): string {
  if (typeof size !== 'number' || !Number.isFinite(size) || size < 0) return '';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  if (size < 1024 * 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
  return `${(size / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

export function formatArtifactTime(value?: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
}

export function artifactTypeLabel(artifactType?: string | null, previewKind?: string | null): string {
  const type = (artifactType ?? '').toLowerCase();
  const kind = (previewKind ?? '').toLowerCase();
  if (type === 'report' || type === 'deep_search_report' || kind === 'markdown') return '报告';
  if (type === 'table' || type === 'spreadsheet' || kind === 'spreadsheet') return '表格';
  if (type === 'image' || kind === 'image') return '图片';
  if (type === 'web_page' || type === 'html' || type === 'html-slides' || kind === 'html' || kind === 'html-slides') return '网页';
  if (type === 'text' || type === 'code' || kind === 'text') return '代码';
  if (type === 'docx' || kind === 'docx') return '文档';
  if (type === 'pdf' || kind === 'pdf') return 'PDF';
  if (type === 'file') return '文件';
  return artifactType?.trim() || '产物';
}

/** 工作台产物没有 Run；其 runId 是图片执行 ID，不能走 run 作用域预览/下载。 */
export function isWorkbenchArtifact(item: ArtifactViewV1): boolean {
  return item.provenance?.sourceName === WORKBENCH_SOURCE_NAME;
}

/**
 * T-08c §12.4：产物行只显示后端给的 Run 任务/用户消息（provenance.sourceName）。
 * 缺失时显示“本会话产物”，不得回退到会话首条消息或当前会话标题。
 */
export function artifactRunSourceLabel(provenance?: { sourceName?: string | null; runTask?: string | null } | null): string {
  const task = provenance?.runTask?.trim();
  if (task) return task;
  const source = provenance?.sourceName?.trim();
  if (!source) return '本会话产物';
  if (source === WORKBENCH_SOURCE_NAME) return '图片生成工作台';
  // 旧/实时投影里的 sourceName 可能是工具名（如 workspace_register），不是 Run 任务；
  // 这种工程标识不能当用户可读来源，按缺失处理。
  if (/^[a-z][a-z0-9_]*$/i.test(source)) return '本会话产物';
  return source;
}

export function artifactSourcePath(item: ArtifactViewV1): string | undefined {
  if (isWorkbenchArtifact(item)) return '/images';
  if (item.sessionId && item.runId) return `/c/${encodeURIComponent(item.sessionId)}/runs/${encodeURIComponent(item.runId)}`;
  if (item.sessionId) return `/c/${encodeURIComponent(item.sessionId)}`;
  return undefined;
}

export function sessionName(sessionId: string | null | undefined, titles: Record<string, string>): string {
  if (!sessionId) return '来源会话未知';
  return titles[sessionId]?.trim() || '会话';
}

/** 预览组件沿用既有 ArtifactReference；只映射公开字段，不读取或构造存储定位。 */
export function toArtifactReference(item: ArtifactViewV1): ArtifactReference {
  const match = item;
  return {
    artifactId: match.artifactId,
    runId: match.runId ?? undefined,
    reference: match.reference ?? match.artifactId,
    name: match.name,
    artifactType: match.artifactType ?? 'artifact',
    mimeType: match.mimeType ?? undefined,
    size: match.size ?? undefined,
    summary: humanArtifactSummary(match.summary),
    visibility: match.visibility ?? 'VISIBLE',
    accessState: match.access?.state,
    previewSupported: Boolean(match.capabilities?.preview),
    downloadSupported: Boolean(match.capabilities?.download),
    preview: match.preview ?? undefined,
    view: match,
  };
}
