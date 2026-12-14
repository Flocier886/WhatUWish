import { AlertTriangle } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from './ArtifactTabCloseConfirm.module.css';

export interface ArtifactTabCloseConfirmProps {
  open: boolean;
  count: number;
  dirtyCount: number;
  onCancel(): void;
  onConfirm(): void;
}

/**
 * T-20261214-211：确认框同样需要留在 390/窄屏宿主 Radix Dialog.Content 的 FocusScope 子树内。
 * 仅当触发元素位于 fixed 的宿主 dialog 内时挂入宿主；桌面 docked host（position: relative）仍挂 body。
 */
function resolveConfirmPortalTarget(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const active = document.activeElement instanceof Element ? document.activeElement : null;
  let host: HTMLElement | null = null;
  let current: Element | null = active;
  while (current) {
    if (current instanceof HTMLElement && current.getAttribute('role') === 'dialog') {
      if (window.getComputedStyle(current).position === 'fixed') host = current;
    }
    current = current.parentElement;
  }
  if (host) return host;
  const fixedDialog = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')]
    .find((element) => !element.closest('[data-artifact-switcher]')
      && window.getComputedStyle(element).position === 'fixed');
  return fixedDialog ?? null;
}

function messageFor(count: number, dirtyCount: number): { title: string; body: string } {
  if (count <= 1) {
    return {
      title: '关闭这个产物？',
      body: dirtyCount > 0
        ? '未提交的评论草稿会丢失。'
        : '关闭后可以重新从全部产物打开。',
    };
  }
  return {
    title: `关闭 ${count} 个产物？`,
    body: dirtyCount > 0
      ? `其中 ${dirtyCount} 个有未提交的评论草稿，关闭后会丢失。`
      : '关闭后可以重新从全部产物打开。',
  };
}

/**
 * T-20261214-192：关闭有未提交草稿的文档标签前确认。
 * 取消是安全默认（先聚焦），Esc 取消；确认后才丢弃草稿。
 */
export function ArtifactTabCloseConfirm({ open, count, dirtyCount, onCancel, onConfirm }: ArtifactTabCloseConfirmProps) {
  const titleId = useId();
  const bodyId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

  useLayoutEffect(() => {
    if (!open || typeof document === 'undefined') { setPortalTarget(null); return; }
    setPortalTarget(resolveConfirmPortalTarget() ?? document.body);
  }, [open]);

  useEffect(() => {
    if (!open || !portalTarget) return;
    const frame = window.requestAnimationFrame(() => cancelRef.current?.focus({ preventScroll: true }));
    return () => window.cancelAnimationFrame(frame);
  }, [open, portalTarget]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
        return;
      }
      if (event.key !== 'Tab') return;
      const first = cancelRef.current;
      const last = confirmRef.current;
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onCancel, open]);

  if (!open || typeof document === 'undefined' || !portalTarget) return null;
  const { title, body } = messageFor(count, dirtyCount);

  return createPortal(<div className={styles.root} data-artifact-close-confirm>
    <div className={styles.scrim} onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }} />
    <div className={styles.dialog} role="alertdialog" aria-modal="true"
      aria-labelledby={titleId} aria-describedby={bodyId}>
      <div className={styles.copy}>
        <span className={styles.icon} aria-hidden="true"><AlertTriangle size={18} /></span>
        <div>
          <strong id={titleId}>{title}</strong>
          <p id={bodyId}>{body}</p>
        </div>
      </div>
      <div className={styles.actions}>
        <button ref={cancelRef} type="button" className={styles.secondary} onClick={onCancel}>取消</button>
        <button ref={confirmRef} type="button" className={styles.primary} onClick={onConfirm}>关闭标签</button>
      </div>
    </div>
  </div>, portalTarget);
}
