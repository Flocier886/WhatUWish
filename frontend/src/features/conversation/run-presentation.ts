import type { ArtifactReference, LlmResponsePayload, RunSummary, RuntimeEvent, ToolProgressPayload, ToolResultPayload } from '@/domain/runtime/types';
import { presentDeepSearchProgress } from '@/features/deepsearch/presentation';

export type RunPhase = 'IDLE' | 'THINKING' | 'USING_TOOL' | 'SUMMARIZING' | 'COMPLETED' | 'FAILED';

export interface RunActivity {
  id: string;
  kind: 'TOOL' | 'ARTIFACT';
  label: string;
  summary: string;
  detail?: string;
  state: 'SUCCEEDED' | 'FAILED';
}

export interface RunPresentation {
  phase: RunPhase;
  statusLabel?: string;
  processCount: number;
  activities: RunActivity[];
  finalText: string;
  finalEventId?: string;
  isStreaming: boolean;
  isFinal: boolean;
}

const summaryScenes = new Set(['summary', 'final', 'result']);

function isSummaryResponse(event: RuntimeEvent): boolean {
  if (event.eventType !== 'LLM_RESPONSE') return false;
  const scene = String((event.payload as LlmResponsePayload).scene ?? '').trim().toLowerCase();
  return summaryScenes.has(scene);
}

function statusForEvent(event: RuntimeEvent | undefined, run: RunSummary): Pick<RunPresentation, 'phase' | 'statusLabel'> {
  if (run.status === 'FAILED') return { phase: 'FAILED', statusLabel: '本次运行未能完成' };
  if (run.status === 'COMPLETED') return { phase: 'COMPLETED', statusLabel: '已完成' };
  if (event && isSummaryResponse(event)) return { phase: 'SUMMARIZING', statusLabel: '正在整理最终回答' };
  if (event?.eventType === 'TOOL_RESULT') return { phase: 'USING_TOOL', statusLabel: '正在分析工具返回的信息' };
  return { phase: 'THINKING', statusLabel: '正在分析你的问题' };
}

function toolActivity(event: RuntimeEvent): RunActivity {
  const payload = event.payload as ToolResultPayload;
  const failed = payload.status === 'FAILED';
  const succeeded = !failed;
  const partial = payload.status === 'PARTIAL_SUCCESS';
  return {
    id: event.eventId,
    kind: 'TOOL',
    label: succeeded ? `${partial ? '部分完成' : '已使用'} ${payload.toolName}` : `${payload.toolName} 未能完成`,
    summary: succeeded ? payload.argumentsSummary || '已获得继续分析所需的信息' : payload.errorMessage || '这一步没有完成',
    detail: payload.observation || undefined,
    state: succeeded ? 'SUCCEEDED' : 'FAILED',
  };
}

function artifactActivity(event: RuntimeEvent): RunActivity {
  const payload = event.payload as ArtifactReference;
  return {
    id: event.eventId,
    kind: 'ARTIFACT',
    label: `已整理 ${payload.name}`,
    summary: payload.summary || '已生成可在后续任务中引用的产物',
    state: 'SUCCEEDED',
  };
}

function progressActivity(event: RuntimeEvent): RunActivity | undefined {
  const payload = event.payload as ToolProgressPayload;
  if (payload.presentationKind === 'deep_search.artifact.v1') return undefined;
  const presentation = presentDeepSearchProgress(payload);
  return {
    id: payload.runtimeEventId,
    kind: 'TOOL',
    label: presentation.label,
    summary: presentation.summary,
    detail: presentation.details.map((item) => `${item.label}: ${item.value}`).join('\n') || undefined,
    state: payload.status === 'failed' ? 'FAILED' : 'SUCCEEDED',
  };
}

/**
 * 将完整 Runtime Event 事实投影为对话展示模型。
 * 原始事件仍由 reducer 保存；这里仅决定哪些信息进入主回答、状态条和过程区。
 */
export function deriveRunPresentation(events: RuntimeEvent[], run: RunSummary): RunPresentation {
  const ordered = [...events].sort((left, right) => left.sequence - right.sequence);
  const llmResponses = ordered.filter((event) => event.eventType === 'LLM_RESPONSE');
  const summaryResponse = [...llmResponses].reverse().find(isSummaryResponse);
  const visibleResponse = summaryResponse ?? llmResponses.at(-1);
  const finalText = run.summary || String((visibleResponse?.payload as LlmResponsePayload | undefined)?.text ?? '');
  const latestProcessEvent = ordered.at(-1);
  const status = statusForEvent(summaryResponse ?? latestProcessEvent, run);

  return {
    ...status,
    processCount: run.summary
      ? llmResponses.length
      : llmResponses.filter((event) => event.eventId !== visibleResponse?.eventId).length,
    activities: ordered.flatMap((event) => {
      if (event.eventType === 'TOOL_RESULT') return [toolActivity(event)];
      if (event.eventType === 'TOOL_PROGRESS') {
        const activity = progressActivity(event);
        return activity ? [activity] : [];
      }
      if (event.eventType === 'ARTIFACT_CREATED') return [artifactActivity(event)];
      return [];
    }),
    finalText,
    finalEventId: run.summary ? undefined : visibleResponse?.eventId,
    isStreaming: Boolean(visibleResponse) && !run.summary && !run.error && !run.isHistorical,
    isFinal: Boolean(run.summary) || run.status === 'COMPLETED',
  };
}
