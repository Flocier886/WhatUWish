import { ArrowLeft, ChevronDown } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ArtifactReference } from '@/domain/runtime/types';
import { textByteLength } from '@/features/web-element-picker/pickerAvailability';
import { artifactTypePresentation } from './artifactTypePresentation';
import type { ArtifactContentDataSource } from './gateway/ArtifactContentDataSource';
import { artifactProvenanceSourceLabel, artifactProvenanceSourceTypeLabel } from './library/artifactDisplay';
import { useOnlineStatus } from './library/useOnlineStatus';
import {
  formatByteSize, previewCodeLanguage, previewKindMeta, previewKindSupportsSource, previewOversize,
} from './preview/previewKindCatalog';
import { ArtifactRendererErrorBoundary } from './renderers/ArtifactRendererErrorBoundary';
import {
  artifactRendererRegistry, previewKindSupportsLineComments, resolveArtifactPreviewDescriptor,
} from './renderers/artifactRenderers';
import { useArtifactDownload } from './useArtifactDownload';
import { useCopyArtifactLink } from './viewer/useCopyArtifactLink';
import { useHtmlElementPicker } from './viewer/useHtmlElementPicker';
import {
  resolveBinaryCardCopy, resolveViewerSurface, useViewerFeedback, viewerHeaderTypeLabel,
} from './viewer/viewerSurface';
import { ViewerDownloadAlert, ViewerStates } from './viewer/ViewerStates';
import { ViewerModeToggle, ViewerStatusLine, ViewerToolbar, ViewerZoomGroup } from './viewer/ViewerToolbar';
import { accessPresentation, fromReference, hasVersionHistory, isPreviewAvailable } from './view/ArtifactView';
import { ArtifactHistoryPreview } from './versions/ArtifactHistoryPreview';
import {
  ArtifactVersionHistoryPanel, ArtifactVersionHistoryTrigger, ArtifactVersionNoticeLine,
} from './versions/ArtifactVersionHistoryPanel';
import { useArtifactVersionHistory } from './versions/useArtifactVersionHistory';
import { artifactPreviewCacheKey, createArtifactPreviewCache, releaseAllCachedPreviews, useArtifactPreviewCacheEntry } from './workspace/useArtifactPreviewCache';
import { zoomIn, zoomOut, VIEWER_ZOOM_MAX, VIEWER_ZOOM_MIN } from './workspace/viewState';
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

