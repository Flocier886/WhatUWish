import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { ArtifactReference } from '@/domain/runtime/types';
import { textByteLength } from '@/features/web-element-picker/pickerAvailability';
import { artifactTypePresentation } from '../artifactTypePresentation';
import type { ArtifactContentDataSource } from '../gateway/ArtifactContentDataSource';
import { artifactProvenanceSourceLabel, artifactProvenanceSourceTypeLabel } from '../library/artifactDisplay';
import { useOnlineStatus } from '../library/useOnlineStatus';
import {
  formatByteSize, previewCodeLanguage, previewKindMeta, previewKindSupportsSource, previewOversize,
} from '../preview/previewKindCatalog';
import { ArtifactRendererErrorBoundary } from '../renderers/ArtifactRendererErrorBoundary';
import {
  artifactRendererRegistry, previewKindSupportsLineComments, resolveArtifactPreviewDescriptor,
} from '../renderers/artifactRenderers';
import { useArtifactDownload } from '../useArtifactDownload';
import { useCopyArtifactLink } from '../viewer/useCopyArtifactLink';
import { useHtmlElementPicker } from '../viewer/useHtmlElementPicker';
import {
  resolveBinaryCardCopy, resolveViewerSurface, useViewerFeedback, viewerHeaderTypeLabel,
} from '../viewer/viewerSurface';
import { ViewerDownloadAlert, ViewerStates } from '../viewer/ViewerStates';
import { ViewerStatusLine, ViewerToolbar, ViewerModeToggle, ViewerZoomGroup } from '../viewer/ViewerToolbar';
import { SlidesPreviewProvider } from '../slides/SlidesPreviewContext';
import { SlidesToolbarControls } from '../slides/SlidesToolbarControls';
import { accessPresentation, fromReference, hasVersionHistory, isPreviewAvailable } from '../view/ArtifactView';
import { ArtifactHistoryPreview } from '../versions/ArtifactHistoryPreview';
import {
  ArtifactVersionHistoryPanel, ArtifactVersionHistoryTrigger, ArtifactVersionNoticeLine,
} from '../versions/ArtifactVersionHistoryPanel';
import { useArtifactVersionHistory } from '../versions/useArtifactVersionHistory';
import type { ArtifactBrowserItem, RecentArtifactGroup } from './artifactBrowserModel';
import { browserItemTabKey } from './artifactTabs';
import { OpenArtifactSwitcher } from './OpenArtifactSwitcher';
import type { ArtifactViewerState } from './viewState';
import { VIEWER_ZOOM_MAX, VIEWER_ZOOM_MIN, zoomIn, zoomOut } from './viewState';
import { artifactPreviewCacheKey, useArtifactPreviewCacheEntry, type ArtifactPreviewCache } from './useArtifactPreviewCache';
import styles from './ArtifactViewerPane.module.css';

export interface ArtifactViewerPaneProps {
  artifact: ArtifactReference;
  runId: string;
  primaryArtifactId?: string;
  dataSource: ArtifactContentDataSource;
  cache: ArtifactPreviewCache;
  refreshToken: number;
  viewState: ArtifactViewerState;
  onViewStateChange(patch: Partial<ArtifactViewerState>): void;
  onRefresh(): void;
  onBackToList(): void;
  listButtonRef?: RefObject<HTMLButtonElement | null>;
  recentGroups: RecentArtifactGroup[];
  onSelectArtifact(artifact: ArtifactBrowserItem): void;
  /** T-20261214-192：B 单文档 header 的已打开集合（非空即启用 B header）。 */
  documentTabs?: ArtifactBrowserItem[];
  activeDocumentKey?: string;
  onActivateDocument?(item: ArtifactBrowserItem): void;
  onCloseDocument?(item: ArtifactBrowserItem): void;
  onCloseCurrentDocument?(): void;
  onCloseOtherDocuments?(): void;
  onCloseAllDocuments?(): void;
  onPreviousDocument?(): void;
  onNextDocument?(): void;
  canPreviousDocument?: boolean;
  canNextDocument?: boolean;
  draftDocumentKeys?: ReadonlySet<string>;
  /** keep-alive 文档标签在后台时 false：暂停媒体、快照滚动，不抢焦点。 */
  active?: boolean;
  /**
   * T-20261214-213：切换器打开状态由工作区提升（关闭当前行后活动文档切换会卸载旧 Pane，
   * 局部 state 会丢 sheet/焦点）。缺省时 Pane 自己管理。
   */
  viewerSwitcherOpen?: boolean;
  onViewerSwitcherOpenChange?(open: boolean): void;
}

