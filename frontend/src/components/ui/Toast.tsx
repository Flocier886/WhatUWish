import type { ReactNode } from 'react';
import { InlineNotice, type NoticeTone } from './InlineNotice';
import styles from './ui.module.css';

export interface ToastProps {
  tone?: NoticeTone;
  title?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  onDismiss?(): void;
  dismissLabel?: string;
}

/** Toast 卡片：不抢焦点；错误用 alert 播报，成功/信息用 status。 */
export function Toast({ tone = 'info', title, children, actions, onDismiss, dismissLabel = '关闭通知' }: ToastProps) {
  return <div className={styles.toast}>
    <InlineNotice tone={tone} title={title} actions={actions} onDismiss={onDismiss} dismissLabel={dismissLabel}>
      {children}
    </InlineNotice>
  </div>;
}

/** Toast 容器：底部居中，最多同时展示少量消息；不进入 Tab 顺序。 */
export function ToastRegion({ children }: { children: ReactNode }) {
  return <div className={styles.toastRegion} aria-live="polite" aria-atomic="false">{children}</div>;
}
