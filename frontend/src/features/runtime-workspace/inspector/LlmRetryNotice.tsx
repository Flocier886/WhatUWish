import { RefreshCw } from 'lucide-react';
import { llmRetryCopy } from '@/domain/runtime/observability';
import type { LlmRetryPayload } from '@/domain/runtime/types';
import styles from './LlmRetryNotice.module.css';

/** 重试状态只用文字 + 图标表达，不靠颜色；不阻塞正文流。 */
export function LlmRetryNotice({ retry, className }: { retry: LlmRetryPayload; className?: string }) {
  return <p className={`${styles.notice} ${className ?? ''}`} role="status" aria-live="polite" data-testid="llm-retry">
    <RefreshCw size={14} aria-hidden="true" className={styles.icon} />
    <span>{llmRetryCopy(retry)}</span>
    {retry.errorCode && <code className={styles.code}>{retry.errorCode}</code>}
  </p>;
}
