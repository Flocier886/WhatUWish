import { Braces, CircleAlert, Info } from 'lucide-react';
import type { RuntimeEvent, ToolProgressPayload, ToolResultPayload } from '@/domain/runtime/types';
import { presentDeepSearchProgress } from '@/features/deepsearch/presentation';
import { EmptyState } from '@/components/shared/EmptyState';
import { SafeMarkdown } from '@/components/shared/SafeMarkdown';

function toolResultDetails(event: RuntimeEvent) {
  const payload = event.payload as ToolResultPayload;
  return <><dl className="detail-facts"><div><dt>工具</dt><dd>{payload.toolName}</dd></div><div><dt>状态</dt><dd>{payload.status}</dd></div><div><dt>调用 ID</dt><dd className="mono">{payload.toolInvocationId}</dd></div>{payload.parentLlmInvocationId && <div><dt>父 LLM</dt><dd className="mono">{payload.parentLlmInvocationId}</dd></div>}</dl>{payload.argumentsSummary && <section><h4>参数摘要</h4><pre>{payload.argumentsSummary}</pre></section>}<section><h4>Observation</h4><SafeMarkdown content={payload.observation} /></section>{payload.errorMessage && <p className="detail-error">{payload.errorMessage}</p>}</>;
}

function toolProgressDetails(event: RuntimeEvent) {
  const payload = event.payload as ToolProgressPayload;
  const presentation = presentDeepSearchProgress(payload);
  return <><dl className="detail-facts"><div><dt>阶段</dt><dd>{payload.stage}</dd></div><div><dt>状态</dt><dd>{payload.status}</dd></div><div><dt>调用 ID</dt><dd className="mono">{payload.toolInvocationId}</dd></div></dl><section><h4>{presentation.label}</h4><p>{presentation.summary}</p>{presentation.details.length > 0 && <dl className="detail-facts">{presentation.details.map((item) => <div key={`${item.label}-${item.value}`}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>}</section></>;
}

function payloadDetails(event: RuntimeEvent) {
  if (event.eventType === 'TOOL_RESULT') return toolResultDetails(event);
  if (event.eventType === 'TOOL_PROGRESS') return toolProgressDetails(event);
  if (event.eventType === 'LLM_RESPONSE') {
    const payload = event.payload as { model?: string; scene?: string; stepNo?: number; text: string; llmInvocationId: string };
    return <><dl className="detail-facts"><div><dt>模型</dt><dd>{payload.model ?? '未提供'}</dd></div><div><dt>场景</dt><dd>{payload.scene ?? '未提供'}</dd></div><div><dt>步骤</dt><dd>{payload.stepNo ?? '未提供'}</dd></div><div><dt>调用 ID</dt><dd className="mono">{payload.llmInvocationId}</dd></div></dl><section><h4>响应</h4><SafeMarkdown content={payload.text} /></section></>;
  }
  return <section><h4>受控事件数据</h4><p>此类事件没有可展开的受控详情。</p></section>;
}

export function EventDetailPanel({ event }: { event?: RuntimeEvent }) {
  if (!event) return <aside className="event-detail" aria-label="事件详情"><EmptyState title="选择一个运行事件" description="展开或选择时间线节点后，可在这里检查 observation、受控参数摘要和关联标识。" /></aside>;
  return <aside className="event-detail" aria-label="事件详情"><div className="panel-heading"><div><span className="eyebrow"><Braces size={13} /> EVENT DETAIL</span><h2>事件 #{event.sequence}</h2></div><span className="detail-time"><Info size={13} />{new Date(event.occurredAt).toLocaleTimeString('zh-CN')}</span></div>{payloadDetails(event)}<footer><CircleAlert size={13} /> 仅展示结构化、受控的运行数据。</footer></aside>;
}
