import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { SafeMarkdown } from '@/components/shared/SafeMarkdown';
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
}

function reasoningStateLabel(turn: LlmLiveTurnModel): string {
  if (turn.reasoningStreaming) return '正在思考…';
  if (turn.status === 'stopped') return '已停止';
  if (turn.status === 'failed') return '未完成';
  return '已完成';
}

export function LlmLiveTurn({ turn }: { turn: LlmLiveTurnModel }) {
  const reducedMotion = usePrefersReducedMotion();
  const [manualReasoningOpen, setManualReasoningOpen] = useState<boolean>();
  // 流式中默认展开；最终事件到达后自动收起；用户手动切换后尊重用户选择。
  const reasoningOpen = manualReasoningOpen ?? turn.reasoningStreaming;
  const reasoningPanelId = `llm-reasoning-${turn.llmInvocationId}`;
  const busy = turn.reasoningStreaming || turn.contentStreaming;
  return <li className={styles.liveTurn} data-llm-invocation-id={turn.llmInvocationId}
    data-llm-stream-state={turn.status} aria-busy={busy || undefined}>
    {turn.reasoning && <section className={styles.liveReasoning} aria-label="深度思考">
      <button type="button" className={styles.reasoningToggle} aria-expanded={reasoningOpen}
        aria-controls={reasoningPanelId} onClick={() => setManualReasoningOpen(!reasoningOpen)}>
        <span>深度思考 · {reasoningStateLabel(turn)}</span>
        <ChevronDown className={reasoningOpen ? styles.chevronOpen : undefined} size={14} aria-hidden="true" />
      </button>
      {reasoningOpen && <div id={reasoningPanelId} className={styles.reasoningBody}>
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
