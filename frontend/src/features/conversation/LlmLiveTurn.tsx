import { ChevronDown } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { SafeMarkdown } from '@/components/shared/SafeMarkdown';
import { formatLatencyMs } from '@/domain/runtime/observability';
import { usePrefersReducedMotion } from './usePrefersReducedMotion';
import { readReasoningFold, writeReasoningFold } from './reasoningFoldStore';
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

/**
 * 折叠摘要只在思考结论以中文为主时展示，避免英文 CoT 句子进入折叠标题。
 * 至少 2 个中文字符；ASCII 英文单词数明显多于中文字符数（≥3 个单词且多于中文数）时视为英文主导，返回空串。
 */
export function chineseDominantReasoningSummary(summary: string): string {
  const trimmed = summary.trim();
  if (!trimmed) return '';
  const cjkCount = (trimmed.match(/[㐀-鿿]/gu) ?? []).length;
  if (cjkCount < 2) return '';
  const englishWords = (trimmed.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g) ?? []).length;
  if (englishWords >= 3 && englishWords > cjkCount) return '';
  return trimmed;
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

function persistedManualOpen(llmInvocationId: string): boolean | undefined {
  const stored = readReasoningFold(llmInvocationId);
  if (stored === 'open') return true;
  if (stored === 'closed') return false;
  return undefined;
}

export function LlmLiveTurn({ turn }: { turn: LlmLiveTurnModel }) {
  const reducedMotion = usePrefersReducedMotion();
  // 用户显式折叠优先；无持久化记录时为 undefined，由流式/终态默认策略决定。
  const [manualReasoningOpen, setManualReasoningOpen] = useState<boolean | undefined>(
    () => persistedManualOpen(turn.llmInvocationId),
  );
  useEffect(() => {
    // 极端情况下同一实例切换到另一个 llmInvocationId 时重新读取该 id 的显式选择。
    setManualReasoningOpen(persistedManualOpen(turn.llmInvocationId));
  }, [turn.llmInvocationId]);
  // 流式中默认展开；最终/回放默认收起；用户手动切换后尊重用户选择并持久化。
  const reasoningOpen = manualReasoningOpen ?? turn.reasoningStreaming;
  const reasoningPanelId = `llm-reasoning-${turn.llmInvocationId}`;
  const summary = useMemo(() => reasoningSummaryLine(turn.reasoning), [turn.reasoning]);
  // P2-2：折叠摘要只展示中文思考结论；英文 CoT 原文不进入步骤标题，折叠后仍可展开阅读。
  const chineseSummary = useMemo(() => chineseDominantReasoningSummary(summary), [summary]);
  const busy = turn.reasoningStreaming || turn.contentStreaming;
  const toggleReasoning = () => {
    const next = !reasoningOpen;
    setManualReasoningOpen(next);
    writeReasoningFold(turn.llmInvocationId, next ? 'open' : 'closed');
  };
  return <li className={styles.liveTurn} data-llm-invocation-id={turn.llmInvocationId}
    data-llm-stream-state={turn.status} aria-busy={busy || undefined}>
    {turn.reasoning && <section className={styles.liveReasoning} aria-label="深度思考"
      aria-busy={busy || undefined}>
      <button type="button" className={styles.reasoningToggle} aria-expanded={reasoningOpen}
        aria-controls={reasoningOpen ? reasoningPanelId : undefined} onClick={toggleReasoning}>
        <span className={styles.reasoningTitle}>{reasoningTitle(turn)}</span>
        {!reasoningOpen && chineseSummary && <span className={styles.reasoningSummary}
          data-testid="reasoning-summary" title={chineseSummary}>{chineseSummary}</span>}
        <ChevronDown className={reasoningOpen ? styles.chevronOpen : undefined} size={14} aria-hidden="true" />
      </button>
      {reasoningOpen && <div id={reasoningPanelId}
        className={`${styles.reasoningBody} ${turn.reasoningStreaming ? styles.reasoningBodyStreaming : ''}`}
        role="region" aria-label="深度思考内容" tabIndex={0} aria-busy={busy || undefined}
        data-streaming={turn.reasoningStreaming ? 'true' : undefined}>
        <SafeMarkdown content={turn.reasoning} variant="answer" />
      </div>}
      {reasoningOpen && turn.reasoningStreaming
        && <span className={`${styles.streamCursor} ${reducedMotion ? styles.streamCursorStatic : ''}`}
          data-testid="reasoning-stream-cursor" data-motion={reducedMotion ? 'reduced' : 'animated'} aria-hidden="true" />}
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
