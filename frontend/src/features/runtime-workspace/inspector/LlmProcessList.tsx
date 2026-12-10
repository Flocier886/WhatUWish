import { useMemo } from 'react';
import { SafeMarkdown } from '@/components/shared/SafeMarkdown';
import { sanitizeAssistantText } from '@/domain/runtime/run-timeline';
import type { LlmResponsePayload, RuntimeEvent } from '@/domain/runtime/types';
import styles from './LlmProcessList.module.css';

export interface LlmProcessListProps {
  events: RuntimeEvent[];
  emptyText?: string;
}

/**
 * 过程 tab 的“模型步骤”段：正文使用完整 Markdown（真实表格 + 横向滚动），
 * 不是 compact 卡片，也不混入 toolResult。
 */
export function LlmProcessList({ events, emptyText = '这次运行没有可展开的过程' }: LlmProcessListProps) {
  const steps = useMemo(() => events
    .filter((event) => event.eventType === 'LLM_RESPONSE')
    .map((event) => ({ event, payload: event.payload as LlmResponsePayload }))
    .sort((left, right) => left.event.sequence - right.event.sequence), [events]);

  if (steps.length === 0) {
    return <p className={styles.empty} role="status">{emptyText}</p>;
  }

  return <section className={styles.list} aria-label="模型步骤">
    <h3>模型步骤</h3>
    {steps.map(({ event, payload }, index) => {
      const text = sanitizeAssistantText(typeof payload.text === 'string' ? payload.text : '');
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