/** 单查看器：统一顶部命令栏、状态面、最近产物切换、预览家族与统一错误出口。 */
export function ArtifactViewerPane({
  artifact, runId, primaryArtifactId, dataSource, cache, refreshToken, viewState,
  onViewStateChange, onRefresh, onBackToList, listButtonRef, recentGroups, onSelectArtifact,
  documentTabs, activeDocumentKey, onActivateDocument, onCloseDocument, onCloseCurrentDocument,
  onCloseOtherDocuments, onCloseAllDocuments,
  onPreviousDocument, onNextDocument, canPreviousDocument = false, canNextDocument = false,
  draftDocumentKeys, active = true, viewerSwitcherOpen, onViewerSwitcherOpenChange,
}: ArtifactViewerPaneProps) {
  const view = useMemo(() => fromReference(artifact, { runId, primaryArtifactId }), [artifact, primaryArtifactId, runId]);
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
  const online = useOnlineStatus();
  const { feedback, say } = useViewerFeedback();
  const { copied, copyLink } = useCopyArtifactLink({ artifactId: view.artifactId, runId, say });
  const { state: downloadState, download } = useArtifactDownload(dataSource, boundArtifact);
  const versionHistory = useArtifactVersionHistory({
    runId,
    artifactId: view.artifactId,
    dataSource,
    initialVersionCount: view.versionCount,
    initialCurrentVersionId: view.currentVersionId,
    initialVersions: view.versions,
    discoveryEnabled: view.access.state === 'AVAILABLE',
    onCurrentRestored: onRefresh,
  });
  const historySelected = Boolean(versionHistory.selectedVersion);
  const versionEntryVisible = view.access.state === 'AVAILABLE' && versionHistory.canUseVersions
    && (hasVersionHistory(view) || versionHistory.versionCount >= 2);
  const access = accessPresentation(view);
  const descriptor = resolveArtifactPreviewDescriptor(view.preview, view.name);
  const presentation = artifactTypePresentation({ preview: descriptor, mimeType: view.mimeType });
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
    refreshToken,
  });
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
  const sourceMode = viewState.mode === 'source' && sourceCapable;
  const sourceCommentable = previewKindSupportsLineComments(descriptor?.kind);
  const recentRef = useRef<HTMLDetailsElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const scrollRootRef: RefObject<HTMLDivElement | null> = useRef<HTMLDivElement>(null);
  const switcherTriggerRef = useRef<HTMLButtonElement>(null);
  const [localSwitcherOpen, setLocalSwitcherOpen] = useState(false);
  const [toolbarSlot, setToolbarSlot] = useState<HTMLDivElement | null>(null);
  const toolbarSlotRef = useCallback((node: HTMLDivElement | null) => { setToolbarSlot(node); }, []);
  const switcherOpen = viewerSwitcherOpen ?? localSwitcherOpen;
  const onViewerSwitcherOpenChangeRef = useRef(onViewerSwitcherOpenChange);
  onViewerSwitcherOpenChangeRef.current = onViewerSwitcherOpenChange;
  const setSwitcherOpen = useCallback((next: boolean) => {
    if (onViewerSwitcherOpenChangeRef.current) onViewerSwitcherOpenChangeRef.current(next);
    else setLocalSwitcherOpen(next);
  }, []);
  const viewStateRef = useRef(viewState);
  viewStateRef.current = viewState;
  const onViewStateChangeRef = useRef(onViewStateChange);
  onViewStateChangeRef.current = onViewStateChange;
  const pendingRestoreRef = useRef(
    Boolean(viewState.scrollTop || viewState.mediaTime !== undefined || viewState.pdfPage !== undefined),
  );
  const previousActiveRef = useRef(active);
  const lastScrollRef = useRef<number | undefined>(viewState.scrollTop);

  const refreshPreview = useCallback(() => {
    onRefresh();
    say('已刷新预览');
  }, [onRefresh, say]);

  const startDownload = async () => {
    if (await download()) say('已开始下载文件');
  };
  const handleCopyLink = () => { void copyLink(); };

  const hasDocumentTabs = documentTabs !== undefined;
  const documentTabCount = documentTabs?.length ?? 0;
  const activeIndex = documentTabs
    ? documentTabs.findIndex((item) => browserItemTabKey(item) === activeDocumentKey)
    : -1;
  const previousDocument = activeIndex > 0 ? documentTabs?.[activeIndex - 1] : undefined;
  const nextDocument = activeIndex >= 0 && documentTabs && activeIndex < documentTabs.length - 1
    ? documentTabs[activeIndex + 1] : undefined;

  const pdfScroller = useCallback((): HTMLElement | null => (
    scrollRootRef.current?.querySelector<HTMLElement>('[aria-label="PDF 页面滚动区"]') ?? null
  ), []);
  const mediaElements = useCallback((): HTMLMediaElement[] => {
    if (!scrollRootRef.current) return [];
    return [...scrollRootRef.current.querySelectorAll<HTMLMediaElement>('video, audio')];
  }, []);

  /** 切走/关闭标签前快照滚动、PDF 页码与媒体位置；媒体立即暂停。 */
  const snapshotEphemeralState = useCallback(() => {
    const root = scrollRootRef.current;
    if (!root) return;
    const shell = shellRef.current;
    const pdf = pdfScroller();
    const scroller = pdf ?? root;
    const patch: Partial<ArtifactViewerState> = {};
    const scrollTop = lastScrollRef.current ?? scroller.scrollTop;
    if (scrollTop > 0) patch.scrollTop = scrollTop;
    // T-267：PDF 命令栏已上提到共享 ViewerToolbar，页码/缩放输入在 shell 内而非滚动区内。
    const pageInput = shell?.querySelector<HTMLInputElement>('input[aria-label="页码"]');
    if (pageInput) {
      const page = Number.parseInt(pageInput.value, 10);
      if (Number.isFinite(page) && page >= 1) patch.pdfPage = page;
    }
    // 缩放百分比是工具栏里唯一以 % 结尾的 aria-live 文本；不读正文。
    const liveNodes = shell?.querySelectorAll<HTMLElement>('[aria-live="polite"]') ?? [];
    for (const node of liveNodes) {
      const match = /^\s*(\d{2,3})%\s*$/.exec(node.textContent ?? '');
      if (match) { patch.pdfZoom = Number(match[1]) / 100; break; }
    }
    const [media] = mediaElements();
    if (media) {
      patch.mediaTime = Number.isFinite(media.currentTime) ? media.currentTime : 0;
      patch.mediaPaused = true;
    }
    if (Object.keys(patch).length > 0) onViewStateChangeRef.current(patch);
  }, [mediaElements, pdfScroller]);

  /** 内容 READY 后恢复滚动/媒体位置；媒体恢复后保持暂停，不自动播放。 */
  const restoreEphemeralState = useCallback(() => {
    const root = scrollRootRef.current;
    if (!root) return false;
    const state = viewStateRef.current;
    const pdf = pdfScroller();
    if (descriptor?.kind === 'pdf' && !pdf) return false;
    const scroller = pdf ?? root;
    if (state.scrollTop !== undefined && state.scrollTop > 0) {
      scroller.scrollTop = state.scrollTop;
      lastScrollRef.current = state.scrollTop;
    }
    for (const media of mediaElements()) {
      media.pause();
      if (state.mediaTime !== undefined) {
        if (media.readyState === 0) {
          media.addEventListener('loadedmetadata', () => {
            try { media.currentTime = state.mediaTime!; } catch { /* 元数据未就绪 */ }
            media.pause();
          }, { once: true });
        } else {
          try { media.currentTime = state.mediaTime; } catch { /* 浏览器拒绝 seek */ }
        }
      }
    }
    return true;
  }, [descriptor?.kind, mediaElements, pdfScroller]);

  // 活动文档滚动时同步记录位置（ref 立即更新，父状态按帧节流），隐藏前不丢位置。
  useEffect(() => {
    if (!active) return;
    const root = scrollRootRef.current;
    if (!root) return;
    let frame = 0;
    const read = () => (pdfScroller() ?? root).scrollTop;
    const onScroll = () => {
      lastScrollRef.current = read();
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        onViewStateChangeRef.current({ scrollTop: lastScrollRef.current ?? 0 });
      });
    };
    root.addEventListener('scroll', onScroll, true);
    return () => {
      const top = read();
      lastScrollRef.current = top > 0 ? top : lastScrollRef.current;
      root.removeEventListener('scroll', onScroll, true);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [active, pdfScroller, preview.status]);

  // 切走：暂停媒体并快照；切回：等 READY（PDF 等滚动区出现）后恢复。
  useEffect(() => {
    const wasActive = previousActiveRef.current;
    previousActiveRef.current = active;
    if (active) {
      if (!wasActive) pendingRestoreRef.current = true;
      return;
    }
    setSwitcherOpen(false);
    snapshotEphemeralState();
    for (const media of mediaElements()) media.pause();
  }, [active, mediaElements, setSwitcherOpen, snapshotEphemeralState]);

  useEffect(() => {
    if (!active || preview.status !== 'READY') return;
    if (!pendingRestoreRef.current) return;
    let attempts = 0;
    let frame = 0;
    const tick = () => {
      if (restoreEphemeralState()) {
        pendingRestoreRef.current = false;
        return;
      }
      attempts += 1;
      if (attempts < 30) frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [active, preview.status, restoreEphemeralState]);

  // 单标签降级或后台时不保留切换器浮层。
  useEffect(() => {
    if (documentTabCount <= 1) setSwitcherOpen(false);
  }, [documentTabCount, setSwitcherOpen]);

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
    refreshToken,
    // T-20261215-224 D4：工作区预览可能很高，确认 dock 固定在可见壳层底部，不把宿主滚动到下方。
    dockOverlay: true,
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

  const showSourcePre = surface.kind === 'ready' && sourceMode && !sourceCommentable
    && preview.value?.kind === 'text';
  const showRenderer = surface.kind === 'ready' && Boolean(Renderer) && preview.value !== undefined
    && (!sourceMode || sourceCommentable);
  const slidesKind = descriptor?.kind === 'html-slides';
  const slidesPreviewActive = slidesKind && showRenderer;

  let toolbarContext: ReactNode = null;
  if (!externalToolbar && toolbarVisible && surface.kind === 'ready') {
    const zoomable = kindMeta.zoomable && !sourceMode;
    if (slidesKind) {
      // T-20261228-502：Slides 专用缩放/全屏工具条；源码模式只保留预览/源码切换。
      toolbarContext = <>
        {sourceCapable && <ViewerModeToggle mode={sourceMode ? 'source' : 'preview'}
          onChange={(mode) => onViewStateChange({ mode })} />}
        {!sourceMode && <SlidesToolbarControls />}
        {picker.entry}
      </>;
    } else if (sourceCapable || zoomable || picker.entry) {
      toolbarContext = <>
        {sourceCapable && <ViewerModeToggle mode={sourceMode ? 'source' : 'preview'}
          onChange={(mode) => onViewStateChange({ mode })} />}
        {zoomable && <ViewerZoomGroup
          zoomPercent={viewState.zoom * 100}
          canZoomOut={viewState.zoom > VIEWER_ZOOM_MIN + 0.001}
          canZoomIn={viewState.zoom < VIEWER_ZOOM_MAX - 0.001}
          fit={{
            label: '适应宽度',
            pressed: viewState.fitWidth,
            iconOnly: true,
            onToggle: () => onViewStateChange({ fitWidth: !viewState.fitWidth }),
          }}
          onZoomOut={() => onViewStateChange({ zoom: zoomOut(viewState.zoom), fitWidth: false })}
          onZoomIn={() => onViewStateChange({ zoom: zoomIn(viewState.zoom), fitWidth: false })}
        />}
        {picker.entry}
      </>;
    }
  }

  return <SlidesPreviewProvider resetKey={`${view.artifactId}:${view.size ?? 0}`}>
  <div ref={shellRef} className={styles.shell} data-testid={active ? 'artifact-viewer-shell' : undefined}>
    <header className={styles.header} data-multi-tab={documentTabCount > 1 ? 'true' : undefined}>
      <button ref={listButtonRef} type="button" className={styles.backButton} aria-label="全部产物" onClick={onBackToList}>
        <ArrowLeft size={15} aria-hidden="true" /><span>全部产物</span>
      </button>
      <div className={styles.identity}>
        <div className={styles.titleRow}>
          <strong className={styles.name} title={view.name} tabIndex={-1} data-artifact-document-title
            data-no-details={!surface.showChrome || undefined}>{view.name}</strong>
        </div>
        <p>{[headerTypeLabel, sizeLabel, view.primary ? '主产物' : undefined].filter(Boolean).join(' · ') || '类型未知'}</p>
      </div>
      <div className={styles.actions}>
        {versionEntryVisible && <ArtifactVersionHistoryTrigger
          count={Math.max(view.versionCount ?? 0, versionHistory.versionCount)}
          open={versionHistory.panelOpen}
          onToggle={versionHistory.togglePanel}
        />}
        {hasDocumentTabs && documentTabCount > 1 && <>
          <span className={styles.pageNav}>
            <button type="button" className={styles.navButton}
              aria-label={previousDocument ? `上一个产物：${previousDocument.view.name}` : '上一个产物'}
              title={previousDocument ? `上一个产物：${previousDocument.view.name}` : '上一个产物'}
              disabled={!canPreviousDocument}
              onClick={onPreviousDocument}><ChevronLeft size={15} aria-hidden="true" /></button>
            <span className={styles.docIndex}>{activeIndex >= 0 ? activeIndex + 1 : 1} / {documentTabCount}</span>
            <button type="button" className={styles.navButton}
              aria-label={nextDocument ? `下一个产物：${nextDocument.view.name}` : '下一个产物'}
              title={nextDocument ? `下一个产物：${nextDocument.view.name}` : '下一个产物'}
              disabled={!canNextDocument}
              onClick={onNextDocument}><ChevronRight size={15} aria-hidden="true" /></button>
          </span>
          <button ref={switcherTriggerRef} type="button" className={styles.switcherTrigger}
            aria-expanded={switcherOpen} aria-controls="open-artifact-switcher" aria-haspopup="dialog"
            aria-label={`已打开 ${documentTabCount} 个产物，打开切换器`}
            title="已打开的产物"
            onClick={() => setSwitcherOpen(!switcherOpen)}>
            <span className={styles.switcherLabel}>已打开</span>
            <span className={styles.switcherCount}>{documentTabCount}</span>
            <ChevronDown size={12} aria-hidden="true" />
          </button>
        </>}
        {hasDocumentTabs && <button type="button" className={styles.closeCurrent}
          aria-label="关闭当前产物" title="关闭当前产物"
          onClick={onCloseCurrentDocument}><X size={16} /></button>}
        {!hasDocumentTabs && recentGroups.length > 0 && <details ref={recentRef} className={styles.recent}>
          <summary aria-label="最近产物" title="最近产物">
            <span>最近产物</span><ChevronDown size={13} aria-hidden="true" />
          </summary>
          <div className={styles.recentMenu} role="group" aria-label="最近产物"
            onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); recentRef.current?.removeAttribute('open'); } }}>
            {recentGroups.map((group) => <div key={group.title} className={styles.recentGroup}>
              <p className={styles.recentTitle}>{group.title}</p>
              {group.items.map((item) => <button
                key={item.key}
                type="button"
                data-recent-artifact={item.view.artifactId}
                aria-current={item.view.artifactId === view.artifactId ? 'true' : undefined}
                onClick={() => {
                  recentRef.current?.removeAttribute('open');
                  onSelectArtifact(item);
                }}
              >
                <span className={styles.recentName}>{item.view.name}</span>
                <small>{[item.presentation.label, item.view.primary ? '主产物' : ''].filter(Boolean).join(' · ')}</small>
              </button>)}
            </div>)}
          </div>
        </details>}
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

    <div ref={scrollRootRef} className={slidesPreviewActive ? `${styles.previewArea} ${styles.slidesPreviewArea}` : styles.previewArea}
      role="region" aria-label="产物预览内容" tabIndex={0}
      data-slides-preview={slidesPreviewActive ? 'true' : undefined}
      data-testid={active ? 'artifact-reader-scroll-root' : undefined}>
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
            <pre className={styles.source} data-testid={active ? 'artifact-source' : undefined}>{preview.value?.kind === 'text' ? preview.value.content : ''}</pre>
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
              zoom={viewState.zoom}
              fitWidth={viewState.fitWidth}
              expandedPaths={viewState.expandedPaths}
              onTogglePath={(path: string) => onViewStateChange({
                expandedPaths: viewState.expandedPaths.includes(path)
                  ? viewState.expandedPaths.filter((item) => item !== path)
                  : [...viewState.expandedPaths, path],
              })}
              onExpandedPathsChange={(expandedPaths: string[]) => onViewStateChange({ expandedPaths })}
              onStatus={say}
              toolbarSlot={externalToolbar ? toolbarSlot : undefined}
              wrap={viewState.wrap}
              onWrapChange={(wrap: boolean) => onViewStateChange({ wrap })}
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
        <div><dt>文件名</dt><dd>{view.name}</dd></div>
        {sourceLabel && <div><dt>来源</dt><dd>{sourceLabel}</dd></div>}
        {sourceTypeLabel && <div><dt>来源类型</dt><dd>{sourceTypeLabel}</dd></div>}
        <div><dt>文件类型</dt><dd>{binaryCopy?.typeLabel ?? presentation.label}</dd></div>
        <div><dt>访问状态</dt><dd>{access.title}</dd></div>
        {descriptor?.kind === 'code' && previewCodeLanguage(descriptor) && <div><dt>语言</dt><dd>{previewCodeLanguage(descriptor)}</dd></div>}
      </dl>
    </details>}

    {hasDocumentTabs && documentTabCount > 1 && <OpenArtifactSwitcher
      open={switcherOpen}
      triggerRef={switcherTriggerRef}
      tabs={documentTabs ?? []}
      activeKey={activeDocumentKey}
      draftKeys={draftDocumentKeys}
      onClose={() => setSwitcherOpen(false)}
      onActivate={(item) => { setSwitcherOpen(false); onActivateDocument?.(item); }}
      onCloseTab={(item) => onCloseDocument?.(item)}
      onCloseOthers={() => onCloseOtherDocuments?.()}
      onCloseAll={() => onCloseAllDocuments?.()}
    />}
    {picker.live}
  </div>
  </SlidesPreviewProvider>;
}
