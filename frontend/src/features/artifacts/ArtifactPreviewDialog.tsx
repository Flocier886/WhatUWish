import type { MutableRefObject } from 'react';
import type { ArtifactReference } from '@/domain/runtime/types';
import type { ArtifactContentDataSource } from './gateway/ArtifactContentDataSource';
import { ArtifactViewerShell } from './ArtifactViewerShell';

interface ArtifactPreviewDialogProps {
  artifact?: ArtifactReference;
  dataSource: ArtifactContentDataSource;
  open: boolean;
  returnFocusRef: MutableRefObject<HTMLButtonElement | undefined>;
  onOpenChange: (open: boolean) => void;
}

/** 兼容旧调用方：内部统一走 ArtifactViewerShell 的 dialog 模式。 */
export function ArtifactPreviewDialog({ artifact, dataSource, open, returnFocusRef, onOpenChange }: ArtifactPreviewDialogProps) {
  if (!artifact) return null;
  return <ArtifactViewerShell
    artifact={artifact}
    runId={artifact.runId ?? ''}
    dataSource={dataSource}
    mode="dialog"
    open={open}
    returnFocusRef={returnFocusRef}
    onClose={() => onOpenChange(false)}
  />;
}
