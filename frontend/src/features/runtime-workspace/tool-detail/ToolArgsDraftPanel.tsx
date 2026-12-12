import { CircleAlert, LoaderCircle } from 'lucide-react';
import { useMemo } from 'react';
import type { ToolArgsDraft } from '@/domain/runtime/types';
import { buildToolArgsDraftModel } from './tool-args-draft-model';
import styles from './ToolDetailPanel.module.css';

/**
 * T-156 R1：检查器中的 live 参数草稿。
 * 只消费工具参数模型，不伪造 RuntimeOperation；STARTED 后 target 失效并回退到正式工具操作。
 */
export function ToolArgsDraftPanel({ draft }: { draft: ToolArgsDraft }) {
  const model = useMemo(() => buildToolArgsDraftModel(draft), [draft]);
  return <section className={styles.section} aria-label="工具参数" data-testid="tool-args-draft-panel">
    <h3>参数</h3>
    <div className={styles.headerMeta}>
      <span className={`${styles.state} ${model.invalid ? styles.stateFailed : styles.stateRunning}`}>
        {model.invalid
          ? <CircleAlert size={13} aria-hidden="true" />
          : <LoaderCircle className={styles.spin} size={13} aria-hidden="true" />}
        {model.statusLabel}
      </span>
    </div>
    {model.invalid && <p className={styles.argsDraftError} role="alert">参数不完整或格式错误，执行尚未开始。</p>}
    {!model.invalid && <p className={styles.notice}>参数生成中，执行尚未开始。</p>}
    <pre className={styles.pre} data-testid="tool-args-draft-panel-text">{model.displayText || (model.invalid ? '参数不完整或格式错误' : '等待参数…')}</pre>
    {model.truncated && <p className={styles.truncated}>参数已截断，仅显示已收到的部分。</p>}
  </section>;
}
