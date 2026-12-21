import { CheckCircle2, CircleAlert, Info, TriangleAlert, X } from 'lucide-react';
import type { ReactNode } from 'react';
import styles from './ui.module.css';

export type NoticeTone = 'info' | 'success' | 'warning' | 'error';

const ICONS = {
  info: Info,
  success: CheckCircle2,
  warning: TriangleAlert,
  error: CircleAlert,
} as const;

export interface InlineNoticeProps {
  tone?: NoticeTone;
  title?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  onDismiss?(): void;
  dismissLabel?: string;
  /** T-20261216-267：查看器内需要贴边横幅或卡内紧凑提示时扩展展示密度。 */
  layout?: 'default' | 'banner' | 'compact';
  className?: string;
}

/** 嵌入内容流的提示：有图标 + 文案，错误用 alert，其余用 status。 */
export function InlineNotice({
  tone = 'info', title, children, actions, onDismiss, dismissLabel = '关闭通知', layout = 'default', className,
}: InlineNoticeProps) {
  const Icon = ICONS[tone];
  return <div className={[styles.notice, className].filter(Boolean).join(' ')} data-tone={tone}
    data-layout={layout === 'default' ? undefined : layout}
    role={tone === 'error' ? 'alert' : 'status'}>
    <Icon className={styles.noticeIcon} size={16} aria-hidden="true" />
    <div className={styles.noticeCopy}>
      {title && <p className={styles.noticeTitle}>{title}</p>}
      {children && <div className={styles.noticeBody}>{children}</div>}
      {actions && <div className={styles.noticeActions}>{actions}</div>}
    </div>
    {onDismiss && <button type="button" className={styles.noticeDismiss} aria-label={dismissLabel} onClick={onDismiss}>
      <X size={14} aria-hidden="true" />
    </button>}
  </div>;
}
