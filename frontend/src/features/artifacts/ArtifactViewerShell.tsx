import {
  AlertCircle, ChevronDown, Download, Info, Lock, RefreshCw,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { ArtifactReference } from '@/domain/runtime/types';
import { ArtifactPreviewContent, type ArtifactPreviewSnapshot } from './ArtifactPreviewContent';
import { artifactTypePresentation } from './artifactTypePresentation';
import { artifactProvenanceSourceLabel, artifactProvenanceSourceTypeLabel } from './library/artifactDisplay';
import type { ArtifactContentDataSource } from './gateway/ArtifactContentDataSource';
import { artifactRendererRegistry, resolveArtifactPreviewDescriptor } from './renderers/artifactRenderers';
import { useArtifactDownload } from './useArtifactDownload';
import { accessPresentation, fromReference, hasVersionHistory, isPreviewAvailable } from './view/ArtifactView';
import { useHtmlElementPicker } from './viewer/useHtmlElementPicker';
import { ArtifactHistoryPreview } from './versions/ArtifactHistoryPreview';
import {
  ArtifactVersionHistoryPanel, ArtifactVersionHistoryTrigger, ArtifactVersionNoticeLine,
} from './versions/ArtifactVersionHistoryPanel';
import { useArtifactVersionHistory } from './versions/useArtifactVersionHistory';
import styles from './ArtifactViewerShell.module.css';

export interface ArtifactViewerShellProps {
  artifact: ArtifactReference;
  runId: string;
  dataSource: ArtifactContentDataSource;
  onDownloaded?(): void;
  /** RunCompletedPayload.primaryArtifactId；view.primary 缺失时用于主产物判定。 */
  primaryArtifactId?: string;
  /** 嵌在 host/工具详情里时由外层 header 提供唯一标题，viewer 不再重复 h2。 */
  embedded?: boolean;
  /** 有列表上下文时提供返回入口；独立/嵌入式查看器可不传。 */
  onBackToList?(): void;
}

function formatSize(size?: number): string | undefined {
  if (size === undefined) return undefined;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

/** 唯一产物查看器：只在 host 产物 tab / 工具过程内联，不再自带放大模态。 */
export function ArtifactViewerShell(props: ArtifactViewerShellProps) {
  const { artifact, runId, dataSource, onDownloaded, primaryArtifactId, embedded = false, onBackToList } = props;
  const view = useMemo(() => fromReference(artifact, { runId, primaryArtifactId }), [artifact, primaryArtifactId, runId]);
  const [retryToken, setRetryToken] = useState(0);
  const boundArtifact = useMemo<ArtifactReference>(() => ({
    ...artifact,
    runId,
    name: view.name,
    artifactType: view.artifactType,
    mimeType: view.mimeType,
    size: view.size,
    summary: view.summary,
    visibility: view.visibility,
    accessState: view.access.state,
    previewSupported: view.capabilities.preview,
    downloadSupported: view.capabilities.download,
    preview: view.preview,
  }), [artifact, runId, view]);
  const { state: downloadState, download } = useArtifactDownload(dataSource, boundArtifact);
  const versionHistory = useArtifactVersionHistory({
    runId,
    artifactId: view.artifactId,
    dataSource,
    initialVersionCount: view.versionCount,
    initialCurrentVersionId: view.currentVersionId,
    initialVersions: view.versions,
    discoveryEnabled: view.access.state === 'AVAILABLE',
    onCurrentRestored: () => setRetryToken((value) => value + 1),
  });
  const historySelected = Boolean(versionHistory.selectedVersion);
  const versionEntryVisible = view.access.state === 'AVAILABLE' && versionHistory.canUseVersions
    && (hasVersionHistory(view) || versionHistory.versionCount >= 2);
  const access = accessPresentation(view);
  const descriptor = useMemo(
    () => resolveArtifactPreviewDescriptor(view.preview, view.name),
    [view.name, view.preview],
  );
  const Renderer = descriptor ? artifactRendererRegistry.resolve(descriptor) : undefined;
  const declaredOversize = view.previewUnavailable;
  const previewReady = isPreviewAvailable(view) && view.capabilities.preview && Boolean(Renderer)
    && !declaredOversize;
  const sizeLabel = formatSize(view.size);
  const oversizeSizeLabel = formatSize(declaredOversize?.size);
  const oversizeLimitLabel = formatSize(declaredOversize?.limit);
  const typePresentation = artifactTypePresentation({ preview: descriptor, mimeType: view.mimeType });
  const sourceLabel = artifactProvenanceSourceLabel(view.provenance.sourceName);
  const sourceTypeLabel = artifactProvenanceSourceTypeLabel(view.provenance.sourceType);
  const TypeIcon = typePresentation.icon;
  const [viewMode, setViewMode] = useState<'preview' | 'source'>('preview');
  useEffect(() => { setViewMode('preview'); }, [view.artifactId]);
  const sourceCapable = typePresentation.sourceCapable && view.access.state === 'AVAILABLE'
    && view.capabilities.preview && Boolean(view.preview) && Boolean(Renderer) && !declaredOversize;
  const previewKey = `${view.artifactId}:${retryToken}`;
  const [previewSnapshotState, setPreviewSnapshotState] = useState<{ key: string; snapshot: ArtifactPreviewSnapshot }>();
  const previewSnapshot = previewSnapshotState?.key === previewKey ? previewSnapshotState.snapshot : undefined;
  const picker = useHtmlElementPicker({
    artifactId: view.artifactId,
    previewKind: descriptor?.kind,
    accessAvailable: view.access.state === 'AVAILABLE',
    historySelected,
    viewMode,
    previewReady: previewSnapshot?.status === 'READY'
      && previewSnapshot.contentKind === 'text' && !previewSnapshot.empty,
    contentBytes: previewSnapshot?.contentBytes ?? 0,
    refreshToken: retryToken,
  });

  const startDownload = async () => {
    if (await download()) onDownloaded?.();
  };

  return <div className={styles.shell} data-testid="artifact-viewer-shell">
    <header className={styles.header}>
      <span className={styles.icon} data-tone={typePresentation.tone} aria-hidden="true"><TypeIcon size={18} /></span>
      <div className={styles.identity}>
        {!embedded && <div className={styles.titleRow}><h2 className={styles.name}>{view.name}</h2></div>}
        <p>{[typePresentation.label, sizeLabel].filter(Boolean).join(' · ') || '类型未知'}</p>
      </div>
      <div className={styles.actions}>
        {picker.entry}
        {versionEntryVisible && <ArtifactVersionHistoryTrigger
          count={Math.max(view.versionCount ?? 0, versionHistory.versionCount)}
          open={versionHistory.panelOpen}
          onToggle={versionHistory.togglePanel}
        />}
        {!historySelected && access.canDownload && <button type="button" aria-label={`下载文件 ${view.name}`}
          title={downloadState === 'ERROR' ? '下载失败，点击重试' : '下载文件'}
          disabled={downloadState === 'LOADING'} onClick={() => { void startDownload(); }}>
          <Download size={17} />
        </button>}
      </div>
    </header>

    {versionHistory.panelOpen && <ArtifactVersionHistoryPanel history={versionHistory} />}
    {!versionHistory.panelOpen && <ArtifactVersionNoticeLine notice={versionHistory.notice} onDismiss={versionHistory.dismissNotice} />}

    {sourceCapable && !historySelected && <div className={styles.modeBar} role="group" aria-label="查看方式">
      <button type="button" aria-pressed={viewMode === 'preview'} onClick={() => setViewMode('preview')}>预览</button>
      <button type="button" aria-pressed={viewMode === 'source'} onClick={() => setViewMode('source')}>源码</button>
    </div>}

    {downloadState === 'ERROR' && <p className={styles.downloadError} role="alert">下载失败，请重试</p>}

    {view.access.state !== 'AVAILABLE' && <div className={`${styles.accessBanner} ${styles[access.tone]}`} role="alert">
      <div className={styles.accessCopy}>
        <span className={styles.accessIcon} aria-hidden="true">
          {view.access.state === 'FORBIDDEN' ? <Lock size={16} /> : <AlertCircle size={16} />}
        </span>
        <div>
          <strong>{access.title}</strong>
          <p>{access.message}</p>
        </div>
      </div>
      <div className={styles.accessActions}>
        {access.canRetry && <button type="button" onClick={() => setRetryToken((value) => value + 1)}><RefreshCw size={15} />重试</button>}
        {access.canDownload && <button type="button" onClick={() => { void startDownload(); }}><Download size={15} />下载</button>}
      </div>
    </div>}

    {picker.banner}
    {picker.notice}

    <div className={styles.previewArea}>
      {picker.reasonBar}
      {versionHistory.selectedVersion
        ? <ArtifactHistoryPreview
            history={versionHistory}
            version={versionHistory.selectedVersion}
            artifact={boundArtifact}
            view={view}
            runId={runId}
            dataSource={dataSource}
          />
        : <>
            {previewReady && <ArtifactPreviewContent key={previewKey} artifact={boundArtifact} dataSource={dataSource} className={styles.preview} viewMode={viewMode} picker={picker.mount} onPreviewStateChange={(snapshot) => setPreviewSnapshotState({ key: previewKey, snapshot })} />}
            {view.access.state === 'AVAILABLE' && declaredOversize && <div className={styles.note} role="status" data-testid="artifact-oversize">
              <Info size={18} />
              <strong>文件过大，未加载预览</strong>
              <p>
                当前文件 {oversizeSizeLabel ?? '大小未知'}
                {oversizeLimitLabel ? `，该类型预览上限为 ${oversizeLimitLabel}` : ''}。下载后可本地查看。
              </p>
              <div className={styles.oversizeActions}>
                {access.canDownload && <button type="button" onClick={() => { void startDownload(); }}><Download size={15} />下载文件</button>}
                {onBackToList && <button type="button" onClick={onBackToList}>返回列表</button>}
              </div>
            </div>}
            {view.access.state === 'AVAILABLE' && !declaredOversize && !view.preview && <div className={styles.note} role="status">
              <Info size={18} />
              <p>此格式暂不支持预览{access.canDownload ? '，可下载后查看。' : '。'}</p>
            </div>}
            {view.access.state === 'AVAILABLE' && !declaredOversize && view.preview && !Renderer && <div className={styles.note} role="status">
              <Info size={18} />
              <p>当前客户端不支持在线预览此格式{access.canDownload ? '，可下载后查看。' : '。'}</p>
            </div>}
          </>}
    </div>

    {picker.dock}

    <details className={styles.details}>
      <summary><ChevronDown size={14} />详情</summary>
      <dl>
        {sourceLabel && <div><dt>来源</dt><dd>{sourceLabel}</dd></div>}
        {sourceTypeLabel && <div><dt>来源类型</dt><dd>{sourceTypeLabel}</dd></div>}
        <div><dt>文件类型</dt><dd>{typePresentation.label}</dd></div>
        <div><dt>访问状态</dt><dd>{access.title}</dd></div>
      </dl>
    </details>
    {picker.live}
  </div>;
}
