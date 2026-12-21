import type { ReactNode, RefObject } from 'react';
import { ModalBase, type ModalFocusEvent } from './ModalBase';

export interface DialogProps {
  open: boolean;
  onClose(): void;
  /** chrome='none' 时由内容提供标题；默认壳必须提供。 */
  title?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  /** false 时 Esc/遮罩/关闭按钮均不可关闭（提交中）。 */
  dismissible?: boolean;
  className?: string;
  /** 危险操作可把默认焦点放在“保留/取消”。 */
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** false 用于 docked 面板；不锁滚动/Tab/aria-modal，但保留 Esc 与焦点钩子。 */
  modal?: boolean;
  portal?: boolean;
  overlay?: boolean;
  overlayClassName?: string;
  /** 提升到页面级移动抽屉之上（如 390 删除确认）；不改变焦点陷阱/inert。 */
  elevated?: boolean;
  overlayTestId?: string;
  /** none 时不渲染默认头/尾/壳样式，使用调用方类名与内容结构。 */
  chrome?: 'default' | 'none';
  ariaLabel?: string;
  labelledBy?: string;
  /** danger 用于不可恢复删除等破坏性确认。 */
  tone?: 'default' | 'danger';
  describedBy?: string;
  contentRef?: RefObject<HTMLDivElement | null>;
  fallbackFocusRef?: RefObject<HTMLElement | null>;
  onOpenAutoFocus?(event: ModalFocusEvent): void;
  onCloseAutoFocus?(event: ModalFocusEvent): void;
  onEscapeKeyDown?(event: KeyboardEvent): void;
}

/** 标准对话框：窄屏为底部面板，焦点陷阱与关闭后焦点返回由 ModalBase 实现。 */
export function Dialog({
  open, onClose, title, description, children, footer, size = 'md', dismissible = true,
  className, initialFocusRef, modal = true, portal = true, overlay = true,
  overlayClassName, elevated = false, overlayTestId, chrome = 'default', ariaLabel, labelledBy, describedBy,
  tone = 'default', contentRef, fallbackFocusRef, onOpenAutoFocus, onCloseAutoFocus, onEscapeKeyDown,
}: DialogProps) {
  return <ModalBase open={open} onClose={onClose} title={title} description={description}
    footer={footer} kind="dialog" size={size} dismissible={dismissible}
    closeLabel="关闭对话框" className={className} initialFocusRef={initialFocusRef}
    modal={modal} portal={portal} overlay={overlay} overlayClassName={overlayClassName}
    elevated={elevated} overlayTestId={overlayTestId} chrome={chrome} ariaLabel={ariaLabel} labelledBy={labelledBy} tone={tone}
    describedBy={describedBy} contentRef={contentRef} fallbackFocusRef={fallbackFocusRef}
    onOpenAutoFocus={onOpenAutoFocus} onCloseAutoFocus={onCloseAutoFocus}
    onEscapeKeyDown={onEscapeKeyDown}>{children}</ModalBase>;
}
