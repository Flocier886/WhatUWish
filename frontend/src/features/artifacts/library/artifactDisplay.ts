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
  if (type === 'image' || kind === 'image' || kind === 'svg') return '图片';
  if (type === 'web_page' || type === 'html' || type === 'html-slides' || kind === 'html' || kind === 'html-slides') return '网页';
  if (type === 'code' || kind === 'code') return '代码';
  if (kind === 'pptx' || type === 'pptx') return '演示文稿';
  if (kind === 'legacy-doc') return 'Word 文档';
  if (type === 'docx' || kind === 'docx') return '文档';
  if (type === 'pdf' || kind === 'pdf') return 'PDF';
  if (kind === 'json') return 'JSON';
  if (kind === 'video' || kind === 'audio') return '媒体';
  if (kind === 'model3d') return '3D 模型';
  if (type === 'text' || kind === 'text') return '文本';
  if (type === 'file') return '文件';
  return artifactType?.trim() || '产物';
}

/** 工作台产物没有 Run；其 runId 是图片执行 ID，不能走 run 作用域预览/下载。 */
export function isWorkbenchArtifact(item: ArtifactViewV1): boolean {
  return item.provenance?.sourceName === WORKBENCH_SOURCE_NAME;
}

/**
 * T-20261210-89 V-02：库页来源只使用 sourceName 的人话映射。
 * 绝不把 runTask（原始 prompt，可能含换行/长文本）当来源；缺失或未知回退“本次运行”。
 */
export function artifactRunSourceLabel(provenance?: { sourceName?: string | null; runTask?: string | null } | null): string {
  const source = provenance?.sourceName?.trim();
  if (!source) return '本次运行';
  if (source === WORKBENCH_SOURCE_NAME) return '图片生成工作台';
  const label = artifactSourceNameLabels[source];
  if (label) return label;
  // 机器标识/内部 ID 不能当用户可读来源；可读文本（如旧数据里的中文来源）保留。
  if (MACHINE_IDENTIFIER.test(source) || INTERNAL_SOURCE_ID.test(source) || UUID_LABEL.test(source)) return '本次运行';
  return source;
}

const MACHINE_IDENTIFIER = /^[a-z][a-z0-9_]*$/;
/** run-/session-/call-/tool- 等内部 ID 不能作为用户来源。 */
const INTERNAL_SOURCE_ID = /^(?:run|session|call|tool|artifact|llm|invocation|req|request|agent)[-_][\w-]+$/i;
const UUID_LABEL = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const artifactSourceNameLabels: Record<string, string> = {
  deep_search_tool: '深度研究',
  report_tool: '生成报告',
  image_generation_tool: '生成图片',
  workspace_register: '工作区文件',
  workspace_write: '工作区文件',
  code_execution: '代码执行',
  python_tool: '工具产物',
  python_artifact: '工具产物',
  bash: '命令执行',
};

const artifactSourceTypeLabels: Record<string, string> = {
  tool_output: '工具产出',
  python_artifact: '工具产物',
  code_execution: '代码执行',
  workspace_write: '工作区',
  workspace_register: '工作区',
  deep_search: '深度研究',
  image_generation: '图片生成',
};

/**
 * 查看器“来源”：把后端工具机器标识翻成人话；未知机器标识回退“本会话产物”，
 * 绝不把 `deep_search_tool` 这类内部名称直接展示给用户。
 */
export function artifactProvenanceSourceLabel(sourceName?: string | null): string | undefined {
  const name = sourceName?.trim();
  if (!name) return undefined;
  const label = artifactSourceNameLabels[name];
  if (label) return label;
  if (name === WORKBENCH_SOURCE_NAME) return '图片生成工作台';
  if (MACHINE_IDENTIFIER.test(name)) return '本会话产物';
  return name;
}

/**
 * 查看器“来源类型”：只展示已知映射；未知机器标识返回 undefined 让调用方整行省略。
 */
export function artifactProvenanceSourceTypeLabel(sourceType?: string | null): string | undefined {
  const type = sourceType?.trim();
  if (!type) return undefined;
  const label = artifactSourceTypeLabels[type];
  if (label) return label;
  if (MACHINE_IDENTIFIER.test(type)) return undefined;
  return type;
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
