import type { ReactNode, RefObject } from 'react';
import { ModalBase, type ModalFocusEvent } from './ModalBase';

export interface SheetProps {
  open: boolean;
  onClose(): void;
  title?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** bottom 为默认；side 用于桌面右侧按需面板，结构一致。 */
  variant?: 'bottom' | 'side';
  dismissible?: boolean;
  className?: string;
  initialFocusRef?: RefObject<HTMLElement | null>;
  modal?: boolean;
  portal?: boolean;
  overlay?: boolean;
  overlayClassName?: string;
  overlayTestId?: string;
  chrome?: 'default' | 'none';
  ariaLabel?: string;
  labelledBy?: string;
  describedBy?: string;
  contentRef?: RefObject<HTMLDivElement | null>;
  fallbackFocusRef?: RefObject<HTMLElement | null>;
  onOpenAutoFocus?(event: ModalFocusEvent): void;
  onCloseAutoFocus?(event: ModalFocusEvent): void;
  onEscapeKeyDown?(event: KeyboardEvent): void;
}

/** 窄屏/按需面板：自适应高度，操作区跟随内容内联。 */
export function Sheet({
  open, onClose, title, description, children, footer, variant = 'bottom', dismissible = true,
  className, initialFocusRef, modal = true, portal = true, overlay = true,
  overlayClassName, overlayTestId, chrome = 'default', ariaLabel, labelledBy, describedBy,
  contentRef, fallbackFocusRef, onOpenAutoFocus, onCloseAutoFocus, onEscapeKeyDown,
}: SheetProps) {
  return <ModalBase open={open} onClose={onClose} title={title} description={description}
    footer={footer} kind="sheet" dismissible={dismissible}
    closeLabel="关闭面板" panelVariant={variant} className={className}
    initialFocusRef={initialFocusRef} modal={modal} portal={portal} overlay={overlay}
    overlayClassName={overlayClassName} overlayTestId={overlayTestId} chrome={chrome}
    ariaLabel={ariaLabel} labelledBy={labelledBy} describedBy={describedBy}
    contentRef={contentRef} fallbackFocusRef={fallbackFocusRef}
    onOpenAutoFocus={onOpenAutoFocus} onCloseAutoFocus={onCloseAutoFocus}
    onEscapeKeyDown={onEscapeKeyDown}>{children}</ModalBase>;
}
