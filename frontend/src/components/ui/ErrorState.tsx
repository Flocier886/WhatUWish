import classNames from 'classnames';
import { CircleAlert, WifiOff } from 'lucide-react';
import type { ReactNode } from 'react';
import styles from './ui.module.css';

export interface ErrorStateProps {
  title: string;
  description?: string;
  variant?: 'inline' | 'page' | 'offline';
  actions?: ReactNode;
  /** 可复制的问题编号；不展示堆栈或内部异常。 */
  traceId?: string;
  className?: string;
}

/** 错误态：发生了什么 + 下一步；role=alert，不显示内部堆栈。 */
export function ErrorState({ title, description, variant = 'inline', actions, traceId, className }: ErrorStateProps) {
  const Icon = variant === 'offline' ? WifiOff : CircleAlert;
  return <section className={classNames(styles.errorState, className)} data-variant={variant} role="alert">
    <Icon className={styles.errorStateIcon} size={20} aria-hidden="true" />
    <h3 className={styles.errorStateTitle}>{title}</h3>
    {description && <p className={styles.errorStateDescription}>{description}</p>}
    {traceId && <p className={styles.errorStateMeta}>问题编号：{traceId}</p>}
    {actions && <div className={styles.errorStateActions}>{actions}</div>}
  </section>;
}
