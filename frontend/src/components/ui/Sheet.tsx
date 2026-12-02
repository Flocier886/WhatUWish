import type { ReactNode } from 'react';
import { ModalBase } from './ModalBase';

export interface SheetProps {
  open: boolean;
  onClose(): void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** bottom 为默认；side 用于桌面右侧按需面板，结构一致。 */
  variant?: 'bottom' | 'side';
  dismissible?: boolean;
  className?: string;
}

/** 窄屏/按需面板：自适应高度，操作区跟随内容内联。 */
export function Sheet({ open, onClose, title, description, children, footer, variant = 'bottom', dismissible = true, className }: SheetProps) {
  return <ModalBase open={open} onClose={onClose} title={title} description={description}
    footer={footer} kind="sheet" dismissible={dismissible}
    closeLabel="关闭面板" panelVariant={variant} className={className}>{children}</ModalBase>;
}