/** 唯一产物查看器：只在 host 产物 tab / 工具过程内联，不再自带放大模态。 */
export function ArtifactViewerShell(props: ArtifactViewerShellProps) {
  const { artifact, runId, dataSource, onDownloaded, primaryArtifactId, embedded = false, onBackToList } = props;
  const view = useMemo(() => fromReference(artifact, { runId, primaryArtifactId }), [artifact, primaryArtifactId, runId]);
  const [retryToken, setRetryToken] = useState(0);
  const [viewMode, setViewMode] = useState<'preview' | 'source'>('preview');
  const [zoom, setZoom] = useState(1);
  const [fitWidth, setFitWidth] = useState(false);
  const [wrap, setWrap] = useState(false);
  const [expandedPaths, setExpandedPaths] = useState<string[]>(['$']);
  const [toolbarSlot, setToolbarSlot] = useState<HTMLDivElement | null>(null);
  const scrollRootRef = useRef<HTMLDivElement>(null);
  const toolbarSlotRef = useCallback((node: HTMLDivElement | null) => { setToolbarSlot(node); }, []);
  const cacheRef = useRef<ReturnType<typeof createArtifactPreviewCache> | null>(null);
  if (!cacheRef.current) cacheRef.current = createArtifactPreviewCache();
  const cache = cacheRef.current;
  const online = useOnlineStatus();
  const { feedback, say } = useViewerFeedback();
  const { copied, copyLink } = useCopyArtifactLink({ artifactId: view.artifactId, runId, say });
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
  const presentation = artifactTypePresentation({ preview: descriptor, mimeType: view.mimeType });
  const TypeIcon = presentation.icon;
  const kindMeta = previewKindMeta(descriptor?.kind);
  const Renderer = descriptor ? artifactRendererRegistry.resolve(descriptor) : undefined;
  const declaredOversize = view.previewUnavailable;
  const oversize = previewOversize(descriptor?.kind, view.size);
  const previewOpen = isPreviewAvailable(view) && view.capabilities.preview && Boolean(Renderer)
    && !oversize.oversize && !declaredOversize;
  const preview = useArtifactPreviewCacheEntry({
    cacheKey: artifactPreviewCacheKey(runId, view.artifactId),
    artifact: boundArtifact,
    open: previewOpen,
    supported: Boolean(Renderer),
    oversize: oversize.oversize,
    dataSource,
    cache,
    refreshToken: retryToken,
  });
  useEffect(() => () => { releaseAllCachedPreviews(cache); }, [cache]);
  useEffect(() => {
    setViewMode('preview');
    setZoom(1);
    setFitWidth(false);
    setWrap(false);
    setExpandedPaths(['$']);
    setToolbarSlot(null);
  }, [view.artifactId]);

  const surface = resolveViewerSurface({
    view,
    descriptor,
    hasRenderer: Boolean(Renderer),
    previewStatus: preview.status,
    previewValue: preview.value,
    previewSize: preview.size,
    previewUnsupported: preview.status === 'UNSUPPORTED',
    declaredOversize,
    precheckOversize: oversize,
    online,
  });
  const sourceCapable = previewKindSupportsSource(descriptor?.kind) && Boolean(descriptor)
    && view.access.state === 'AVAILABLE' && view.capabilities.preview && Boolean(Renderer)
    && !declaredOversize && !oversize.oversize && !historySelected
    && surface.kind === 'ready' && !surface.jsonInvalid;
  const sourceMode = viewMode === 'source' && sourceCapable;
  const sourceCommentable = previewKindSupportsLineComments(descriptor?.kind);
  const refreshPreview = useCallback(() => {
    setRetryToken((value) => value + 1);
    say('已刷新预览');
  }, [say]);

  const startDownload = async () => {
    if (await download()) {
      onDownloaded?.();
      say('已开始下载文件');
    }
  };
  const handleCopyLink = () => { void copyLink(); };

  const pickerPreviewReady = surface.kind === 'ready' && preview.value?.kind === 'text'
    && preview.value.content.trim() !== '' && !surface.jsonInvalid;
  const pickerContentBytes = useMemo(
    () => (preview.value?.kind === 'text' ? textByteLength(preview.value.content) : 0),
    [preview.value],
  );
  const picker = useHtmlElementPicker({
    artifactId: view.artifactId,
    previewKind: descriptor?.kind,
    accessAvailable: view.access.state === 'AVAILABLE',
    historySelected,
    viewMode: sourceMode ? 'source' : 'preview',
    previewReady: pickerPreviewReady,
    contentBytes: pickerContentBytes,
    refreshToken: retryToken,
  });

  const binaryCopy = surface.kind === 'binary'
    ? resolveBinaryCardCopy({ view, descriptor, presentation, surface })
    : undefined;
  const headerTypeLabel = viewerHeaderTypeLabel({ descriptor, presentation, surface, binaryCopy });
  const sizeLabel = formatByteSize(view.size);
  const sourceLabel = artifactProvenanceSourceLabel(view.provenance.sourceName);
  const sourceTypeLabel = artifactProvenanceSourceTypeLabel(view.provenance.sourceType);
  const toolbarVisible = !historySelected && surface.showChrome;
  const canDownload = access.canDownload;
  const toolbarDownloadVisible = toolbarVisible && canDownload && !surface.contentOwnsDownload;
  const externalToolbar = toolbarVisible && surface.kind === 'ready' && Boolean(Renderer)
    && (descriptor?.kind === 'pdf' || descriptor?.kind === 'pptx') && !sourceMode;

  let toolbarContext: ReactNode = null;
  if (!externalToolbar && toolbarVisible && surface.kind === 'ready') {
    const zoomable = kindMeta.zoomable && !sourceMode;
    if (sourceCapable || zoomable || picker.entry) {
      toolbarContext = <>
        {sourceCapable && <ViewerModeToggle mode={sourceMode ? 'source' : 'preview'}
          onChange={(mode) => setViewMode(mode)} />}
        {zoomable && <ViewerZoomGroup
          zoomPercent={zoom * 100}
          canZoomOut={zoom > VIEWER_ZOOM_MIN + 0.001}
          canZoomIn={zoom < VIEWER_ZOOM_MAX - 0.001}
          fit={{
            label: '适应宽度',
            pressed: fitWidth,
            iconOnly: true,
            onToggle: () => setFitWidth((value) => !value),
          }}
          onZoomOut={() => { setZoom((value) => zoomOut(value)); setFitWidth(false); }}
          onZoomIn={() => { setZoom((value) => zoomIn(value)); setFitWidth(false); }}
        />}
        {picker.entry}
      </>;
    }
  }

  const showSourcePre = surface.kind === 'ready' && sourceMode && !sourceCommentable
    && preview.value?.kind === 'text';
  const showRenderer = surface.kind === 'ready' && Boolean(Renderer) && preview.value !== undefined
    && (!sourceMode || sourceCommentable);

  return <div className={styles.shell} data-testid="artifact-viewer-shell">
    <header className={styles.header}>
      {onBackToList && <button type="button" className={styles.backButton} onClick={onBackToList}>
        <ArrowLeft size={15} aria-hidden="true" /><span>全部产物</span>
      </button>}
      <span className={styles.icon} data-tone={presentation.tone} aria-hidden="true"><TypeIcon size={18} /></span>
      <div className={styles.identity}>
        {!embedded && <div className={styles.titleRow}><h2 className={styles.name}>{view.name}</h2></div>}
        <p>{[headerTypeLabel, sizeLabel].filter(Boolean).join(' · ') || '类型未知'}</p>
      </div>
      <div className={styles.actions}>
        {versionEntryVisible && <ArtifactVersionHistoryTrigger
          count={Math.max(view.versionCount ?? 0, versionHistory.versionCount)}
          open={versionHistory.panelOpen}
          onToggle={versionHistory.togglePanel}
        />}
      </div>
    </header>

    {versionHistory.panelOpen && <ArtifactVersionHistoryPanel history={versionHistory} />}
    {!versionHistory.panelOpen && <ArtifactVersionNoticeLine notice={versionHistory.notice} onDismiss={versionHistory.dismissNotice} />}

    {toolbarVisible && <ViewerToolbar
      context={externalToolbar ? undefined : toolbarContext}
      contextRef={externalToolbar ? toolbarSlotRef : undefined}
      showCopyLink={surface.copyLinkCapable}
      copied={copied}
      onCopyLink={handleCopyLink}
      showRefresh={surface.refreshable}
      refreshing={surface.kind === 'loading'}
      onRefresh={refreshPreview}
      showDownload={toolbarDownloadVisible}
      downloadState={downloadState}
      downloadName={view.name}
      offline={!online}
      onDownload={() => { void startDownload(); }}
    />}
    {toolbarVisible && <ViewerStatusLine message={feedback} />}
    {toolbarVisible && downloadState === 'ERROR' && surface.kind !== 'binary' && <ViewerDownloadAlert />}

    {picker.banner}
    {picker.notice}

    <div ref={scrollRootRef} className={styles.previewArea} data-testid="artifact-reader-scroll-root">
      {picker.reasonBar}
      {historySelected
        ? <ArtifactHistoryPreview
            history={versionHistory}
            version={versionHistory.selectedVersion!}
            artifact={boundArtifact}
            view={view}
            runId={runId}
            dataSource={dataSource}
          />
        : <>
          <ViewerStates
            surface={surface}
            view={view}
            presentation={presentation}
            binaryCopy={binaryCopy}
            downloadState={downloadState}
            canDownload={canDownload}
            onDownload={() => { void startDownload(); }}
            onRetry={refreshPreview}
            onBack={onBackToList}
          />

          {showSourcePre && <>
            <pre className={styles.source} data-testid="artifact-source">{preview.value?.kind === 'text' ? preview.value.content : ''}</pre>
            <p className={styles.sourceNotice} role="status">
              当前格式的源码模式暂不支持代码行评论；请切回“预览”，或在会话产物查看器中打开代码或文本产物添加评论。
            </p>
          </>}

          {showRenderer && Renderer && <ArtifactRendererErrorBoundary
            resetKey={`${view.artifactId}:${view.size ?? 0}`}
            onRetry={refreshPreview}
            onDownload={canDownload ? () => { void startDownload(); } : undefined}
          >
            <Renderer
              preview={preview.value!}
              scrollRootRef={scrollRootRef}
              descriptor={descriptor ?? undefined}
              fileName={view.name}
              relativePath={view.relativePath}
              size={view.size}
              zoom={zoom}
              fitWidth={fitWidth}
              expandedPaths={expandedPaths}
              onTogglePath={(path: string) => setExpandedPaths((paths) => (
                paths.includes(path) ? paths.filter((item) => item !== path) : [...paths, path]
              ))}
              onExpandedPathsChange={(paths: string[]) => setExpandedPaths(paths)}
              onStatus={say}
              toolbarSlot={externalToolbar ? toolbarSlot : undefined}
              wrap={wrap}
              onWrapChange={(nextWrap: boolean) => setWrap(nextWrap)}
              onDownload={canDownload ? () => { void startDownload(); } : undefined}
              onRetry={refreshPreview}
              picker={picker.mount}
            />
          </ArtifactRendererErrorBoundary>}
        </>}
    </div>

    {picker.dock}

    {surface.showChrome && <details className={styles.details}>
      <summary><ChevronDown size={14} />详情</summary>
      <dl>
        {sourceLabel && <div><dt>来源</dt><dd>{sourceLabel}</dd></div>}
        {sourceTypeLabel && <div><dt>来源类型</dt><dd>{sourceTypeLabel}</dd></div>}
        <div><dt>文件类型</dt><dd>{binaryCopy?.typeLabel ?? presentation.label}</dd></div>
        <div><dt>访问状态</dt><dd>{access.title}</dd></div>
        {descriptor?.kind === 'code' && previewCodeLanguage(descriptor) && <div><dt>语言</dt><dd>{previewCodeLanguage(descriptor)}</dd></div>}
      </dl>
    </details>}
    {picker.live}
  </div>;
}
