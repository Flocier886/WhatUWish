import { useEffect, useRef } from 'react';
import type { SessionSummary } from '@/domain/runtime/types';
import type { SessionDeletionImpact } from '@/app/RuntimeProvider';
import { isAppError } from '@/gateways/app-error';
import { mapErrorPresentation, type ErrorPresentation } from '@/gateways/error-presentation';
import { ErrorNotice } from '@/gateways/ErrorNotice';
import styles from './SessionSidebar.module.css';

interface DeleteSessionDialogProps {
  session: SessionSummary;
  impact?: SessionDeletionImpact;
  deleting: boolean;
  error?: unknown;
  onConfirm(): void;
  onCancel(): void;
}

function deleteError(error: unknown): ErrorPresentation | undefined {
  if (!error) return undefined;
  if (isAppError(error)) return mapErrorPresentation(error);
  return { kind: 'inline', title: '删除失败', message: error instanceof Error && error.message ? error.message : '删除失败，请重试。' };
}

function impactCopy(impact?: SessionDeletionImpact): string {
  if (!impact) return '正在统计删除影响…';
  const runs = `${impact.runCount} 次运行`;
  const files = impact.fileCount === undefined ? '会话文件' : `${impact.fileCount} 个文件`;
  return `将删除 ${runs}、${files}与 ${impact.artifactCount} 个产物。此操作不可恢复。`;
}

/** 删除二次确认：焦点陷阱、Esc/遮罩取消，失败留在对话框内显示原因。 */
export function DeleteSessionDialog({ session, impact, deleting, error, onConfirm, onCancel }: DeleteSessionDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (!deleting) { event.preventDefault(); onCancel(); }
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input, [tabindex]:not([tabindex="-1"])') ?? []);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      previousFocus.current?.focus({ preventScroll: true });
    };
  }, [deleting, onCancel]);

  const presentation = deleteError(error);

  return <div className={styles.dialogBackdrop} onMouseDown={(event) => { if (event.target === event.currentTarget && !deleting) onCancel(); }}>
    <div ref={dialogRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="delete-session-title">
      <h2 id="delete-session-title">删除会话？</h2>
      <p className={styles.dialogSession}>{session.title || '新对话'}</p>
      <p className={styles.dialogBody}>{impactCopy(impact)}</p>
      {presentation && <ErrorNotice presentation={presentation} />}
      <div className={styles.dialogActions}>
        <button ref={cancelRef} type="button" className={styles.secondaryButton} onClick={onCancel} disabled={deleting}>取消</button>
        <button type="button" className={styles.dangerButton} onClick={onConfirm} disabled={deleting}>
          {deleting ? '正在删除…' : '删除会话'}
        </button>
      </div>
    </div>
  </div>;
}
