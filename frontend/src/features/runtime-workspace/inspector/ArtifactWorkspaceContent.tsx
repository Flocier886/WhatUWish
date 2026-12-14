import {
  AlertCircle, ChevronDown, ChevronRight, FileText, Folder, FolderOpen, LayoutList, ListTree,
  RefreshCw, Search, X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { ArtifactReference, RunSummary } from '@/domain/runtime/types';
import type { ArtifactContentDataSource } from '@/features/artifacts/gateway/ArtifactContentDataSource';
import { accessPresentation } from '@/features/artifacts/view/ArtifactView';
import {
  buildArtifactTree, buildBrowserItems, buildRecentGroups, FACET_OPTIONS, filterBrowserItems,
  groupBrowserItems, SORT_OPTIONS, sortBrowserItems, treeItemCount,
  type ArtifactBrowserItem, type ArtifactSort, type ArtifactTreeDir,
} from '@/features/artifacts/workspace/artifactBrowserModel';
import { ArtifactViewerPane } from '@/features/artifacts/workspace/ArtifactViewerPane';
import {
  createArtifactPreviewCache, releaseAllCachedPreviews, releaseCachedPreview,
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
  primaryArtifactIdByRun?: Record<string, string | undefined>;
  replayState?: ReplayLoadState;
  dataSource: ArtifactContentDataSource;
  onSelectArtifact(artifactId: string): void;
  /** 预览页“全部产物”返回列表；清空 URL artifactId。 */
  onClearSelection?(): void;
  onRetry?(): void;
}

/**
 * T-20261214-184：产物分组标题只显示 task 可见正文；
 * 空正文+引用显示条数，都为空回退“本次运行”，不暴露 `# userselect:` 尾块。
 */
function runTaskLabel(task?: string): string {
  const { text, referenceCount } = visibleRunTask(task ?? '');
  if (text) return text;
  return referenceCount > 0 ? `引用 ${referenceCount} 段对话` : '本次运行';
}

function runTimeLabel(value?: string | null): string {
  if (!value) return '时间未知';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '时间未知' : date.toLocaleString();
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

function BackToList({ onClearSelection, buttonRef, onBack }: {
  onClearSelection?: () => void; buttonRef?: RefObject<HTMLButtonElement | null>; onBack?: () => void;
}) {
  return <button ref={buttonRef} type="button" className={styles.backButton} onClick={() => {
    onBack?.();
    onClearSelection?.();
  }} disabled={!onClearSelection}>
    <span aria-hidden="true">←</span><span>全部产物</span>
  </button>;
}

function ArtifactRow({ item, onOpen }: { item: ArtifactBrowserItem; onOpen(item: ArtifactBrowserItem): void }) {
  const access = accessPresentation(item.view);
  const Icon = item.presentation.icon;
  return <button
    type="button"
    data-artifact-row-id={item.view.artifactId}
    onClick={() => onOpen(item)}
  >
    <span className={styles.rowIcon} data-tone={item.presentation.tone} data-artifact-type={item.presentation.kind}>
      <Icon size={16} aria-hidden="true" />
    </span>
    <span className={styles.rowCopy}>
      <strong>{item.view.name}</strong>
      <small>{[item.presentation.label, access.title, sizeLabel(item.view.size)].filter(Boolean).join(' · ')}</small>
    </span>
    {item.view.primary && <span className={styles.primaryBadge}>主产物</span>}
  </button>;
}

function TreeRows({ dir, depth, collapsedDirs, onToggleDir, onOpen }: {
  dir: ArtifactTreeDir;
  depth: number;
  collapsedDirs: ReadonlySet<string>;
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
          onToggleDir={onToggleDir} onOpen={onOpen} />}
      </div>;
    })}
    {open && dir.items.length > 0 && <div className={styles.treeFiles}>
      {dir.items.map((item) => <div key={item.key} className={styles.treeFile}>
        <ArtifactRow item={item} onOpen={onOpen} />
      </div>)}
    </div>}
  </div>;
}

