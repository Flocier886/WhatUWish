import type { ToolProgressPayload } from '@/domain/runtime/types';

export interface DeepSearchPresentationView {
  label: string;
  summary: string;
  details: Array<{ label: string; value: string }>;
  unavailable?: boolean;
}

const string = (value: unknown, fallback = ''): string => typeof value === 'string' ? value : fallback;
const number = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) ? value : 0;
const records = (value: unknown): Record<string, unknown>[] => Array.isArray(value)
  ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
  : [];

function sourceSummary(data: Record<string, unknown>): string {
  const sources = records(data.sources);
  return sources.length ? `${sources.length} 条来源` : '未返回可展示的来源';
}

function unavailable(payload: ToolProgressPayload): DeepSearchPresentationView {
  return {
    label: payload.stage,
    summary: '该过程详情暂不可展示',
    details: [{ label: '阶段状态', value: payload.status }],
    unavailable: true,
  };
}

/** 仅按后端拥有的 kind/schema 解释 DeepSearch 的受控展示协议。 */
export function presentDeepSearchProgress(payload: ToolProgressPayload): DeepSearchPresentationView {
  if (payload.presentationSchemaVersion !== '1') return unavailable(payload);
  const data = payload.presentationData;
  switch (payload.presentationKind) {
    case 'deep_search.progress.v1':
      return { label: payload.stage, summary: payload.message, details: [{ label: '状态', value: payload.status }] };
    case 'deep_search.search_results.v1':
      return {
        label: '搜索完成',
        summary: sourceSummary(data),
        details: records(data.sources).map((item) => ({ label: string(item.title, '未命名来源'), value: string(item.domain) || string(item.url) })),
      };
    case 'deep_search.source_selection.v1':
      return {
        label: '已选择来源',
        summary: sourceSummary(data),
        details: records(data.sources).map((item) => ({ label: string(item.title, '未命名来源'), value: string(item.reason, '未记录选择理由') })),
      };
    case 'deep_search.fetch_results.v1':
      return {
        label: '抓取完成',
        summary: sourceSummary(data),
        details: records(data.sources).map((item) => ({ label: string(item.title, '未命名来源'), value: `${string(item.status, 'unknown')}，${number(item.contentLength)} 字符` })),
      };
    case 'deep_search.evidence_summary.v1':
      return {
        label: '证据已核验',
        summary: `累计 ${number(data.evidenceCount)} 条证据`,
        details: records(data.evidence).map((item) => ({ label: string(item.claim, '未命名论断'), value: string(item.verification, '未记录验证状态') })),
      };
    case 'deep_search.artifact.v1':
      return {
        label: '研究产物已登记',
        summary: string(data.summary, string(data.name, '产物已登记')),
        details: [{ label: '产物类型', value: string(data.artifactType, 'artifact') }],
      };
    case 'deep_search.completed.v1':
      return {
        label: '研究完成',
        summary: string(data.summary, payload.message),
        details: [{ label: '证据数量', value: String(number(data.evidenceCount)) }],
      };
    default:
      return unavailable(payload);
  }
}
