import { useRef, type RefObject } from 'react';
import type { SessionSummary } from '@/domain/runtime/types';
import type { SessionDeletionImpact } from '@/app/RuntimeProvider';
import { isAppError } from '@/gateways/app-error';
import { mapErrorPresentation, type ErrorPresentation } from '@/gateways/error-presentation';
import { ErrorNotice } from '@/gateways/ErrorNotice';
import { Button, Dialog } from '@/components/ui';
import styles from './SessionSidebar.module.css';

interface DeleteSessionDialogProps {
  session: SessionSummary;
  impact?: SessionDeletionImpact;
  deleting: boolean;
  error?: unknown;
  /** 成功删除后原会话行已卸载时的稳定回退焦点（如侧栏新建对话按钮）。 */
  fallbackFocusRef?: RefObject<HTMLElement | null>;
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

/** 删除二次确认：标准 Dialog，danger 语义、删除中不可关闭、默认焦点取消、失败留在框内显示原因。 */
export function DeleteSessionDialog({ session, impact, deleting, error, fallbackFocusRef, onConfirm, onCancel }: DeleteSessionDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const presentation = deleteError(error);

  return <Dialog open onClose={onCancel} title="删除会话？" description={session.title || '新对话'}
    size="sm" tone="danger" dismissible={!deleting} elevated initialFocusRef={cancelRef} fallbackFocusRef={fallbackFocusRef}
    footer={<>
      <Button ref={cancelRef} variant="secondary" onClick={onCancel} disabled={deleting}>取消</Button>
      <Button variant="danger" onClick={onConfirm} disabled={deleting}>
        {deleting ? '正在删除…' : '删除会话'}
      </Button>
    </>}>
    <p className={styles.dialogBody}>{impactCopy(impact)}</p>
    {presentation && <ErrorNotice presentation={presentation} />}
  </Dialog>;
}
