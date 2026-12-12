import type { ArtifactReference, RunSummary } from '@/domain/runtime/types';
import { artifactTypePresentation, type ArtifactTypePresentation } from '../artifactTypePresentation';
import { artifactFacet, type ArtifactFacet } from '../preview/previewKindCatalog';
import { fromReference, type ArtifactView } from '../view/ArtifactView';

/** T-134 会话内产物浏览器模型：搜索 / 类型 facet / 排序 / 列表分组 / 相对路径树 / 最近产物。 */
export type ArtifactSort = 'default' | 'recent' | 'oldest' | 'name-asc' | 'name-desc';

export interface ArtifactBrowserItem {
  key: string;
  artifact: ArtifactReference;
  view: ArtifactView;
  presentation: ArtifactTypePresentation;
  facet: ArtifactFacet;
  generatedAt: number;
  runId: string;
  runTask?: string;
}

export const FACET_OPTIONS: Array<{ value: ArtifactFacet | 'all'; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'image', label: '图片' },
  { value: 'document', label: '文档' },
  { value: 'table', label: '表格' },
  { value: 'web', label: '网页' },
  { value: 'code', label: '代码' },
  { value: 'media', label: '媒体' },
  { value: 'model3d', label: '3D' },
  { value: 'other', label: '其他' },
];

export const SORT_OPTIONS: Array<{ value: ArtifactSort; label: string }> = [
  { value: 'default', label: '默认顺序' },
  { value: 'recent', label: '按时间（新→旧）' },
  { value: 'oldest', label: '按时间（旧→新）' },
  { value: 'name-asc', label: '按名称（A→Z）' },
  { value: 'name-desc', label: '按名称（Z→A）' },
];

export function browserItem(artifact: ArtifactReference, options: {
  runId: string;
  primaryArtifactId?: string;
  run?: RunSummary;
}): ArtifactBrowserItem {
  const view = fromReference(artifact, { runId: options.runId, primaryArtifactId: options.primaryArtifactId });
  const presentation = artifactTypePresentation({ preview: view.preview, mimeType: view.mimeType });
  const timestamp = view.createdAt ?? options.run?.startedAt;
  const time = timestamp ? new Date(timestamp).getTime() : Number.NaN;
  return {
    key: `${options.runId}::${artifact.artifactId}`,
    artifact,
    view,
    presentation,
    facet: artifactFacet(view.preview?.kind),
    generatedAt: Number.isFinite(time) ? time : 0,
    runId: options.runId,
    runTask: options.run?.task?.trim() || undefined,
  };
}

export function buildBrowserItems(artifacts: ArtifactReference[], runsById?: Record<string, RunSummary>,
  primaryArtifactIdByRun?: Record<string, string | undefined>): ArtifactBrowserItem[] {
  return artifacts.map((artifact) => {
    const runId = artifact.runId ?? '';
    return browserItem(artifact, {
      runId,
      primaryArtifactId: primaryArtifactIdByRun?.[runId],
      run: runsById?.[runId],
    });
  });
}

export function filterBrowserItems(items: ArtifactBrowserItem[], query: string, facet: ArtifactFacet | 'all'): ArtifactBrowserItem[] {
  const term = query.trim().toLowerCase();
  return items.filter((item) => {
    if (facet !== 'all' && item.facet !== facet) return false;
    if (!term) return true;
    return item.view.name.toLowerCase().includes(term);
  });
}

export function sortBrowserItems(items: ArtifactBrowserItem[], sort: ArtifactSort): ArtifactBrowserItem[] {
  if (sort === 'default') return items;
  return [...items].sort((left, right) => {
    if (sort === 'name-asc' || sort === 'name-desc') {
      const order = left.view.name.localeCompare(right.view.name, 'zh-Hans');
      return sort === 'name-asc' ? order : -order;
    }
    const delta = left.generatedAt - right.generatedAt;
    return sort === 'recent' ? -delta : delta;
  });
}

export interface BrowserRunGroup {
  runId: string;
  run?: RunSummary;
  items: ArtifactBrowserItem[];
}

/** 列表视图保留 run 分组；默认顺序保持主产物优先（由调用方 item 顺序决定）。 */
export function groupBrowserItems(items: ArtifactBrowserItem[], runOrder: string[], runsById?: Record<string, RunSummary>): BrowserRunGroup[] {
  const orderIndex = new Map(runOrder.map((runId, index) => [runId, index]));
  const groups = new Map<string, ArtifactBrowserItem[]>();
  items.forEach((item) => groups.set(item.runId, [...(groups.get(item.runId) ?? []), item]));
  return [...groups.entries()]
    .sort(([left], [right]) => (orderIndex.get(left) ?? Number.MAX_SAFE_INTEGER) - (orderIndex.get(right) ?? Number.MAX_SAFE_INTEGER))
    .map(([runId, groupItems]) => ({ runId, run: runsById?.[runId], items: groupItems }));
}

export interface ArtifactTreeDir {
  path: string;
  name: string;
  dirs: ArtifactTreeDir[];
  items: ArtifactBrowserItem[];
}

/** 用已清洗的 `ArtifactView.relativePath` 建相对路径树；无常规路径的产物留在根。 */
export function buildArtifactTree(items: ArtifactBrowserItem[]): ArtifactTreeDir {
  const root: ArtifactTreeDir = { path: '', name: '', dirs: [], items: [] };
  items.forEach((item) => {
    const relative = item.view.relativePath;
    if (!relative) { root.items.push(item); return; }
    const segments = relative.split('/').filter(Boolean);
    if (segments.length <= 1) { root.items.push(item); return; }
    let current = root;
    segments.slice(0, -1).forEach((segment) => {
      const path = current.path ? `${current.path}/${segment}` : segment;
      let next = current.dirs.find((dir) => dir.name === segment);
      if (!next) {
        next = { path, name: segment, dirs: [], items: [] };
        current.dirs.push(next);
      }
      current = next;
    });
    current.items.push(item);
  });
  const sortDir = (dir: ArtifactTreeDir) => {
    dir.items.sort((left, right) => left.view.name.localeCompare(right.view.name, 'zh-Hans'));
    dir.dirs.sort((left, right) => left.name.localeCompare(right.name, 'zh-Hans'));
    dir.dirs.forEach(sortDir);
  };
  sortDir(root);
  return root;
}

export function treeItemCount(dir: ArtifactTreeDir): number {
  return dir.items.length + dir.dirs.reduce((total, child) => total + treeItemCount(child), 0);
}

export interface RecentArtifactGroup {
  title: string;
  items: ArtifactBrowserItem[];
}

/**
 * “最近产物”下拉：已打开项按打开时间倒序；其余按生成时间倒序。
 * 只使用当前会话传入的 items，不跨权限、不跨会话。
 */
export function buildRecentGroups(items: ArtifactBrowserItem[], openedKeys: string[], limit = 8): RecentArtifactGroup[] {
  const byKey = new Map(items.map((item) => [item.key, item]));
  const opened: ArtifactBrowserItem[] = [];
  openedKeys.forEach((key) => {
    const item = byKey.get(key);
    if (item && !opened.includes(item)) opened.push(item);
  });
  const openedSet = new Set(opened.map((item) => item.key));
  const remaining = items
    .filter((item) => !openedSet.has(item.key))
    .sort((left, right) => right.generatedAt - left.generatedAt);
  const groups: RecentArtifactGroup[] = [];
  if (opened.length > 0) groups.push({ title: '最近打开', items: opened.slice(0, limit) });
  if (remaining.length > 0) groups.push({ title: '按生成时间', items: remaining.slice(0, limit) });
  return groups;
}
