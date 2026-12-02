import classNames from 'classnames';
import type { ReactNode } from 'react';
import styles from './ui.module.css';

export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export interface BadgeProps {
  tone?: BadgeTone;
  size?: 'sm' | 'md';
  dot?: boolean;
  /** 计数/状态的完整可读名称；纯展示可省略。 */
  label?: string;
  children: ReactNode;
  className?: string;
}

/** 只读状态徽标：不聚焦、不承担操作；状态必须同时有文字。 */
export function Badge({ tone = 'neutral', size = 'md', dot = false, label, children, className }: BadgeProps) {
  return <span className={classNames(styles.badge, className)} data-tone={tone} data-size={size} aria-label={label}>
    {dot && <span className={styles.badgeDot} aria-hidden="true" />}
    {children}
  </span>;
}
