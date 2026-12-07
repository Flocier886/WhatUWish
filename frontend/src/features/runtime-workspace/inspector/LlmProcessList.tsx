import { ChevronDown } from 'lucide-react';
import { useMemo } from 'react';
import { SafeMarkdown } from '@/components/shared/SafeMarkdown';
import type { LlmResponsePayload, RuntimeEvent } from '@/domain/runtime/types';
import styles from './LlmProcessList.module.css';

export interface LlmProcessListProps {
  events: RuntimeEvent[];
  emptyText?: string;
}

function firstLines(text: string, count = 3): string {
  return text.split(/\r?\n/).filter((line) => line.trim().length > 0).slice(0, count).join('\n');
}

/** 纯 LLM Run 也有可展开的模型步骤；不复制完整对话回答，只给过程摘要。 */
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
      const text = typeof payload.text === 'string' ? payload.text : '';
      return <details key={event.eventId} className={styles.item}>
        <summary>
          <span className={styles.stepNo}>{payload.stepNo ?? index + 1}</span>
          <span className={styles.summaryCopy}>
            <strong>模型步骤</strong>
            <small>{firstLines(text) || '这一步没有返回文本。'}</small>
          </span>
          <ChevronDown size={14} />
        </summary>
        <div className={styles.body}>
          {text ? <SafeMarkdown content={text} variant="compact" /> : <p>这一步没有返回文本。</p>}
          <details className={styles.technical}>
            <summary>技术详情</summary>
            <p>原始模型标识：{payload.model || '未记录'}</p>
          </details>
        </div>
      </details>;
    })}
  </section>;
}
