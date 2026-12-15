import {
  AlertCircle, ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, Copy, Download, Info, Lock,
  Maximize2, Minus, Plus, RefreshCw, X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { ArtifactReference } from '@/domain/runtime/types';
import { artifactTypePresentation } from '../artifactTypePresentation';
import { copyText } from '../clipboard';
import type { ArtifactContentDataSource } from '../gateway/ArtifactContentDataSource';
import { artifactProvenanceSourceLabel, artifactProvenanceSourceTypeLabel } from '../library/artifactDisplay';
import {
  formatByteSize, previewCodeLanguage, previewKindMeta, previewKindSupportsSource, previewOversize,
} from '../preview/previewKindCatalog';
import { ArtifactRendererErrorBoundary } from '../renderers/ArtifactRendererErrorBoundary';
import { artifactRendererRegistry, previewKindSupportsLineComments, resolveArtifactPreviewDescriptor } from '../renderers/artifactRenderers';
import { useArtifactDownload } from '../useArtifactDownload';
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
import { zoomIn, zoomLabel, zoomOut } from './viewState';
import { artifactPreviewCacheKey, useArtifactPreviewCacheEntry, type ArtifactPreviewCache } from './useArtifactPreviewCache';
import { textByteLength } from '@/features/web-element-picker/pickerAvailability';
import { useHtmlElementPicker } from '../viewer/useHtmlElementPicker';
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

const statusCopy: Record<string, string> = {
  FORBIDDEN: '你当前没有权限访问这个文件。',
  NOT_FOUND: '这个文件不存在或已被删除。',
  UNAVAILABLE: '预览服务暂时不可用，请稍后重试。',
  NETWORK_ERROR: '预览服务暂时不可用，请稍后重试。',
  OVERSIZE: '文件超过预览上限。',
  UNSUPPORTED: '当前客户端不支持在线预览此格式。',
};

/** 单查看器：统一工具栏、最近产物切换、预览家族与统一错误出口。 */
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
    refreshToken,
  });
  const sourceCapable = previewKindSupportsSource(descriptor?.kind) && view.access.state === 'AVAILABLE'
    && view.capabilities.preview && Boolean(Renderer) && !historySelected && !declaredOversize;
  const sourceMode = viewState.mode === 'source';
  const sourceCommentable = previewKindSupportsLineComments(descriptor?.kind);
  const [feedback, setFeedback] = useState('');
  const feedbackTimer = useRef<number | undefined>(undefined);
  const recentRef = useRef<HTMLDetailsElement>(null);

  const say = (message: string) => {
    setFeedback(message);
    if (feedbackTimer.current) window.clearTimeout(feedbackTimer.current);
    feedbackTimer.current = window.setTimeout(() => setFeedback(''), 2600);
  };
  useEffect(() => () => { if (feedbackTimer.current) window.clearTimeout(feedbackTimer.current); }, []);

  const startDownload = async () => {
    if (await download()) say('已开始下载');
    else say('下载失败，请重试');
  };

  const copyName = async () => {
    say(await copyText(view.name) ? '已复制产物名称' : '复制名称失败');
  };

  const readyText = preview.status === 'READY' && preview.value?.kind === 'text' ? preview.value.content : undefined;
  // T-139d：pdf-range 也是可渲染的 READY 值；只有空文本不进入 renderer。
  const readyRenderable = preview.status === 'READY' && preview.value !== undefined
    && (preview.value.kind !== 'text' || preview.value.content.trim() !== '');
  const sizeLabel = formatByteSize(view.size);
  // HEAD 在 size 缺失时发现超限：preview.status=OVERSIZE，但 oversize.oversize 仍为 false。
  const discoveredOversize = preview.status === 'OVERSIZE';
  const oversizeLimit = declaredOversize?.limit ?? oversize.limit
    ?? previewOversize(descriptor?.kind, preview.size).limit;
  const oversizeSizeLabel = formatByteSize(declaredOversize?.size ?? preview.size ?? view.size);
  const showOversize = view.access.state === 'AVAILABLE'
    && (Boolean(declaredOversize) || oversize.oversize || discoveredOversize);
  const sourceLabel = artifactProvenanceSourceLabel(view.provenance.sourceName);
  const sourceTypeLabel = artifactProvenanceSourceTypeLabel(view.provenance.sourceType);
  const scrollRootRef: RefObject<HTMLDivElement | null> = useRef<HTMLDivElement>(null);
  const switcherTriggerRef = useRef<HTMLButtonElement>(null);
  const [localSwitcherOpen, setLocalSwitcherOpen] = useState(false);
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
    const pdf = pdfScroller();
    const scroller = pdf ?? root;
    const patch: Partial<ArtifactViewerState> = {};
    const scrollTop = lastScrollRef.current ?? scroller.scrollTop;
    if (scrollTop > 0) patch.scrollTop = scrollTop;
    const pageInput = root.querySelector<HTMLInputElement>('input[aria-label="页码"]');
    if (pageInput) {
      const page = Number.parseInt(pageInput.value, 10);
      if (Number.isFinite(page) && page >= 1) patch.pdfPage = page;
    }
    // pdfjs 的缩放百分比是工具栏里唯一以 % 结尾的 aria-live 文本；不读正文。
    for (const node of root.querySelectorAll<HTMLElement>('[aria-live="polite"]')) {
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

  const showZoom = kindMeta.zoomable && previewOpen && !historySelected;
  const errorStatus = preview.status !== 'IDLE' && preview.status !== 'LOADING' && preview.status !== 'READY'
    && preview.status !== 'OVERSIZE' && preview.status !== 'UNSUPPORTED';
  const pickerPreviewReady = preview.status === 'READY' && preview.value?.kind === 'text'
    && preview.value.content.trim() !== '';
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

  return <div className={styles.shell} data-testid={active ? 'artifact-viewer-shell' : undefined}>
    <header className={styles.header} data-multi-tab={documentTabCount > 1 ? 'true' : undefined}>
      <button ref={listButtonRef} type="button" className={styles.backButton} onClick={onBackToList}>
        <ArrowLeft size={15} aria-hidden="true" /><span>全部产物</span>
      </button>
      <span className={styles.icon} data-tone={presentation.tone} aria-hidden="true"><TypeIcon size={16} /></span>
      <div className={styles.identity}>
        <div className={styles.titleRow}>
          <strong className={styles.name} tabIndex={-1} data-artifact-document-title>{view.name}</strong>
          {view.primary && <span className={styles.primaryBadge}>主产物</span>}
        </div>
        <p>{[kindMeta.label, sizeLabel].filter(Boolean).join(' · ') || '类型未知'}</p>
      </div>
      <div className={styles.actions}>
        {hasDocumentTabs && documentTabCount > 1 && <>
          <button type="button" className={styles.navButton}
            aria-label={previousDocument ? `上一个产物：${previousDocument.view.name}` : '上一个产物'}
            title={previousDocument ? `上一个产物：${previousDocument.view.name}` : '上一个产物'}
            disabled={!canPreviousDocument}
            onClick={onPreviousDocument}><ChevronLeft size={16} /></button>
          <button type="button" className={styles.navButton}
            aria-label={nextDocument ? `下一个产物：${nextDocument.view.name}` : '下一个产物'}
            title={nextDocument ? `下一个产物：${nextDocument.view.name}` : '下一个产物'}
            disabled={!canNextDocument}
            onClick={onNextDocument}><ChevronRight size={16} /></button>
          <button ref={switcherTriggerRef} type="button" className={styles.switcherTrigger}
            aria-expanded={switcherOpen} aria-controls="open-artifact-switcher" aria-haspopup="dialog"
            aria-label={`已打开 ${documentTabCount} 个产物，打开切换器`}
            title="已打开的产物"
            onClick={() => setSwitcherOpen(!switcherOpen)}>已打开 {documentTabCount}</button>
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
        <button type="button" aria-label="刷新预览" title="刷新预览"
          disabled={!previewOpen || preview.status === 'LOADING' || historySelected} onClick={onRefresh}><RefreshCw size={16} /></button>
        <button type="button" aria-label={`复制产物名称 ${view.name}`} title="复制产物名称" onClick={() => { void copyName(); }}>
          <Copy size={16} />
        </button>
        {picker.entry}
        {access.canDownload && !historySelected && <button type="button" aria-label={`下载文件 ${view.name}`}
          title={downloadState === 'ERROR' ? '下载失败，点击重试' : '下载文件'}
          disabled={downloadState === 'LOADING'} onClick={() => { void startDownload(); }}><Download size={16} /></button>}
      </div>
    </header>

    {(sourceCapable || showZoom || versionEntryVisible) && <div className={styles.toolRow}>
      {sourceCapable && <div className={styles.modeBar} role="group" aria-label="查看方式">
        <button type="button" aria-pressed={!sourceMode} onClick={() => onViewStateChange({ mode: 'preview' })}>预览</button>
        <button type="button" aria-pressed={sourceMode} onClick={() => onViewStateChange({ mode: 'source' })}>源码</button>
      </div>}
      {showZoom && <div className={styles.zoomBar} role="group" aria-label="缩放">
        <button type="button" aria-label="缩小" onClick={() => onViewStateChange({ zoom: zoomOut(viewState.zoom), fitWidth: false })}><Minus size={15} /></button>
        <span aria-live="polite" className={styles.zoomValue}>{zoomLabel(viewState.zoom)}</span>
        <button type="button" aria-label="放大" onClick={() => onViewStateChange({ zoom: zoomIn(viewState.zoom), fitWidth: false })}><Plus size={15} /></button>
        <button type="button" aria-pressed={viewState.fitWidth} aria-label="适应宽度"
          onClick={() => onViewStateChange({ fitWidth: !viewState.fitWidth, zoom: 1 })}><Maximize2 size={15} /></button>
      </div>}
      {versionEntryVisible && <div className={styles.versionBar}>
        <ArtifactVersionHistoryTrigger
          count={Math.max(view.versionCount ?? 0, versionHistory.versionCount)}
          open={versionHistory.panelOpen}
          onToggle={versionHistory.togglePanel}
          showLabel
        />
      </div>}
    </div>}

    {versionHistory.panelOpen && <ArtifactVersionHistoryPanel history={versionHistory} />}
    {!versionHistory.panelOpen && <ArtifactVersionNoticeLine notice={versionHistory.notice} onDismiss={versionHistory.dismissNotice} />}

    {feedback && <p className={styles.feedback} role="status">{feedback}</p>}
    {downloadState === 'ERROR' && <p className={styles.feedback} role="alert">下载失败，请重试</p>}

    {view.access.state !== 'AVAILABLE' && <div className={`${styles.accessBanner} ${styles[access.tone]}`} role="alert">
      <div className={styles.accessCopy}>
        <span className={styles.accessIcon} aria-hidden="true">
          {view.access.state === 'FORBIDDEN' ? <Lock size={16} /> : <AlertCircle size={16} />}
        </span>
        <div><strong>{access.title}</strong><p>{access.message}</p></div>
      </div>
      <div className={styles.accessActions}>
        {access.canRetry && <button type="button" onClick={onRefresh}><RefreshCw size={14} />重试</button>}
        {access.canDownload && <button type="button" onClick={() => { void startDownload(); }}><Download size={14} />下载</button>}
        <button type="button" onClick={onBackToList}>返回列表</button>
      </div>
    </div>}
    {view.access.state === 'FORBIDDEN' && <p className={styles.forbiddenHint}>当前账号无权查看这个文件；返回列表可查看其他产物。</p>}

    {picker.banner}
    {picker.notice}

    <div ref={scrollRootRef} className={styles.previewArea}
      data-testid={active ? 'artifact-reader-scroll-root' : undefined}>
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
      {previewOpen && preview.status === 'LOADING' && <div className={styles.state} role="status">
        <RefreshCw className={styles.spinner} size={20} />正在加载产物…
      </div>}

      {previewOpen && preview.status === 'READY' && readyText !== undefined && readyText.trim() === '' &&
        <div className={styles.state} role="status">这个文件没有可显示的内容。</div>}

      {previewOpen && preview.status === 'READY' && sourceMode && readyText !== undefined
        && readyText.trim() !== '' && !sourceCommentable && <>
        <pre className={styles.source} data-testid={active ? 'artifact-source' : undefined}>{readyText}</pre>
        <p className={styles.sourceNotice} role="status">
          当前格式的源码模式暂不支持代码行评论；请切回“预览”，或在会话产物查看器中打开代码或文本产物添加评论。
        </p>
      </>}
      {previewOpen && preview.status === 'READY' && sourceMode && preview.value?.kind !== 'text' &&
        <div className={styles.state} role="status">这个文件是二进制内容，没有可显示的源码；请使用预览或下载。</div>}

      {previewOpen && preview.status === 'READY' && (!sourceMode || sourceCommentable) && Renderer && readyRenderable &&
        <ArtifactRendererErrorBoundary
          resetKey={`${view.artifactId}:${view.size ?? 0}`}
          onRetry={onRefresh}
          onDownload={access.canDownload ? () => { void startDownload(); } : undefined}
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
            onTogglePath={(path) => onViewStateChange({
              expandedPaths: viewState.expandedPaths.includes(path)
                ? viewState.expandedPaths.filter((item) => item !== path)
                : [...viewState.expandedPaths, path],
            })}
            wrap={viewState.wrap}
            onWrapChange={(wrap) => onViewStateChange({ wrap })}
            onDownload={access.canDownload ? () => { void startDownload(); } : undefined}
            onRetry={onRefresh}
            picker={picker.mount}
          />
        </ArtifactRendererErrorBoundary>}

      {showOversize && <div className={styles.state} role="status" data-testid="artifact-oversize">
        <Info size={20} />
        <strong>文件过大，未加载预览</strong>
        <p>{oversizeLimit !== undefined ? `该类型预览上限为 ${formatByteSize(oversizeLimit)}，` : ''}当前文件 {oversizeSizeLabel ?? '大小未知'}。下载后可本地查看。</p>
        <div className={styles.stateActions}>
          {access.canDownload && <button type="button" onClick={() => { void startDownload(); }}><Download size={15} />下载文件</button>}
          <button type="button" onClick={onBackToList}>返回列表</button>
        </div>
      </div>}
      {!previewOpen && view.access.state === 'AVAILABLE' && !declaredOversize && !oversize.oversize && !descriptor &&
        <div className={styles.state} role="status"><Info size={18} /><p>此格式暂不支持预览{access.canDownload ? '，可下载后查看。' : '。'}</p>
          <div className={styles.stateActions}>
            {access.canDownload && <button type="button" onClick={() => { void startDownload(); }}><Download size={15} />下载文件</button>}
            <button type="button" onClick={onBackToList}>返回列表</button>
          </div>
        </div>}
      {!previewOpen && view.access.state === 'AVAILABLE' && !declaredOversize && !oversize.oversize && descriptor && !Renderer &&
        <div className={styles.state} role="status"><Info size={18} /><p>当前客户端不支持在线预览此格式{access.canDownload ? '，可下载后查看。' : '。'}</p>
          <div className={styles.stateActions}>
            {access.canDownload && <button type="button" onClick={() => { void startDownload(); }}><Download size={15} />下载文件</button>}
            <button type="button" onClick={onBackToList}>返回列表</button>
          </div>
        </div>}

      {errorStatus && <div className={styles.state} role="alert">
        <AlertCircle size={18} />
        <p>{statusCopy[preview.status] ?? '预览暂时不可用。'}</p>
        <div className={styles.stateActions}>
          {(preview.status === 'NETWORK_ERROR' || preview.status === 'UNAVAILABLE') &&
            <button type="button" onClick={onRefresh}><RefreshCw size={15} />重试</button>}
          {access.canDownload && <button type="button" onClick={() => { void startDownload(); }}><Download size={15} />下载文件</button>}
          <button type="button" onClick={onBackToList}>返回列表</button>
        </div>
      </div>}
        </>}
    </div>

    {picker.dock}

    <details className={styles.details}>
      <summary><ChevronDown size={14} />详情</summary>
      <dl>
        {sourceLabel && <div><dt>来源</dt><dd>{sourceLabel}</dd></div>}
        {sourceTypeLabel && <div><dt>来源类型</dt><dd>{sourceTypeLabel}</dd></div>}
        <div><dt>文件类型</dt><dd>{presentation.label}</dd></div>
        <div><dt>访问状态</dt><dd>{access.title}</dd></div>
        {descriptor?.kind === 'code' && previewCodeLanguage(descriptor) && <div><dt>语言</dt><dd>{previewCodeLanguage(descriptor)}</dd></div>}
      </dl>
    </details>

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
  </div>;
}