/** 产物工作区：会话内浏览（搜索 / 类型 facet / 列表或相对路径树）+ 单查看器 + 最近产物切换。 */
export function ArtifactWorkspaceContent({
  artifacts, runOrder, runsById, selectedArtifactId, primaryArtifactIdByRun,
  replayState = 'READY', dataSource, onSelectArtifact, onClearSelection, onRetry,
}: ArtifactWorkspaceContentProps) {
  const [query, setQuery] = useState('');
  const [facet, setFacet] = useState<ArtifactFacet | 'all'>('all');
  const [sort, setSort] = useState<ArtifactSort>('default');
  const [viewKind, setViewKind] = useState<'list' | 'tree'>('list');
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(() => new Set());
  const [openedKeys, setOpenedKeys] = useState<string[]>([]);
  const [viewStates, setViewStates] = useState<Record<string, ArtifactViewerState>>({});
  const [refreshTokens, setRefreshTokens] = useState<Record<string, number>>({});
  const cacheRef = useRef(createArtifactPreviewCache());
  const listButtonRef = useRef<HTMLButtonElement>(null);
  const restoreFocusId = useRef<string | undefined>(undefined);
  const wasInPreview = useRef(false);

  const items = useMemo(() => buildBrowserItems(
    orderArtifacts(artifacts, runOrder, primaryArtifactIdByRun), runsById, primaryArtifactIdByRun,
  ), [artifacts, primaryArtifactIdByRun, runOrder, runsById]);

  const total = items.length;
  const filtered = useMemo(() => sortBrowserItems(filterBrowserItems(items, query, facet), sort), [facet, items, query, sort]);
  const groups = useMemo(() => groupBrowserItems(filtered, runOrder, runsById), [filtered, runOrder, runsById]);
  const tree = useMemo(() => buildArtifactTree(filtered), [filtered]);
  const recentGroups = useMemo(() => buildRecentGroups(items, openedKeys), [items, openedKeys]);

  const selectedItem = selectedArtifactId
    ? items.find((item) => item.view.artifactId === selectedArtifactId)
    : undefined;
  const missingSelection = Boolean(selectedArtifactId) && !selectedItem;
  const selectedKey = selectedItem?.key;
  const hasFilters = query.trim() !== '' || facet !== 'all';

  // 离开产物工作区时释放所有 object URL；媒体元素随卸载暂停。
  useEffect(() => {
    const cache = cacheRef.current;
    return () => releaseAllCachedPreviews(cache);
  }, []);

  // 进入预览聚焦“全部产物”，返回列表时把焦点还给原文件行。
  useEffect(() => {
    if (selectedKey) {
      if (!wasInPreview.current) listButtonRef.current?.focus({ preventScroll: true });
      wasInPreview.current = true;
      return;
    }
    wasInPreview.current = false;
    const restoreId = restoreFocusId.current;
    restoreFocusId.current = undefined;
    if (!restoreId) return;
    const row = [...document.querySelectorAll<HTMLElement>('[data-artifact-row-id]')]
      .find((element) => element.dataset.artifactRowId === restoreId);
    row?.focus({ preventScroll: true });
  }, [selectedKey]);

  const openItem = (item: ArtifactBrowserItem) => {
    setOpenedKeys((current) => [item.key, ...current.filter((key) => key !== item.key)].slice(0, 24));
    onSelectArtifact(item.view.artifactId);
  };

  const backToList = () => {
    restoreFocusId.current = selectedItem?.view.artifactId;
    onClearSelection?.();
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

  const refresh = (key: string) => {
    // 有条件 GET 能力时保留缓存条目：hook 后台校验，304 不闪 loading、不重建 object URL。
    // 旧数据源没有该能力，继续按原行为先释放缓存再整包重载。
    if (typeof dataSource.loadPreviewConditional !== 'function') {
      releaseCachedPreview(cacheRef.current, key);
    }
    setRefreshTokens((current) => ({ ...current, [key]: (current[key] ?? 0) + 1 }));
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

  if (missingSelection) {
    return <div className={styles.workspace}>
      <BackToList onClearSelection={onClearSelection} buttonRef={listButtonRef} />
      <div className={styles.missing} role="alert">
        <strong>产物不存在或已删除</strong>
        <p>选择的产物已不在当前会话中，请从列表重新选择。</p>
      </div>
    </div>;
  }

  if (selectedItem) {
    return <ArtifactViewerPane
      key={selectedItem.key}
      artifact={selectedItem.artifact}
      runId={selectedItem.runId}
      primaryArtifactId={primaryArtifactIdByRun?.[selectedItem.runId]}
      dataSource={dataSource}
      cache={cacheRef.current}
      refreshToken={refreshTokens[selectedItem.key] ?? 0}
      viewState={viewerStateFor(viewStates, selectedItem.key)}
      onViewStateChange={(patch) => setViewStates((current) => ({
        ...current,
        [selectedItem.key]: { ...DEFAULT_VIEWER_STATE, ...current[selectedItem.key], ...patch },
      }))}
      onRefresh={() => refresh(selectedItem.key)}
      onBackToList={backToList}
      listButtonRef={listButtonRef}
      recentGroups={recentGroups}
      onSelectArtifact={(item) => {
        setOpenedKeys((current) => [item.key, ...current.filter((key) => key !== item.key)].slice(0, 24));
        onSelectArtifact(item.view.artifactId);
      }}
    />;
  }

  return <div className={styles.workspace}>
    <div className={styles.browseTools} role="group" aria-label="产物筛选">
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
      <div className={styles.facets} role="group" aria-label="按类型筛选">
        {FACET_OPTIONS.map((option) => <button
          key={option.value}
          type="button"
          aria-pressed={facet === option.value}
          onClick={() => setFacet(option.value)}
        >{option.label}</button>)}
      </div>
      <div className={styles.toolbarRight}>
        <div className={styles.viewToggle} role="group" aria-label="浏览方式">
          <button type="button" aria-pressed={viewKind === 'list'} onClick={() => setViewKind('list')}>
            <LayoutList size={14} />列表
          </button>
          <button type="button" aria-pressed={viewKind === 'tree'} onClick={() => setViewKind('tree')}>
            <ListTree size={14} />路径树
          </button>
        </div>
        <select aria-label="排序方式" value={sort}
          onChange={(event) => setSort(event.target.value as ArtifactSort)}>
          {SORT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
        {hasFilters && <button type="button" className={styles.clearFilters} onClick={clearFilters}>
          <X size={13} />清除筛选
        </button>}
      </div>
      <p className={styles.resultCount} role="status">
        {hasFilters ? `匹配 ${filtered.length} / ${total} 个产物` : `共 ${total} 个产物`}
      </p>
    </div>

    {filtered.length === 0
      ? <div className={styles.emptyResult} role="status">
          <strong>没有匹配的产物</strong>
          <p>试试更换关键词或类型；也可以清除筛选查看全部。</p>
          <button type="button" onClick={clearFilters}><X size={13} />清除筛选</button>
        </div>
      : viewKind === 'tree'
        ? <div className={styles.tree} aria-label="产物路径树">
            <TreeRows dir={tree} depth={0} collapsedDirs={collapsedDirs} onToggleDir={toggleDir} onOpen={openItem} />
          </div>
        : <div className={styles.groups} aria-label="产物列表">
            {groups.map((group) => <section key={group.runId || 'unknown'} className={styles.group}>
              <header>
                <strong>{runTaskLabel(group.run?.task)}</strong>
                <small>{runTimeLabel(group.run?.startedAt)}</small>
              </header>
              <div className={styles.rows}>
                {group.items.map((item) => <ArtifactRow key={item.key} item={item} onOpen={openItem} />)}
              </div>
            </section>)}
          </div>}
  </div>;
}
