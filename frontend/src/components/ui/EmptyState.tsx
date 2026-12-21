import classNames from 'classnames';
import { CircleAlert, Inbox } from 'lucide-react';
import type { ReactNode } from 'react';
import styles from './ui.module.css';

export interface EmptyStateProps {
  title: string;
  heading?: 'h2' | 'h3';
  description?: string;
  tone?: 'neutral' | 'warning';
  compact?: boolean;
  icon?: ReactNode;
  action?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

/** 空态：邀请下一步，不伪装成错误；容器 role=status，不打断读屏。 */
export function EmptyState({
  title, heading: Heading = 'h3', description, tone = 'neutral', compact = false, icon, action, actions, className,
}: EmptyStateProps) {
  const Icon = tone === 'warning' ? CircleAlert : Inbox;
  return <section className={classNames(styles.emptyState, className)} data-variant={tone}
    data-compact={compact ? 'true' : undefined} role="status" aria-live="polite">
    <span className={styles.emptyStateIcon} aria-hidden="true">{icon ?? <Icon size={20} />}</span>
    <Heading className={styles.emptyStateTitle}>{title}</Heading>
    {description && <p className={styles.emptyStateDescription}>{description}</p>}
    {(action || actions) && <div className={styles.emptyStateActions}>{action}{actions}</div>}
  </section>;
}
