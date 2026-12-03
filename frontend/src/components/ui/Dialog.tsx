import type { ReactNode, RefObject } from 'react';
import { ModalBase } from './ModalBase';

export interface DialogProps {
  open: boolean;
  onClose(): void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  /** false 时 Esc/遮罩/关闭按钮均不可关闭（提交中）。 */
  dismissible?: boolean;
  className?: string;
  /** 危险操作可把默认焦点放在“保留/取消”。 */
  initialFocusRef?: RefObject<HTMLElement | null>;
}

/** 标准对话框：窄屏为底部面板，焦点陷阱与关闭后焦点返回由 ModalBase 实现。 */
export function Dialog({ open, onClose, title, description, children, footer, size = 'md', dismissible = true, className, initialFocusRef }: DialogProps) {
  return <ModalBase open={open} onClose={onClose} title={title} description={description}
    footer={footer} kind="dialog" size={size} dismissible={dismissible}
    closeLabel="关闭对话框" className={className} initialFocusRef={initialFocusRef}>{children}</ModalBase>;
}
