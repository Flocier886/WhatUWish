import { Quote, X } from 'lucide-react';
import type { ConversationSelectionAttachment } from './conversationSelectionContext';
import styles from './PromptContextChips.module.css';

function excerpt(text: string, max = 80): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  return normalized.length > max ? `${normalized.slice(0, max)}…` : normalized;
}

/**
 * 输入框上方的对话引用 chips。完整引文在 title 中；删除是独立原生按钮，键盘可达。
 */
export function PromptContextChips({ selections, onRemove }: {
  selections: readonly ConversationSelectionAttachment[];
  onRemove?: (id: string) => void;
}) {
  if (selections.length === 0) return null;
  return <div className={styles.chips} role="group" aria-label="引用的对话片段">
    {selections.map((selection) => {
      const source = selection.sourceLabel ?? '对话引用';
      return <div className={styles.chip} key={selection.id} title={`${source}\n${selection.text}`}>
        <Quote className={styles.quote} size={13} aria-hidden="true" />
        <span className={styles.copy}>
          <strong className={styles.source}>{source}</strong>
          <small className={styles.excerpt}>{excerpt(selection.text)}</small>
        </span>
        {onRemove && <button type="button" className={styles.remove}
          aria-label={`移除引用：${excerpt(selection.text, 24)}`} title="移除引用"
          onClick={() => onRemove(selection.id)}>
          <X size={13} aria-hidden="true" />
        </button>}
      </div>;
    })}
  </div>;
}
