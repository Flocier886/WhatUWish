import { useMemo } from 'react';
import { SafeMarkdown } from '@/components/shared/SafeMarkdown';
import { formatLatencyMs } from '@/domain/runtime/observability';
import { sanitizeAssistantText, userFacingRunError } from '@/domain/runtime/run-timeline';
import type { LlmFailedPayload, LlmResponsePayload, LlmRetryPayload, RuntimeEvent } from '@/domain/runtime/types';
import { LlmRetryNotice } from './LlmRetryNotice';
import styles from './LlmProcessList.module.css';

export interface LlmProcessListProps {
  events: RuntimeEvent[];
  emptyText?: string;
  /** S2b：仅 live 可见的重试状态；刷新后消失。 */
  retry?: LlmRetryPayload | null;
}

type LlmStep =
  | { kind: 'response'; event: RuntimeEvent; payload: LlmResponsePayload }
  | { kind: 'reasoning'; event: RuntimeEvent; payload: LlmResponsePayload }
  | { kind: 'failed'; event: RuntimeEvent; payload: LlmFailedPayload };

function reasoningDuration(value: number | null | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/**
 * 过程 tab 的“模型步骤”段：正文使用完整 Markdown（真实表格 + 横向滚动），
 * 不是 compact 卡片，也不混入 toolResult。失败调用复用 FAILED 语义，
 * 显示模型、步骤、稳定错误码、可读文案与真实 latency。
 */
export function LlmProcessList({ events, emptyText = '这次运行没有可展开的过程', retry }: LlmProcessListProps) {
  const steps = useMemo<LlmStep[]>(() => events
    .flatMap((event): LlmStep[] => {
      if (event.eventType === 'LLM_RESPONSE') {
        return [{ kind: 'response', event, payload: event.payload as LlmResponsePayload }];
      }
      if (event.eventType === 'LLM_REASONING') {
        return [{ kind: 'reasoning', event, payload: event.payload as LlmResponsePayload }];
      }
      if (event.eventType === 'LLM_FAILED') {
        return [{ kind: 'failed', event, payload: event.payload as LlmFailedPayload }];
      }
      return [];
    })
    .sort((left, right) => left.event.sequence - right.event.sequence), [events]);

  if (steps.length === 0 && !retry) {
    return <p className={styles.empty} role="status">{emptyText}</p>;
  }

  return <section className={styles.list} aria-label="模型步骤">
    <h3>模型步骤</h3>
    {retry && <LlmRetryNotice retry={retry} />}
    {steps.map((step, index) => {
      if (step.kind === 'failed') {
        const { payload } = step;
        const message = userFacingRunError(payload.errorCode ?? undefined, payload.errorMessage ?? undefined)
          ?? '模型调用未完成。';
        return <article key={step.event.eventId} className={`${styles.item} ${styles.failedItem}`}
          data-testid={`llm-failed-${payload.llmInvocationId ?? step.event.eventId}`}>
          <header className={styles.stepHead}>
            <span className={styles.stepNo}>{payload.stepNo ?? '!'}</span>
            <span className={styles.stepTitle}>模型步骤</span>
            <span className={styles.failedBadge}>未完成</span>
          </header>
          <dl className={styles.failedFacts}>
            {payload.model && <div><dt>模型</dt><dd>{payload.model}</dd></div>}
            <div><dt>错误码</dt><dd><code>{payload.errorCode ?? '未提供'}</code></dd></div>
            {payload.latencyMs !== null && <div><dt>耗时</dt><dd>{formatLatencyMs(payload.latencyMs)}</dd></div>}
          </dl>
          <p className={styles.failedMessage}>{message}</p>
        </article>;
      }
      const { event, payload } = step;
      const text = sanitizeAssistantText(typeof payload.text === 'string' ? payload.text : '');
      if (step.kind === 'reasoning') {
        const durationMs = reasoningDuration(payload.durationMs);
        return <article key={event.eventId} className={`${styles.item} ${styles.reasoningItem}`}
          data-testid={`llm-reasoning-${payload.llmInvocationId ?? event.eventId}`}>
          <header className={styles.stepHead}>
            <span className={styles.stepNo}>{payload.stepNo ?? index + 1}</span>
            <span className={styles.stepTitle}>深度思考</span>
            {durationMs !== undefined && <span className={styles.reasoningDuration}>思考 {formatLatencyMs(durationMs)}</span>}
          </header>
          {text
            ? <SafeMarkdown content={text} variant="answer" />
            : <p className={styles.empty}>这一步没有思考文本。</p>}
        </article>;
      }
      return <article key={event.eventId} className={styles.item}>
        <header className={styles.stepHead}>
          <span className={styles.stepNo}>{payload.stepNo ?? index + 1}</span>
          <span className={styles.stepTitle}>模型步骤</span>
        </header>
        {text
          ? <SafeMarkdown content={text} variant="answer" />
          : <p className={styles.empty}>这一步没有返回文本。</p>}
      </article>;
    })}
  </section>;
}
