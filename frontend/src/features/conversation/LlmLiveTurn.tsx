import { ChevronDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import { SafeMarkdown } from '@/components/shared/SafeMarkdown';
import { formatLatencyMs } from '@/domain/runtime/observability';
import { usePrefersReducedMotion } from './usePrefersReducedMotion';
import styles from './RunTimeline.module.css';

export type LlmLiveTurnStatus = 'streaming' | 'final' | 'stopped' | 'failed';

/** 同一 llmInvocationId 的正文/思考增长块；最终事件到达后在同一 DOM 块内替换。 */
export interface LlmLiveTurnModel {
  llmInvocationId: string;
  sequence: number;
  reasoning: string;
  content: string;
  reasoningStreaming: boolean;
  contentStreaming: boolean;
  status: LlmLiveTurnStatus;
  /** T-158：来自 LLM_REASONING.durationMs；缺失/负值不展示。 */
  durationMs?: number | null;
  /** T-158：仅展示用，身份仍是 llmInvocationId。 */
  stepNo?: number;
}

const MAX_REASONING_SUMMARY_LENGTH = 88;

function validDuration(value: number | null | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** 摘要只取纯文本末行，不渲染 Markdown；去掉常见标记后再截断。 */
export function reasoningSummaryLine(text: string): string {
  const plain = text
    .split(/\r?\n/)
    .filter((line) => !/^\s*`{3,}/.test(line))
    .map((line) => line
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/^#{1,6}\s+/, '')
      .replace(/^>\s?/, '')
      .replace(/^[-*+]\s+/, '')
      .replace(/^\d+[.)]\s+/, '')
      .replace(/`+([^`]*)`+/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/~~([^~]+)~~/g, '$1')
      .replace(/\*([^*]+)\*/g, '$1')
      .replace(/\s+/g, ' ')
      .trim())
    .filter(Boolean);
  const summary = plain.at(-1) ?? '';
  return summary.length > MAX_REASONING_SUMMARY_LENGTH
    ? `${summary.slice(0, MAX_REASONING_SUMMARY_LENGTH - 1).trimEnd()}…`
    : summary;
}

function reasoningStateLabel(turn: LlmLiveTurnModel): string {
  if (turn.reasoningStreaming) return '正在思考…';
  if (turn.status === 'stopped') return '已停止';
  if (turn.status === 'failed') return '未完成';
  const duration = validDuration(turn.durationMs);
  return duration !== undefined ? `思考 ${formatLatencyMs(duration)}` : '已完成';
}

function reasoningTitle(turn: LlmLiveTurnModel): string {
  const stepNo = turn.stepNo;
  const stepPrefix = typeof stepNo === 'number' && Number.isInteger(stepNo) && stepNo >= 0
    ? `第 ${stepNo} 步 · `
    : '';
  return `${stepPrefix}深度思考 · ${reasoningStateLabel(turn)}`;
}

export function LlmLiveTurn({ turn }: { turn: LlmLiveTurnModel }) {
  const reducedMotion = usePrefersReducedMotion();
  const [manualReasoningOpen, setManualReasoningOpen] = useState<boolean>();
  // 流式中默认展开；最终事件到达后自动收起；用户手动切换后尊重用户选择。
  const reasoningOpen = manualReasoningOpen ?? turn.reasoningStreaming;
  const reasoningPanelId = `llm-reasoning-${turn.llmInvocationId}`;
  const summary = useMemo(() => reasoningSummaryLine(turn.reasoning), [turn.reasoning]);
  const busy = turn.reasoningStreaming || turn.contentStreaming;
  return <li className={styles.liveTurn} data-llm-invocation-id={turn.llmInvocationId}
    data-llm-stream-state={turn.status} aria-busy={busy || undefined}>
    {turn.reasoning && <section className={styles.liveReasoning} aria-label="深度思考">
      <button type="button" className={styles.reasoningToggle} aria-expanded={reasoningOpen}
        aria-controls={reasoningPanelId} onClick={() => setManualReasoningOpen(!reasoningOpen)}>
        <span className={styles.reasoningTitle}>{reasoningTitle(turn)}</span>
        {!reasoningOpen && summary && <span className={styles.reasoningSummary}
          data-testid="reasoning-summary" title={summary}>{summary}</span>}
        <ChevronDown className={reasoningOpen ? styles.chevronOpen : undefined} size={14} aria-hidden="true" />
      </button>
      {reasoningOpen && <div id={reasoningPanelId} className={styles.reasoningBody}
        role="region" aria-label="深度思考内容" tabIndex={0}>
        <SafeMarkdown content={turn.reasoning} variant="compact" />
      </div>}
    </section>}
    {(turn.content || turn.contentStreaming) && <>
      <div className={`${styles.liveContent} ${turn.contentStreaming ? styles.liveContentStreaming : ''}`}>
        {turn.content
          ? <SafeMarkdown content={turn.content} />
          : <p className={styles.livePlaceholder}>正在生成…</p>}
      </div>
      {turn.contentStreaming && <span className={`${styles.streamCursor} ${reducedMotion ? styles.streamCursorStatic : ''}`}
        data-testid="stream-cursor" data-motion={reducedMotion ? 'reduced' : 'animated'} aria-hidden="true" />}
    </>}
  </li>;
}
