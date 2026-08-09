import { Bot, ChevronDown, CircleAlert, FileText, LoaderCircle, Sparkles, Wrench } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ArtifactReference, RunSummary, RuntimeConsoleState } from '@/domain/runtime/types';
import { SafeMarkdown } from '@/components/shared/SafeMarkdown';
import { ArtifactReferenceList } from '@/features/artifacts/ArtifactReferenceList';
import { usePresentationQueue } from './usePresentationQueue';
import { deriveRunPresentation, type RunActivity } from './run-presentation';

const welcomeSuggestions = [
  '帮我分析这次运行输出是否合理',
  '根据当前需求生成实现计划',
  '检查最近会话中的失败原因',
  '整理一份可交付的测试报告',
  '解释 Agent 调用了哪些工具',
];

function ToolActivity({ activity }: { activity: RunActivity }) {
  const [expanded, setExpanded] = useState(false);
  const Icon = activity.kind === 'TOOL' ? Wrench : FileText;
  const canExpand = Boolean(activity.detail);

  return <div className={`conversation-activity conversation-activity-${activity.kind.toLowerCase()} ${activity.state === 'FAILED' ? 'conversation-activity-failed' : ''}`}>
    <div className="activity-row">
      <span className="activity-icon"><Icon size={14} /></span>
      <span className="activity-copy"><strong>{activity.label}</strong><small>{activity.summary}</small></span>
      {canExpand && <button type="button" className="activity-expand" aria-label="展开工具详情" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
        <ChevronDown size={15} />
      </button>}
    </div>
    {expanded && activity.detail && <div className="activity-detail"><SafeMarkdown content={activity.detail} /></div>}
  </div>;
}

function ProcessTrace({ events, hiddenCount }: { events: RuntimeConsoleState['eventsByRunId'][string]; hiddenCount: number }) {
  const [open, setOpen] = useState(false);
  const processEvents = events.filter((event) => event.eventType === 'LLM_RESPONSE').slice(0, hiddenCount);
  if (hiddenCount === 0 || processEvents.length === 0) return null;

  return <div className="process-trace">
    <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
      <Sparkles size={13} /><span>已完成 {hiddenCount} 次分析与推理</span><ChevronDown size={14} />
    </button>
    {open && <div className="process-trace-content">
      {processEvents.map((event) => <div key={event.eventId}><SafeMarkdown content={String((event.payload as { text?: string }).text ?? '')} /></div>)}
    </div>}
  </div>;
}

function RunConversation({ run, state }: { run: RunSummary; state: RuntimeConsoleState }) {
  const events = useMemo(() => state.eventsByRunId[run.runId] ?? [], [run.runId, state.eventsByRunId]);
  const artifacts = useMemo<ArtifactReference[]>(() => {
    const ids = new Set<string>();
    return events.flatMap((event) => {
      if (event.eventType !== 'ARTIFACT_CREATED') return [];
      const artifactId = (event.payload as ArtifactReference).artifactId;
      const artifact = state.artifactsById[artifactId];
      if (!artifact || ids.has(artifactId)) return [];
      ids.add(artifactId);
      return [{ ...artifact, runId: run.runId }];
    });
  }, [events, run.runId, state.artifactsById]);
  const view = useMemo(() => deriveRunPresentation(events, run), [events, run]);
  const presentationEvents = view.finalEventId ? events.filter((event) => event.eventId === view.finalEventId) : [];
  const presentation = usePresentationQueue(presentationEvents, Boolean(run.summary || run.error || run.isHistorical));
  const visibleText = view.finalEventId ? presentation.textByEventId[view.finalEventId] ?? '' : view.finalText;
  const isActive = !run.isHistorical && (run.status === 'CONNECTING' || run.status === 'RUNNING');
  const isRevealing = view.finalEventId ? presentation.pendingEventIds.includes(view.finalEventId) : false;

  return <article className="conversation-run">
    <div className="conversation-message conversation-user"><span className="conversation-avatar user-avatar">你</span><div className="message-bubble"><p>{run.task}</p></div></div>
    <div className="conversation-message conversation-agent"><span className="conversation-avatar agent-avatar"><Bot size={15} /></span><div className="agent-message-content">
      {isActive && <div className="agent-live-status" role="status" aria-live="polite">
        <span className="live-status-icon"><LoaderCircle size={14} /></span><span>{view.statusLabel}</span><span className="live-status-dots" aria-hidden="true"><i /><i /><i /></span>
      </div>}
      {view.activities.length > 0 && <div className="conversation-activities" aria-label="本次执行过程">
        {view.activities.map((activity) => <ToolActivity activity={activity} key={activity.id} />)}
      </div>}
      <ArtifactReferenceList artifacts={artifacts} compact />
      <ProcessTrace events={events} hiddenCount={view.processCount} />
      {(visibleText || isActive) && <div className={`agent-answer ${isRevealing ? 'agent-answer-streaming' : ''} ${!visibleText ? 'agent-answer-pending' : ''}`} data-testid="final-answer" aria-live="polite">
        {visibleText ? <SafeMarkdown content={visibleText} /> : <span>正在生成回答</span>}
      </div>}
      {view.isFinal && <div className="answer-finalized"><Sparkles size={12} /><span>回答已整理完成</span></div>}
      {run.error && <div className="agent-error"><CircleAlert size={15} /><span>{run.error.message}</span></div>}
    </div></div>
  </article>;
}

export function ConversationStream({ state, onSuggestionSelect }: { state: RuntimeConsoleState; onSuggestionSelect?(suggestion: string): void }) {
  const runs = useMemo(() => (state.runIdsBySession[state.activeSessionId] ?? []).map((runId) => state.runsById[runId]).filter((run): run is RunSummary => Boolean(run)).sort((left, right) => (left.startedAt ?? '').localeCompare(right.startedAt ?? '')), [state]);
  if (runs.length === 0) return <section className="conversation-welcome">
    <span className="welcome-kicker">新对话</span>
    <h1>有什么可以一起推进的吗？</h1>
    <p>把需求、问题或要测试的 Agent 任务交给我。过程、工具调用和最终结果都会在当前会话里清楚呈现。</p>
    <div className="suggestion-grid" aria-label="建议提示">
      {welcomeSuggestions.map((suggestion) => <button key={suggestion} type="button" onClick={() => onSuggestionSelect?.(suggestion)}>{suggestion}</button>)}
    </div>
  </section>;
  return <section className="conversation-stream" aria-label="当前会话消息"><div className="conversation-date">本次对话</div>{runs.map((run) => <RunConversation key={run.runId} run={run} state={state} />)}</section>;
}
