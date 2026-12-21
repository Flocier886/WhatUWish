import { RefreshCw } from 'lucide-react';
import { llmRetryCopy } from '@/domain/runtime/observability';
import { userFacingErrorCodeLabel } from '@/domain/runtime/run-timeline';
import type { LlmRetryPayload } from '@/domain/runtime/types';
import styles from './LlmRetryNotice.module.css';

/** 重试状态只用文字 + 图标表达，不靠颜色；不阻塞正文流。 */
export function LlmRetryNotice({ retry, className }: { retry: LlmRetryPayload; className?: string }) {
  const codeLabel = retry.errorCode?.toUpperCase() === 'FALLBACK'
    ? undefined
    : userFacingErrorCodeLabel(retry.errorCode);
  return <p className={`${styles.notice} ${className ?? ''}`} role="status" aria-live="polite" data-testid="llm-retry">
    <RefreshCw size={14} aria-hidden="true" className={styles.icon} />
    <span>{llmRetryCopy(retry)}</span>
    {codeLabel && <span className={styles.code}>{codeLabel}</span>}
  </p>;
}
