import classNames from 'classnames';
import { CircleAlert, WifiOff } from 'lucide-react';
import type { ReactNode } from 'react';
import styles from './ui.module.css';

export interface ErrorStateDetails {
  label: string;
  traceId: string;
}

export interface ErrorStateProps {
  title: string;
  description?: string;
  variant?: 'inline' | 'page' | 'offline';
  actions?: ReactNode;
  /** 可复制的问题编号；不展示堆栈或内部异常。 */
  traceId?: string;
  /** 折叠详情：默认关闭，用于把 traceId 等诊断信息收在主视觉之外。 */
  details?: ErrorStateDetails;
  /** 覆盖默认图标（无权限锁、缺失告警等）；调用方负责 aria-hidden。 */
  icon?: ReactNode;
  className?: string;
}

/** 错误态：发生了什么 + 下一步；role=alert，不显示内部堆栈。 */
export function ErrorState({ title, description, variant = 'inline', actions, traceId, details, icon, className }: ErrorStateProps) {
  const Icon = variant === 'offline' ? WifiOff : CircleAlert;
  return <section className={classNames(styles.errorState, className)} data-variant={variant} role="alert">
    {icon ?? <Icon className={styles.errorStateIcon} size={20} aria-hidden="true" />}
    <h3 className={styles.errorStateTitle}>{title}</h3>
    {description && <p className={styles.errorStateDescription}>{description}</p>}
    {traceId && <p className={styles.errorStateMeta}>问题编号：{traceId}</p>}
    {details && <details className={styles.errorStateDetails}>
      <summary>{details.label}</summary>
      <code>{details.traceId}</code>
    </details>}
    {actions && <div className={styles.errorStateActions}>{actions}</div>}
  </section>;
}
