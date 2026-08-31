import * as Dialog from '@radix-ui/react-dialog';
import { Download, LoaderCircle, RefreshCw, X } from 'lucide-react';
import { useRef, type MutableRefObject } from 'react';
import type { ArtifactReference } from '@/domain/runtime/types';
import type { ArtifactContentDataSource } from './gateway/ArtifactContentDataSource';
import { artifactRendererRegistry } from './renderers/artifactRenderers';
import { useArtifactPreview, type ArtifactPreviewStatus } from './useArtifactPreview';
import styles from './ArtifactPreviewDialog.module.css';

const statusMessage: Record<Exclude<ArtifactPreviewStatus, 'IDLE' | 'LOADING' | 'READY'>, string> = {
  FORBIDDEN: '你当前没有权限访问这个文件。',
  NOT_FOUND: '这个文件不存在或已被删除。',
  UNAVAILABLE: '这个文件当前不支持在线预览。',
  NETWORK_ERROR: '预览服务暂时不可用，请稍后重试。',
};

interface ArtifactPreviewDialogProps {
  artifact?: ArtifactReference;
  dataSource: ArtifactContentDataSource;
  open: boolean;
  returnFocusRef: MutableRefObject<HTMLButtonElement | undefined>;
  onOpenChange: (open: boolean) => void;
}

function formatSize(size?: number): string {
  return typeof size === 'number' ? `${size.toLocaleString()} B` : '大小未知';
}

export function ArtifactPreviewDialog({ artifact, dataSource, open, returnFocusRef, onOpenChange }: ArtifactPreviewDialogProps) {
  const scrollRootRef = useRef<HTMLDivElement>(null);
  const Renderer = artifactRendererRegistry.resolve(artifact?.preview);
  const preview = useArtifactPreview({ artifact, open, rendererSupported: Boolean(Renderer), dataSource });
  const downloadHref = artifact?.runId && artifact.downloadSupported !== false
    ? dataSource.buildDownloadHref(artifact.runId, artifact.artifactId)
    : undefined;

  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Portal>
      <Dialog.Overlay className={styles.overlay} />
      <Dialog.Content
        className={styles.dialog}
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusRef.current?.focus({ preventScroll: true });
        }}
      >
        <header className={styles.header}>
          <div className={styles.identity}>
            <Dialog.Title>{artifact?.name ?? '文件预览'}</Dialog.Title>
            <p>{artifact?.mimeType ?? artifact?.artifactType ?? '未知类型'} · {formatSize(artifact?.size)}</p>
          </div>
          <div className={styles.actions}>
            {downloadHref && <a className={styles.iconButton} href={downloadHref} aria-label={`下载文件 ${artifact?.name ?? ''}`} title="下载文件"><Download size={18} /></a>}
            <Dialog.Close className={styles.iconButton} aria-label="关闭文件预览" title="关闭文件预览"><X size={19} /></Dialog.Close>
          </div>
        </header>
        <div ref={scrollRootRef} className={styles.scrollRoot} data-testid="artifact-reader-scroll-root">
          {preview.status === 'LOADING' && <div className={styles.state} role="status"><LoaderCircle className={styles.spinner} size={22} />正在加载文件内容</div>}
          {preview.status === 'READY' && preview.value?.kind === 'text' && preview.value.content.trim() === '' && <div className={styles.state} role="status">这个文件没有可显示的内容。</div>}
          {preview.status === 'READY' && preview.value && (preview.value.kind === 'binary' || preview.value.content.trim() !== '') && Renderer && <Renderer preview={preview.value} scrollRootRef={scrollRootRef} />}
          {preview.status !== 'IDLE' && preview.status !== 'LOADING' && preview.status !== 'READY' && <div className={styles.state} role="alert">
            <p>{statusMessage[preview.status]}</p>
            {(preview.status === 'NETWORK_ERROR' || preview.status === 'UNAVAILABLE') && <button type="button" className={styles.retryButton} onClick={preview.retry}><RefreshCw size={16} />重试</button>}
          </div>}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
