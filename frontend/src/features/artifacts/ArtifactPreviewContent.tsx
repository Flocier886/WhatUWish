import { LoaderCircle, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import type { ArtifactReference } from '@/domain/runtime/types';
import type { ArtifactContentDataSource } from './gateway/ArtifactContentDataSource';
import { ArtifactRendererErrorBoundary } from './renderers/ArtifactRendererErrorBoundary';
import { artifactRendererRegistry, previewKindSupportsLineComments, resolveArtifactPreviewDescriptor } from './renderers/artifactRenderers';
import type { HtmlPickerMountOptions } from './renderers/SandboxedHtmlArtifactRenderer';
import { useArtifactDownload } from './useArtifactDownload';
import { useArtifactPreview, type ArtifactPreviewStatus } from './useArtifactPreview';
import { fromReference } from './view/ArtifactView';
import { textByteLength } from '@/features/web-element-picker/pickerAvailability';
import styles from './ArtifactPreview.module.css';

const statusMessage: Record<Exclude<ArtifactPreviewStatus, 'IDLE' | 'LOADING' | 'READY'>, string> = {
  FORBIDDEN: '你当前没有权限访问这个文件。',
  NOT_FOUND: '这个文件不存在或已被删除。',
  UNAVAILABLE: '这个文件当前不支持在线预览。',
  NETWORK_ERROR: '预览服务暂时不可用，请稍后重试。',
};

export type ArtifactContentViewMode = 'preview' | 'source';

/** T-20261214-198：向查看器外层汇报预览装载结果，供入口可用性守门。 */
export interface ArtifactPreviewSnapshot {
  status: ArtifactPreviewStatus;
  contentKind?: 'text' | 'binary' | 'pdf-range';
  empty: boolean;
  contentBytes: number;
}

export function ArtifactPreviewContent({ artifact, dataSource, open = true, className, viewMode = 'preview', picker, onPreviewStateChange, scrollRegionLabel }: {
  artifact?: ArtifactReference;
  dataSource: ArtifactContentDataSource;
  open?: boolean;
  className?: string;
  /** 源码模式复用同一内容 API；仅文本结果可显示，二进制不伪造源码。 */
  viewMode?: ArtifactContentViewMode;
  /** T-20261214-198：HTML 预览的 picker 注入/iframe 回调。 */
  picker?: HtmlPickerMountOptions;
  onPreviewStateChange?(snapshot: ArtifactPreviewSnapshot): void;
  /**
   * T-20261215-231：独立宿主（/artifacts 内联预览）传可访问名称时，让这个滚动容器
   * 成为可键盘聚焦的 region；会话产物查看器/历史预览不传，保持既有焦点与 picker 行为。
   */
  scrollRegionLabel?: string;
}) {
  const scrollRootRef = useRef<HTMLDivElement>(null);
  const descriptor = useMemo(
    () => resolveArtifactPreviewDescriptor(artifact?.preview, artifact?.name),
    [artifact?.name, artifact?.preview],
  );
  const relativePath = useMemo(
    () => (artifact ? fromReference(artifact).relativePath : undefined),
    [artifact],
  );
  const rendererEntry = artifactRendererRegistry.resolveEntry(descriptor);
  const Renderer = rendererEntry?.component;
  const viewportChrome = rendererEntry?.chrome === 'viewport';
  const canLoad = Boolean(Renderer && artifact?.previewSupported && artifact.accessState !== 'FORBIDDEN' && artifact.accessState !== 'NOT_FOUND' && artifact.accessState !== 'UNAVAILABLE');
  const preview = useArtifactPreview({ artifact, open, rendererSupported: canLoad, dataSource });
  const canDownload = Boolean(artifact?.runId) && artifact?.downloadSupported !== false;
  const { download } = useArtifactDownload(dataSource, artifact);
  const status = artifact?.accessState === 'FORBIDDEN' ? 'FORBIDDEN'
    : artifact?.accessState === 'NOT_FOUND' ? 'NOT_FOUND'
      : preview.status;
  const sourceMode = viewMode === 'source';
  const sourceCommentable = previewKindSupportsLineComments(descriptor?.kind);
  const rootClassName = [className ?? styles.scrollRoot, viewportChrome ? styles.viewportRoot : '']
    .filter(Boolean)
    .join(' ');
  const contentKind = preview.value?.kind;
  const textContent = contentKind === 'text' ? preview.value?.content : undefined;
  const contentEmpty = textContent !== undefined && textContent.trim() === '';
  const contentBytes = useMemo(
    () => (textContent === undefined ? 0 : textByteLength(textContent)),
    [textContent],
  );
  const onPreviewStateChangeRef = useRef(onPreviewStateChange);
  onPreviewStateChangeRef.current = onPreviewStateChange;
  useEffect(() => {
    onPreviewStateChangeRef.current?.({
      status,
      contentKind,
      empty: contentEmpty,
      contentBytes,
    });
  }, [contentBytes, contentEmpty, contentKind, status]);

  return <div ref={scrollRootRef} className={rootClassName} data-testid="artifact-reader-scroll-root" data-chrome={viewportChrome ? 'viewport' : 'document'}
    {...(scrollRegionLabel ? { tabIndex: 0, role: 'region', 'aria-label': scrollRegionLabel } : {})}>
    {status === 'LOADING' && <div className={styles.state} role="status"><LoaderCircle className={styles.spinner} size={22} />正在加载产物…</div>}
    {status === 'READY' && sourceMode && preview.value?.kind === 'text' && preview.value.content.trim() !== ''
      && !sourceCommentable && <>
      <pre className={styles.sourceText} data-testid="artifact-source">{preview.value.content}</pre>
      <p className={styles.sourceNotice} role="status">
        当前格式的源码模式暂不支持代码行评论；请切回“预览”，或在会话产物查看器中打开代码或文本产物添加评论。
      </p>
    </>}
    {status === 'READY' && sourceMode && preview.value && preview.value.kind !== 'text' && <div className={styles.state} role="status">这个文件是二进制内容，没有可显示的源码；请使用预览或下载。</div>}
    {status === 'READY' && preview.value?.kind === 'text' && preview.value.content.trim() === '' &&
      <div className={styles.state} role="status">
        <strong>{descriptor?.kind === 'json' ? '这个 JSON 文件是空的' : '这个文件是空的'}</strong>
        <p>没有可显示的内容。可以下载原文件本地查看，或返回列表选择其他产物。</p>
        {canDownload && <button type="button" className={styles.retryButton} onClick={() => { void download(); }}>下载文件</button>}
      </div>}
    {status === 'READY' && (!sourceMode || sourceCommentable) && preview.value && (preview.value.kind !== 'text' || preview.value.content.trim() !== '') && Renderer &&
      <ArtifactRendererErrorBoundary
        resetKey={`${artifact?.artifactId ?? 'none'}:${artifact?.size ?? 0}`}
        onRetry={preview.retry}
        onDownload={canDownload ? () => { void download(); } : undefined}
      >
        <Renderer
          preview={preview.value}
          scrollRootRef={scrollRootRef}
          descriptor={descriptor}
          fileName={artifact?.name}
          relativePath={relativePath}
          size={artifact?.size}
          onDownload={canDownload ? () => { void download(); } : undefined}
          onRetry={preview.retry}
          picker={picker}
        />
      </ArtifactRendererErrorBoundary>}
    {status !== 'IDLE' && status !== 'LOADING' && status !== 'READY' && <div className={styles.state} role="alert">
      <p>{statusMessage[status]}</p>
      {(status === 'NETWORK_ERROR' || status === 'UNAVAILABLE') && <button type="button" className={styles.retryButton} onClick={preview.retry}><RefreshCw size={16} />重试</button>}
    </div>}
  </div>;
}
