import { X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { IconButton } from './IconButton';
import styles from './ui.module.css';

interface ModalBaseProps {
  open: boolean;
  onClose(): void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  kind: 'dialog' | 'sheet';
  size?: 'sm' | 'md' | 'lg';
  dismissible?: boolean;
  closeLabel: string;
  panelVariant?: 'bottom' | 'side';
  className?: string;
  /** 危险操作用“保留/取消”作为默认焦点；缺省仍聚焦首个可聚焦控件。 */
  initialFocusRef?: RefObject<HTMLElement | null>;
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Dialog/Sheet 共用：焦点进入与循环、Esc、遮罩关闭、关闭后焦点返回触发点。 */
export function ModalBase({
  open, onClose, title, description, children, footer, kind, size = 'md',
  dismissible = true, closeLabel, panelVariant, className, initialFocusRef,
}: ModalBaseProps) {
  const autoId = useId();
  const titleId = `${autoId}-title`;
  const descriptionId = `${autoId}-description`;
  const panelRef = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  // 保存最新 onClose，避免调用方内联函数导致 effect 重跑并抢走输入焦点。
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = panelRef.current;
    const first = initialFocusRef?.current ?? panel?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? panel)?.focus({ preventScroll: true });
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && dismissible) {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !panel) return;
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (focusable.length === 0) { event.preventDefault(); panel.focus(); return; }
      const firstItem = focusable[0];
      const lastItem = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === firstItem) { event.preventDefault(); lastItem.focus(); }
      else if (!event.shiftKey && document.activeElement === lastItem) { event.preventDefault(); firstItem.focus(); }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      // T-20261212-148 R2：调用方可能在关闭动画/同一帧内把焦点显式交给面板外的
      // 稳定控件（如 composer）。此时 passive cleanup 晚于该转移执行，若仍盲focus
      // 触发点就会把焦点抢回（或抢到即将卸载的菜单项、body）。仅当焦点尚未离开
      // 面板且仍落在面板内/未指定（body/null）时才归还触发点；正常 Esc/取消不变。
      const active = document.activeElement;
      const focusLeftPanel = active instanceof HTMLElement
        && active !== document.body
        && !(panel?.contains(active) ?? false);
      if (focusLeftPanel) return;
      previousFocus.current?.focus({ preventScroll: true });
    };
  }, [dismissible, initialFocusRef, open]);

  if (!open) return null;

  return createPortal(<div className={styles.overlay} data-kind={kind} data-panel-variant={panelVariant}
    onMouseDown={(event) => { if (event.target === event.currentTarget && dismissible) onCloseRef.current(); }}>
    <div ref={panelRef} role="dialog" aria-modal="true" tabIndex={-1}
      className={kind === 'dialog' ? `${styles.dialog} ${className ?? ''}` : `${styles.sheet} ${className ?? ''}`}
      data-kind={kind} data-size={kind === 'dialog' ? size : undefined} data-variant={panelVariant}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}>
      <div className={styles.dialogHeader}>
        <div>
          <h2 className={styles.dialogTitle} id={titleId}>{title}</h2>
          {description && <p className={styles.dialogDescription} id={descriptionId}>{description}</p>}
        </div>
        <IconButton label={closeLabel} size="sm" onClick={() => onCloseRef.current()} disabled={!dismissible}>
          <X size={17} aria-hidden="true" />
        </IconButton>
      </div>
      <div className={styles.dialogBody}>{children}</div>
      {footer && <div className={styles.dialogFooter}>{footer}</div>}
    </div>
  </div>, document.body);
}
