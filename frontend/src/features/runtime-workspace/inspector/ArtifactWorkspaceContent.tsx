import {
  AlertCircle, ChevronDown, ChevronRight, FileText, Folder, FolderOpen, LayoutList, ListTree,
  RefreshCw, Search, X,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { InlineNotice, Select } from '@/components/ui';
import type { ArtifactReference, RunSummary } from '@/domain/runtime/types';
import type { ArtifactContentDataSource } from '@/features/artifacts/gateway/ArtifactContentDataSource';
import { accessPresentation } from '@/features/artifacts/view/ArtifactView';
import {
  buildArtifactTree, buildBrowserItems, FACET_OPTIONS, filterBrowserItems,
  groupBrowserItems, sortBrowserItems, SORT_OPTIONS, treeItemCount, type ArtifactSort,
  type ArtifactBrowserItem, type ArtifactTreeDir,
} from '@/features/artifacts/workspace/artifactBrowserModel';
import { ArtifactTabCloseConfirm } from '@/features/artifacts/workspace/ArtifactTabCloseConfirm';
import {
  browserItemTabKey, hasDraftInPane, loadArtifactTabs, MAX_OPEN_ARTIFACT_TABS,
  openTabForItem, saveArtifactTabs, type OpenArtifactTab,
} from '@/features/artifacts/workspace/artifactTabs';
import { ArtifactViewerPane } from '@/features/artifacts/workspace/ArtifactViewerPane';
import { OpenArtifactSwitcher } from '@/features/artifacts/workspace/OpenArtifactSwitcher';
import {
  artifactPreviewCacheKey, createArtifactPreviewCache, releaseAllCachedPreviews, releaseCachedPreview,
} from '@/features/artifacts/workspace/useArtifactPreviewCache';
import { DEFAULT_VIEWER_STATE, viewerStateFor, type ArtifactViewerState } from '@/features/artifacts/workspace/viewState';
import type { ArtifactFacet } from '@/features/artifacts/preview/previewKindCatalog';
import { visibleRunTask } from '@/features/prompt-contexts/conversationSelectionContext';
import type { ReplayLoadState } from '../runtime-workspace-target';
import styles from './ArtifactWorkspaceContent.module.css';

export interface ArtifactWorkspaceContentProps {
  artifacts: ArtifactReference[];
  runOrder: string[];
  runsById?: Record<string, RunSummary>;
  selectedArtifactId?: string;
  /** 深链里的 run；与 artifactId 一起用于消歧（同一 artifactId 只属于一个 run）。 */
  selectedRunId?: string;
  primaryArtifactIdByRun?: Record<string, string | undefined>;
  replayState?: ReplayLoadState;
  dataSource: ArtifactContentDataSource;
  onSelectArtifact(artifactId: string): void;
  /** 预览页“全部产物”返回列表；清空 URL artifactId。 */
  onClearSelection?(): void;
  onRetry?(): void;
  /** 打开集合/轻量视图状态按会话隔离持久化；缺省时只保留内存状态。 */
  sessionId?: string;
  /**
   * T-20261214-201：URL 深链里的 artifactId（host 从 `?artifactId=` 读取后传入）。
   * 仅用于“链接的产物不存在”说明：父层 target 为 undefined 时，child 仍能识别缺失深链。
   */
  deepLinkArtifactId?: string;
}

type CloseAction = 'closeCurrent' | 'closeTab' | 'closeOthers' | 'closeAll';

interface CloseRequest {
  action: CloseAction;
  key?: string;
  count: number;
  dirtyCount: number;
}

interface FocusRequest {
  key?: string;
  target: 'title' | 'list';
}

/** T-20261214-184：产物分组标题只显示 task 可见正文；空正文+引用显示条数，都为空回退“本次运行”。 */
function runTaskLabel(task?: string): string {
  const { text, referenceCount } = visibleRunTask(task ?? '');
  if (text) return text;
  return referenceCount > 0 ? `引用 ${referenceCount} 段对话` : '本次运行';
}

function runTimeLabel(value?: string | null): string {
  if (!value) return '时间未知';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '时间未知' : date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}

function sizeLabel(size?: number): string | undefined {
  if (size === undefined) return undefined;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

/** 默认顺序：run 顺序内主产物优先，其余保持事件顺序。 */
function orderArtifacts(artifacts: ArtifactReference[], runOrder: string[],
  primaryArtifactIdByRun?: Record<string, string | undefined>): ArtifactReference[] {
  const orderIndex = new Map(runOrder.map((runId, index) => [runId, index]));
  const groups = new Map<string, ArtifactReference[]>();
  artifacts.forEach((artifact) => {
    const runId = artifact.runId ?? '';
    groups.set(runId, [...(groups.get(runId) ?? []), artifact]);
  });
  return [...groups.entries()]
    .sort(([left], [right]) => (orderIndex.get(left) ?? Number.MAX_SAFE_INTEGER) - (orderIndex.get(right) ?? Number.MAX_SAFE_INTEGER))
    .flatMap(([runId, items]) => items
      .map((artifact, index) => ({ artifact, index }))
      .sort((left, right) => {
        const leftPrimary = primaryArtifactIdByRun?.[runId] === left.artifact.artifactId ? 0 : 1;
        const rightPrimary = primaryArtifactIdByRun?.[runId] === right.artifact.artifactId ? 0 : 1;
        return leftPrimary - rightPrimary || left.index - right.index;
      })
      .map((item) => item.artifact));
}

/** 原型 KIND 语义色：文档/代码/音频/视频为品牌蓝，图片为 warning，表格成功绿，PDF 危险红。 */
function displayTone(item: ArtifactBrowserItem): 'neutral' | 'brand' | 'danger' | 'success' | 'warning' {
  switch (item.presentation.kind) {
    case 'markdown': case 'html': case 'code': case 'docx': case 'legacy-doc':
    case 'pptx': case 'svg': case 'video': case 'audio':
      return 'brand';
    case 'spreadsheet': case 'model3d':
      return 'success';
    case 'pdf':
      return 'danger';
    case 'image':
      return 'warning';
    default:
      return 'neutral';
  }
}

function ArtifactRow({ item, opened, inTree = false, onOpen }: {
  inTree?: boolean;
  item: ArtifactBrowserItem;
  opened: boolean;
  onOpen(item: ArtifactBrowserItem): void;
}) {
  const access = accessPresentation(item.view);
  const Icon = item.presentation.icon;
  const meta = [
    item.presentation.label,
    access.state === 'AVAILABLE' ? undefined : access.title,
    sizeLabel(item.view.size),
    inTree ? undefined : item.view.relativePath,
  ].filter(Boolean).join(' · ');
  return <button
    type="button"
    data-artifact-row-id={item.view.artifactId}
    title={[item.view.name, item.view.relativePath].filter(Boolean).join(' · ')}
    onClick={() => onOpen(item)}
  >
    <span className={styles.rowIcon} data-tone={displayTone(item)} data-artifact-type={item.presentation.kind}>
      <Icon size={16} aria-hidden="true" />
    </span>
    <span className={styles.rowCopy}>
      <strong>{item.view.name}</strong>
      <small>{meta}</small>
    </span>
    {item.view.primary && <span className={styles.primaryBadge}>主产物</span>}
    {opened && <span className={styles.openMark}>已打开</span>}
  </button>;
}

function TreeRows({ dir, depth, collapsedDirs, openedKeys, onToggleDir, onOpen }: {
  dir: ArtifactTreeDir;
  depth: number;
  collapsedDirs: ReadonlySet<string>;
  openedKeys: ReadonlySet<string>;
  onToggleDir(path: string): void;
  onOpen(item: ArtifactBrowserItem): void;
}) {
  const open = !collapsedDirs.has(dir.path);
  return <div className={styles.treeBranch} style={{ paddingLeft: depth === 0 ? 0 : 14 }}>
    {dir.dirs.map((child) => {
      const childOpen = !collapsedDirs.has(child.path);
      return <div key={child.path} className={styles.treeDir}>
        <button type="button" className={styles.treeDirButton} aria-expanded={childOpen}
          onClick={() => onToggleDir(child.path)}>
          {childOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          {childOpen ? <FolderOpen size={14} /> : <Folder size={14} />}
          <span>{child.name}</span>
          <small>{treeItemCount(child)}</small>
        </button>
        {childOpen && <TreeRows dir={child} depth={depth + 1} collapsedDirs={collapsedDirs}
          openedKeys={openedKeys} onToggleDir={onToggleDir} onOpen={onOpen} />}
      </div>;
    })}
    {open && dir.items.length > 0 && <div className={styles.treeFiles}>
      {dir.items.map((item) => <div key={item.key} className={styles.treeFile}>
        <ArtifactRow inTree item={item} opened={openedKeys.has(browserItemTabKey(item))} onOpen={onOpen} />
      </div>)}
    </div>}
  </div>;
}

/**
 * T-20261214-192（D-082 · T-189 B）：产物工作区。
 *
 * 唯一右侧 host「产物」tab 内的单文档工作区：文档 header + 打开列表切换器，
 * 不做横向文档标签条。URL 的 `artifactId` 是活动文档唯一真源；打开集合与轻量
 * 视图状态按 sessionId 写入同源 sessionStorage，不含正文/`storageKey`/token。
 */
export function ArtifactWorkspaceContent({
  artifacts, runOrder, runsById, selectedArtifactId, selectedRunId, primaryArtifactIdByRun,
  replayState = 'READY', dataSource, onSelectArtifact, onClearSelection, onRetry, sessionId,
  deepLinkArtifactId,
}: ArtifactWorkspaceContentProps) {
  const [query, setQuery] = useState('');
  const [facet, setFacet] = useState<ArtifactFacet | 'all'>('all');
  const [sort, setSort] = useState<ArtifactSort>('default');
  const [viewKind, setViewKind] = useState<'list' | 'tree'>('list');
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(() => new Set());
  const [openTabs, setOpenTabs] = useState<OpenArtifactTab[]>([]);
  const [activeKey, setActiveKey] = useState<string>();
  const [mountedKeys, setMountedKeys] = useState<string[]>([]);
  const [viewStates, setViewStates] = useState<Record<string, ArtifactViewerState>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [refreshTokens, setRefreshTokens] = useState<Record<string, number>>({});
  const [announcement, setAnnouncement] = useState('');
  const [limitNotice, setLimitNotice] = useState<string>();
  const [restoreNotice, setRestoreNotice] = useState<string>();
  const [missingNotice, setMissingNotice] = useState<string>();
  const [closeRequest, setCloseRequest] = useState<CloseRequest>();
  const [listSwitcherOpen, setListSwitcherOpen] = useState(false);
  // T-20261214-213：文档 header 切换器打开状态提升到工作区，关闭当前行切换活动文档时
  // 旧 Pane 卸载后新 Pane 仍保持 sheet 打开并接管邻行焦点。
  const [viewerSwitcherOpen, setViewerSwitcherOpen] = useState(false);
  const cacheRef = useRef(createArtifactPreviewCache());
  const listButtonRef = useRef<HTMLButtonElement>(null);
  const listHeadingRef = useRef<HTMLHeadingElement>(null);
  const listSwitcherTriggerRef = useRef<HTMLButtonElement>(null);
  const paneWrapperRefs = useRef(new Map<string, HTMLDivElement>());
  const restoreFocusId = useRef<string | undefined>(undefined);
  const focusRequestRef = useRef<FocusRequest | undefined>(undefined);
  const confirmReturnFocusRef = useRef<HTMLElement | null>(null);
  // hydration 完成标志用 state 而不是 ref：首帧的持久化 effect 闭包必须读到 undefined 才能跳过空写。
  const [hydratedSession, setHydratedSession] = useState<string | undefined>(undefined);
  const missingClearRef = useRef<string | undefined>(undefined);
  const suppressSelectionRef = useRef<string | undefined>(undefined);
  // 关闭当前后 URL 短暂回退到已关闭项：忽略这次 URL 回传，不把标签重新追加到打开集合。
  const ignoredUrlArtifactRef = useRef<string | undefined>(undefined);
  const rejectedSelectionRef = useRef<string | undefined>(undefined);
  const previousSelectedIdRef = useRef<string | undefined>(selectedArtifactId);
  const droppedNoticeCountRef = useRef(0);
  const deepLinkMissingRef = useRef<string | undefined>(undefined);
  const wasInPreview = useRef(false);
  const selectedArtifactIdRef = useRef(selectedArtifactId);
  selectedArtifactIdRef.current = selectedArtifactId;

  const items = useMemo(() => buildBrowserItems(
    orderArtifacts(artifacts, runOrder, primaryArtifactIdByRun), runsById, primaryArtifactIdByRun,
  ), [artifacts, primaryArtifactIdByRun, runOrder, runsById]);
  const itemByTabKey = useMemo(() => new Map(items.map((item) => [browserItemTabKey(item), item])), [items]);
  const resolvedTabs = useMemo(() => openTabs
    .map((tab) => ({ tab, item: itemByTabKey.get(tab.key) }))
    .filter((entry): entry is { tab: OpenArtifactTab; item: ArtifactBrowserItem } => Boolean(entry.item)),
  [itemByTabKey, openTabs]);
  const documentTabs = useMemo(() => resolvedTabs.map((entry) => entry.item), [resolvedTabs]);
  const activeItem = activeKey ? itemByTabKey.get(activeKey) : undefined;
  const activeTab = activeKey ? openTabs.find((tab) => tab.key === activeKey) : undefined;
  const total = items.length;
  const filtered = useMemo(() => sortBrowserItems(filterBrowserItems(items, query, facet), sort), [facet, items, query, sort]);
  const groups = useMemo(() => groupBrowserItems(filtered, sort === 'default' ? runOrder : [], runsById), [filtered, runOrder, runsById, sort]);
  const tree = useMemo(() => buildArtifactTree(filtered, sort), [filtered, sort]);
  const openedKeys = useMemo(() => new Set(resolvedTabs.map((entry) => entry.tab.key)), [resolvedTabs]);
  const hasFilters = query.trim() !== '' || facet !== 'all';
  const dirtyKeys = useMemo(() => {
    const next = new Set<string>();
    for (const tab of openTabs) {
      const container = paneWrapperRefs.current.get(tab.key);
      if (container ? hasDraftInPane(container) : Boolean(drafts[tab.key]?.trim())) next.add(tab.key);
    }
    return next;
  }, [drafts, openTabs]);

  // 离开产物工作区时释放所有 object URL；媒体随 Pane 卸载暂停。
  useEffect(() => {
    const cache = cacheRef.current;
    return () => releaseAllCachedPreviews(cache);
  }, []);

  // 会话切换：先清空内存集合，再按 sessionId 读取持久化打开集合。
  // hydratedSession 用 state 标记：hydration 那一次 render 的持久化 effect 仍读到 undefined，避免空写覆盖 storage。
  useLayoutEffect(() => {
    setHydratedSession(undefined);
    setOpenTabs([]);
    setActiveKey(undefined);
    setMountedKeys([]);
    setViewStates({});
    setDrafts({});
    setRefreshTokens({});
    setAnnouncement('');
    setLimitNotice(undefined);
    setRestoreNotice(undefined);
    setMissingNotice(undefined);
    setCloseRequest(undefined);
    setListSwitcherOpen(false);
    setViewerSwitcherOpen(false);
    missingClearRef.current = undefined;
    suppressSelectionRef.current = undefined;
    ignoredUrlArtifactRef.current = undefined;
    rejectedSelectionRef.current = undefined;
    previousSelectedIdRef.current = selectedArtifactIdRef.current;
    droppedNoticeCountRef.current = 0;
    if (!sessionId) return;
    const loaded = loadArtifactTabs(sessionId);
    setOpenTabs(loaded.tabs);
    setViewStates(loaded.viewStates);
    setDrafts(loaded.drafts);
    // 下一帧持久化 effect 才能观察到该 state；本帧闭包仍是 undefined，不会写入空集合。
    setHydratedSession(sessionId);
  }, [sessionId]);

  // 打开集合/轻量视图状态/草稿持久化；不含正文、object URL、storageKey、token。
  // 必须等 hydration state 生效后才写，避免 StrictMode/双挂载下用首帧空集合覆盖已有 storage。
  useEffect(() => {
    if (!sessionId || hydratedSession !== sessionId) return;
    saveArtifactTabs(sessionId, { tabs: openTabs, viewStates, drafts });
  }, [drafts, hydratedSession, openTabs, sessionId, viewStates]);

  // 产物已不在当前会话投影中：丢弃标签并说明（URL 活动产物由下面的同步 effect 处理）。
  useEffect(() => {
    if (replayState !== 'READY' || items.length === 0) return;
    const missingKeys = openTabs.filter((tab) => !itemByTabKey.has(tab.key)).map((tab) => tab.key);
    if (missingKeys.length === 0) return;
    setOpenTabs((current) => current.filter((tab) => itemByTabKey.has(tab.key)));
    setMountedKeys((current) => current.filter((key) => itemByTabKey.has(key)));
    if (activeKey && !itemByTabKey.has(activeKey)) setActiveKey(undefined);
    if (droppedNoticeCountRef.current !== missingKeys.length) {
      droppedNoticeCountRef.current = missingKeys.length;
      setRestoreNotice(`有 ${missingKeys.length} 个上次打开的产物已不在当前会话，已跳过。`);
    }
  }, [activeKey, itemByTabKey, items.length, openTabs, replayState]);

  const mountKey = (key: string) => {
    setMountedKeys((current) => current.includes(key) ? current : [...current, key]);
  };

  const updateViewState = (key: string, patch: Partial<ArtifactViewerState>) => {
    setViewStates((current) => ({
      ...current,
      [key]: { ...DEFAULT_VIEWER_STATE, ...current[key], ...patch },
    }));
  };

  // T-20261214-201 FAIL-4：深链 artifactId 不在当前会话投影里时，父层 target 会保持 undefined，
  // 这里用 host 从 URL 传入的 artifactId 兜底提示并回列表；不创建空标签。
  useEffect(() => {
    const deepLinkKey = deepLinkArtifactId && sessionId
      ? `${sessionId}:${deepLinkArtifactId}`
      : undefined;
    if (!deepLinkKey) { deepLinkMissingRef.current = undefined; return; }
    if (selectedArtifactId) return;
    if (replayState !== 'READY' || items.length === 0) return;
    if (items.some((item) => item.view.artifactId === deepLinkArtifactId)) return;
    // 说明每次都补齐（StrictMode 双挂载可能重跑 hydration 清掉提示）；清除 URL 只做一次。
    setActiveKey(undefined);
    setMissingNotice('链接的产物不存在或已删除，已返回全部产物。');
    if (deepLinkMissingRef.current !== deepLinkKey) {
      deepLinkMissingRef.current = deepLinkKey;
      onClearSelection?.();
    }
  }, [deepLinkArtifactId, items, onClearSelection, replayState, selectedArtifactId, sessionId]);

  // URL 的 artifactId 是活动文档唯一真源；打开集合只负责承载与去重。
  useEffect(() => {
    const previousSelectedId = previousSelectedIdRef.current;
    previousSelectedIdRef.current = selectedArtifactId;
    if (suppressSelectionRef.current && suppressSelectionRef.current !== selectedArtifactId) {
      suppressSelectionRef.current = undefined;
    }
    // 关闭当前切到邻居后，父层 URL→target 会在 URL 提交前短暂回写被关闭项（可能先短暂显示邻居再回退）；
    // 忽略被关闭项直到用户显式重新打开/返回列表/切会话，避免重新追加标签或误清空当前活动文档。
    if (selectedArtifactId && selectedArtifactId === ignoredUrlArtifactRef.current) {
      rejectedSelectionRef.current = undefined;
      return;
    }
    if (!selectedArtifactId || selectedArtifactId === suppressSelectionRef.current) {
      // URL 从“有活动产物”变为空时才关闭文档；首次 undefined 不覆盖列表内的乐观打开。
      if (!selectedArtifactId && previousSelectedId !== undefined) setActiveKey(undefined);
      if (selectedArtifactId && selectedArtifactId === suppressSelectionRef.current) setActiveKey(undefined);
      rejectedSelectionRef.current = undefined;
      return;
    }
    if (items.length === 0) return;
    // URL 还没跟上内部切换时保留乐观活动项；只有 URL 真正变化才以它为准。
    if (selectedArtifactId === previousSelectedId && activeKey && itemByTabKey.has(activeKey)) return;
    const requested = items.find((item) => item.view.artifactId === selectedArtifactId
      && (!selectedRunId || item.runId === selectedRunId))
      ?? items.find((item) => item.view.artifactId === selectedArtifactId);
    if (!requested) {
      setActiveKey(undefined);
      setMissingNotice('链接的产物不存在或已删除，已返回全部产物。');
      if (missingClearRef.current !== selectedArtifactId) {
        missingClearRef.current = selectedArtifactId;
        onClearSelection?.();
      }
      return;
    }
    const key = browserItemTabKey(requested);
    const alreadyOpen = openTabs.some((tab) => tab.key === key);
    if (!alreadyOpen && openTabs.length >= MAX_OPEN_ARTIFACT_TABS) {
      if (rejectedSelectionRef.current !== key) {
        rejectedSelectionRef.current = key;
        setLimitNotice('最多同时打开 12 个产物，请先关闭一个。');
      }
      return;
    }
    rejectedSelectionRef.current = undefined;
    if (activeKey !== key) focusRequestRef.current = { key, target: 'title' };
    setActiveKey(key);
    if (!alreadyOpen) {
      setOpenTabs((current) => current.some((tab) => tab.key === key) ? current : [...current, openTabForItem(requested)]);
    }
    setMountedKeys((current) => current.includes(key) ? current : [...current, key]);
  }, [activeKey, itemByTabKey, items, openTabs, onClearSelection, selectedArtifactId, selectedRunId]);

  // 关闭当前后的忽略标记只在 selected 稳定为非被关闭项后解除：
  // 父层旧 URL 回写发生在同一轮 effects 内（下一宏任务前），期间清理定时器即可继续忽略；
  // 解除后从主对话产物卡/深链等外部入口重新打开同一产物仍会正常入集合。
  const ignoredUrlClearTimerRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!ignoredUrlArtifactRef.current) return;
    if (selectedArtifactId === undefined || selectedArtifactId === ignoredUrlArtifactRef.current) return;
    const timer = window.setTimeout(() => {
      if (ignoredUrlArtifactRef.current && ignoredUrlArtifactRef.current !== selectedArtifactIdRef.current) {
        ignoredUrlArtifactRef.current = undefined;
      }
    }, 0);
    ignoredUrlClearTimerRef.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (ignoredUrlClearTimerRef.current === timer) ignoredUrlClearTimerRef.current = undefined;
    };
  }, [selectedArtifactId]);

  // 打开/切换后把焦点交给文档标题；关闭回列表时交给原行/列表标题。
  useEffect(() => {
    const request = focusRequestRef.current;
    if (!request) return;
    if (request.target === 'title' && request.key !== activeKey) return;
    focusRequestRef.current = undefined;
    const frame = window.requestAnimationFrame(() => {
      if (request.target === 'list') { listHeadingRef.current?.focus({ preventScroll: true }); return; }
      paneWrapperRefs.current.get(request.key ?? '')?.querySelector<HTMLElement>('[data-artifact-document-title]')
        ?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeKey, mountedKeys]);

  useEffect(() => {
    if (activeKey) { wasInPreview.current = true; return; }
    if (!wasInPreview.current) return;
    wasInPreview.current = false;
    const restoreId = restoreFocusId.current;
    restoreFocusId.current = undefined;
    const frame = window.requestAnimationFrame(() => {
      if (restoreId) {
        const row = [...document.querySelectorAll<HTMLElement>('[data-artifact-row-id]')]
          .find((element) => element.dataset.artifactRowId === restoreId);
        if (row) { row.focus({ preventScroll: true }); return; }
      }
      listHeadingRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeKey]);

  const activateItem = (item: ArtifactBrowserItem, focusTitle = true) => {
    const key = browserItemTabKey(item);
    const alreadyOpen = openTabs.some((tab) => tab.key === key);
    if (!alreadyOpen && openTabs.length >= MAX_OPEN_ARTIFACT_TABS) {
      setLimitNotice('最多同时打开 12 个产物，请先关闭一个。');
      return false;
    }
    setLimitNotice(undefined);
    setMissingNotice(undefined);
    suppressSelectionRef.current = undefined;
    ignoredUrlArtifactRef.current = undefined;
    setViewerSwitcherOpen(false);
    setActiveKey(key);
    if (!alreadyOpen) {
      setOpenTabs((current) => current.some((tab) => tab.key === key) ? current : [...current, openTabForItem(item)]);
    }
    mountKey(key);
    if (focusTitle) focusRequestRef.current = { key, target: 'title' };
    onSelectArtifact(item.view.artifactId);
    return true;
  };

  const activateByOffset = (delta: number, focusTitle = true) => {
    const index = openTabs.findIndex((tab) => tab.key === activeKey);
    if (index < 0) return;
    const target = openTabs[index + delta];
    const item = target ? itemByTabKey.get(target.key) : undefined;
    if (!target || !item) return;
    setActiveKey(target.key);
    mountKey(target.key);
    setViewerSwitcherOpen(false);
    if (focusTitle) focusRequestRef.current = { key: target.key, target: 'title' };
    setLimitNotice(undefined);
    setMissingNotice(undefined);
    onSelectArtifact(target.artifactId);
  };

  const isDirty = (key: string): boolean => {
    const container = paneWrapperRefs.current.get(key);
    if (container) return hasDraftInPane(container);
    return Boolean(drafts[key]?.trim());
  };

  const announceClose = (closedNames: string[], next?: ArtifactBrowserItem) => {
    if (closedNames.length === 0) return;
    if (!next) {
      setAnnouncement(`已关闭${closedNames.length > 1 ? '全部产物标签' : `《${closedNames[0]}》`}，已返回全部产物。`);
      return;
    }
    setAnnouncement(closedNames.length > 1
      ? `已关闭 ${closedNames.length} 个产物标签，当前查看《${next.view.name}》。`
      : `已关闭《${closedNames[0]}》，当前查看《${next.view.name}》。`);
  };

  const performCloseCurrent = () => {
    if (!activeKey) return;
    const index = openTabs.findIndex((tab) => tab.key === activeKey);
    const closedTab = openTabs[index];
    const nextTab = openTabs[index + 1] ?? openTabs[index - 1];
    const nextItem = nextTab ? itemByTabKey.get(nextTab.key) : undefined;
    const remaining = openTabs.filter((tab) => tab.key !== activeKey);
    setOpenTabs(remaining);
    setMountedKeys((current) => current.filter((key) => key !== activeKey));
    setDrafts((current) => {
      if (!(activeKey in current)) return current;
      const next = { ...current };
      delete next[activeKey];
      return next;
    });
    if (nextTab && nextItem) {
      // 父层 URL→target 在导航提交前可能把已关闭项写回来；忽略该 artifactId，避免重新追加标签。
      ignoredUrlArtifactRef.current = closedTab?.artifactId ?? activeTab?.artifactId ?? selectedArtifactId;
      setActiveKey(nextTab.key);
      mountKey(nextTab.key);
      // spec §7.2：关闭当前行后若仍 ≥2 个标签且切换器打开，留在切换器并由新 Pane 聚焦
      // 右邻/左邻行；只有剩 1 个时关闭切换器并回文档标题。不要向标题发焦点请求抢焦点。
      if (viewerSwitcherOpen && remaining.length >= 2) {
        focusRequestRef.current = undefined;
      } else {
        if (viewerSwitcherOpen) setViewerSwitcherOpen(false);
        focusRequestRef.current = { key: nextTab.key, target: 'title' };
      }
      onSelectArtifact(nextTab.artifactId);
      announceClose(closedTab ? [itemByTabKey.get(closedTab.key)?.view.name ?? closedTab.artifactId] : [], nextItem);
      return;
    }
    suppressSelectionRef.current = selectedArtifactId;
    setViewerSwitcherOpen(false);
    setActiveKey(undefined);
    onClearSelection?.();
    announceClose(closedTab ? [itemByTabKey.get(closedTab.key)?.view.name ?? closedTab.artifactId] : []);
  };

  const performCloseTab = (key: string) => {
    if (key === activeKey) { performCloseCurrent(); return; }
    const closed = itemByTabKey.get(key);
    setOpenTabs((current) => current.filter((tab) => tab.key !== key));
    setMountedKeys((current) => current.filter((item) => item !== key));
    setDrafts((current) => {
      if (!(key in current)) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
    if (closed) setAnnouncement(`已关闭《${closed.view.name}》。`);
  };

  const performCloseOthers = () => {
    if (!activeKey) return;
    const kept = openTabs.filter((tab) => tab.key === activeKey);
    setOpenTabs(kept);
    setMountedKeys((current) => current.filter((key) => key === activeKey));
    setDrafts((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key === activeKey)));
    focusRequestRef.current = { key: activeKey, target: 'title' };
    setAnnouncement('已关闭其他产物标签。');
  };

  const performCloseAll = () => {
    const names = openTabs.map((tab) => itemByTabKey.get(tab.key)?.view.name ?? tab.artifactId);
    suppressSelectionRef.current = selectedArtifactId;
    ignoredUrlArtifactRef.current = undefined;
    setOpenTabs([]);
    setMountedKeys([]);
    setActiveKey(undefined);
    setDrafts({});
    setListSwitcherOpen(false);
    setViewerSwitcherOpen(false);
    focusRequestRef.current = { target: 'list' };
    onClearSelection?.();
    announceClose(names);
  };

  const performCloseRequest = (request: CloseRequest) => {
    if (request.action === 'closeCurrent') performCloseCurrent();
    else if (request.action === 'closeTab' && request.key) performCloseTab(request.key);
    else if (request.action === 'closeOthers') performCloseOthers();
    else performCloseAll();
  };

  const requestClose = (action: CloseAction, key?: string) => {
    const targets = action === 'closeCurrent'
      ? (activeTab ? [activeTab] : [])
      : action === 'closeTab'
        ? openTabs.filter((tab) => tab.key === key)
        : action === 'closeOthers'
          ? openTabs.filter((tab) => tab.key !== activeKey)
          : openTabs;
    if (targets.length === 0) return;
    const dirtyCount = targets.filter((tab) => isDirty(tab.key)).length;
    const request: CloseRequest = { action, key, count: targets.length, dirtyCount };
    if (dirtyCount === 0) { performCloseRequest(request); return; }
    confirmReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setCloseRequest(request);
  };

  const cancelClose = () => {
    setCloseRequest(undefined);
    const target = confirmReturnFocusRef.current;
    window.requestAnimationFrame(() => {
      if (target?.isConnected) target.focus({ preventScroll: true });
    });
  };

  const confirmClose = () => {
    const request = closeRequest;
    if (!request) return;
    setCloseRequest(undefined);
    performCloseRequest(request);
  };

  const backToList = () => {
    restoreFocusId.current = activeItem?.view.artifactId;
    suppressSelectionRef.current = selectedArtifactId;
    ignoredUrlArtifactRef.current = undefined;
    setViewerSwitcherOpen(false);
    setActiveKey(undefined);
    onClearSelection?.();
  };

  const refresh = (key: string) => {
    const item = itemByTabKey.get(key);
    if (item && typeof dataSource.loadPreviewConditional !== 'function') {
      releaseCachedPreview(cacheRef.current, artifactPreviewCacheKey(item.runId, item.view.artifactId));
    }
    setRefreshTokens((current) => ({ ...current, [key]: (current[key] ?? 0) + 1 }));
  };

  const clearFilters = () => { setQuery(''); setFacet('all'); };

  const toggleDir = (path: string) => {
    setCollapsedDirs((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const handleWorkspaceInput = (event: FormEvent<HTMLDivElement>) => {
    const target = event.target as unknown;
    if (!(target instanceof HTMLTextAreaElement) || target.placeholder !== '写下这里要怎么改') return;
    const wrapper = target.closest<HTMLElement>('[data-artifact-tab-key]');
    const key = wrapper?.dataset.artifactTabKey;
    if (!key) return;
    setDrafts((current) => current[key] === target.value ? current : { ...current, [key]: target.value });
  };

  if (replayState === 'LOADING') {
    return <div className={styles.workspace} aria-busy="true">
      <p className={styles.loadingText} role="status">正在加载产物…</p>
      <div className={styles.skeleton}><i /><i /><i /></div>
    </div>;
  }

  if (replayState === 'ERROR') {
    return <div className={styles.workspace}>
      <div className={styles.errorBlock} role="alert">
        <AlertCircle size={18} />
        <div><strong>产物暂时无法加载</strong><p>网络或文件服务暂时不可用。</p></div>
      </div>
      {onRetry && <button type="button" className={styles.retry} onClick={onRetry}><RefreshCw size={15} />重试</button>}
    </div>;
  }

  if (total === 0) {
    return <div className={styles.empty} role="status">
      <FileText size={22} />
      <strong>这次运行没有产物。</strong>
      <p>运行结束后，生成的文件会出现在这里。</p>
    </div>;
  }

  const notices = <>
    {restoreNotice && <InlineNotice tone="info" className={styles.noticeBanner}
      onDismiss={() => setRestoreNotice(undefined)}>{restoreNotice}</InlineNotice>}
    {missingNotice && <InlineNotice tone="info" className={styles.noticeBanner}
      onDismiss={() => setMissingNotice(undefined)}>{missingNotice}</InlineNotice>}
    {limitNotice && <InlineNotice tone="info" className={styles.noticeBanner}
      onDismiss={() => setLimitNotice(undefined)}>{limitNotice}</InlineNotice>}
    <p className="sr-only" role="status" aria-live="polite">{announcement}</p>
  </>;

  // T-20261217-314 R2：选中产物时查看器占用宿主可用高度，正文/JSON 只在查看器内容区内部滚动，
  // 工具栏与详情留在视口内；列表态保持自然高度由宿主滚动。
  const viewerFillStyle = activeItem
    ? { display: 'flex', flexDirection: 'column', flexWrap: 'nowrap', height: '100%', minHeight: 0 } as const
    : undefined;
  const panes = resolvedTabs
    .filter((entry) => mountedKeys.includes(entry.tab.key))
    .map(({ tab, item }) => {
      const current = tab.key === activeKey;
      return <div
        key={tab.key}
        ref={(node) => {
          if (node) paneWrapperRefs.current.set(tab.key, node);
          else paneWrapperRefs.current.delete(tab.key);
        }}
        className={styles.documentPane}
        style={activeItem ? { flex: '1 1 auto', minHeight: 0 } : undefined}
        data-artifact-tab-key={tab.key}
        hidden={!current}
      >
        <ArtifactViewerPane
          artifact={item.artifact}
          runId={item.runId}
          primaryArtifactId={primaryArtifactIdByRun?.[item.runId]}
          dataSource={dataSource}
          cache={cacheRef.current}
          refreshToken={refreshTokens[tab.key] ?? 0}
          viewState={viewerStateFor(viewStates, tab.key)}
          onViewStateChange={(patch) => updateViewState(tab.key, patch)}
          onRefresh={() => refresh(tab.key)}
          onBackToList={backToList}
          listButtonRef={current ? listButtonRef : undefined}
          recentGroups={[]}
          onSelectArtifact={(nextItem) => { activateItem(nextItem); }}
          documentTabs={documentTabs}
          activeDocumentKey={activeKey}
          onActivateDocument={(nextItem) => { activateItem(nextItem); }}
          onCloseDocument={(nextItem) => requestClose('closeTab', browserItemTabKey(nextItem))}
          onCloseCurrentDocument={() => requestClose('closeCurrent')}
          onCloseOtherDocuments={() => requestClose('closeOthers')}
          onCloseAllDocuments={() => requestClose('closeAll')}
          onPreviousDocument={() => activateByOffset(-1)}
          onNextDocument={() => activateByOffset(1)}
          canPreviousDocument={openTabs.findIndex((entry) => entry.key === activeKey) > 0}
          canNextDocument={openTabs.findIndex((entry) => entry.key === activeKey) >= 0
            && openTabs.findIndex((entry) => entry.key === activeKey) < openTabs.length - 1}
          draftDocumentKeys={dirtyKeys}
          active={current}
          viewerSwitcherOpen={current ? viewerSwitcherOpen : false}
          onViewerSwitcherOpenChange={setViewerSwitcherOpen}
        />
      </div>;
    });

  return <div
    className={`${styles.workspace} ${activeItem ? styles.workspaceViewer : styles.workspaceList}`}
    style={viewerFillStyle}
    onInput={handleWorkspaceInput}
  >
    {notices}

    {!activeItem && <div className={styles.listView}>
      <div className={styles.listHead}>
        <div className={styles.listTitleRow}>
          <h2 ref={listHeadingRef} tabIndex={-1}>全部产物</h2>
          <span role={hasFilters ? undefined : 'status'} className={styles.listMeta}>{total === 0 ? '0 个产物' : `共 ${total} 个产物`}</span>
          {resolvedTabs.length > 0 && <>
            <button
              ref={listSwitcherTriggerRef}
              type="button"
              className={styles.openTabsTrigger}
              aria-expanded={listSwitcherOpen}
              aria-controls="open-artifact-switcher"
              aria-haspopup="dialog"
              aria-label={`已打开 ${resolvedTabs.length} 个产物，打开切换器`}
              onClick={() => setListSwitcherOpen((value) => !value)}
            >已打开 {resolvedTabs.length}<ChevronDown size={12} aria-hidden="true" /></button>
            <OpenArtifactSwitcher
              open={listSwitcherOpen}
              triggerRef={listSwitcherTriggerRef}
              tabs={documentTabs}
              activeKey={activeKey}
              draftKeys={dirtyKeys}
              onClose={() => setListSwitcherOpen(false)}
              onActivate={(item) => { setListSwitcherOpen(false); activateItem(item); }}
              onCloseTab={(item) => requestClose('closeTab', browserItemTabKey(item))}
              onCloseOthers={() => requestClose('closeOthers')}
              onCloseAll={() => requestClose('closeAll')}
            />
          </>}
        </div>
        <div className={styles.searchRow} role="group" aria-label="产物筛选">
          <label className={styles.searchLabel}>
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              value={query}
              placeholder="搜索产物名称"
              aria-label="搜索产物名称"
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <div className={styles.toolbarRight}>
            <div className={styles.viewToggle} role="group" aria-label="浏览方式">
              <button type="button" aria-pressed={viewKind === 'list'} onClick={() => setViewKind('list')}>
                <LayoutList size={14} />列表
              </button>
              <button type="button" aria-pressed={viewKind === 'tree'} onClick={() => setViewKind('tree')}>
                <ListTree size={14} />路径树
              </button>
            </div>
            <Select className={styles.sortControl} label="排序方式" hideLabel value={sort} options={SORT_OPTIONS}
              onChange={(value) => setSort(value as ArtifactSort)} />
          </div>
        </div>
        <div className={styles.facets} role="group" aria-label="按类型筛选">
          {FACET_OPTIONS.map((option) => <button
            key={option.value}
            type="button"
            aria-pressed={facet === option.value}
            onClick={() => setFacet(option.value)}
          >{option.label}</button>)}
        </div>
        {hasFilters && <div className={styles.countRow}>
          <p className={styles.resultCount} role="status">
            {`匹配 ${filtered.length} / ${total} 个产物`}
          </p>
          <button type="button" className={styles.clearFilters} onClick={clearFilters}>
            <X size={13} />清除筛选
          </button>
        </div>}
      </div>

      <div className={styles.listScroll}>
        {filtered.length === 0
          ? <div className={styles.emptyResult} role="status">
              <strong>没有匹配的产物</strong>
              <p>试试更换关键词或类型；也可以清除筛选查看全部。</p>
              <button type="button" onClick={clearFilters}><X size={13} />清除筛选</button>
            </div>
          : viewKind === 'tree'
            ? <div className={styles.tree} aria-label="产物路径树">
                <TreeRows dir={tree} depth={0} collapsedDirs={collapsedDirs} openedKeys={openedKeys}
                  onToggleDir={toggleDir} onOpen={(item) => { activateItem(item); }} />
              </div>
            : <div className={styles.groups} aria-label="产物列表">
                {groups.map((group) => <section key={group.runId || 'unknown'} className={styles.group}>
                  <header>
                    <strong>{runTaskLabel(group.run?.task)}</strong>
                    <small>{runTimeLabel(group.run?.startedAt)}</small>
                  </header>
                  <div className={styles.rows}>
                    {group.items.map((item) => <ArtifactRow key={item.key} item={item}
                      opened={openedKeys.has(browserItemTabKey(item))} onOpen={(next) => { activateItem(next); }} />)}
                  </div>
                </section>)}
              </div>}
      </div>
    </div>}

    {panes}

    <ArtifactTabCloseConfirm
      open={Boolean(closeRequest)}
      count={closeRequest?.count ?? 0}
      dirtyCount={closeRequest?.dirtyCount ?? 0}
      onCancel={cancelClose}
      onConfirm={confirmClose}
    />
  </div>;
}
