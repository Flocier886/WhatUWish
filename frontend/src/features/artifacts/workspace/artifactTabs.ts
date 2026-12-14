import type { ArtifactBrowserItem } from './artifactBrowserModel';
import type { ArtifactViewerState } from './viewState';

/**
 * T-20261214-192（D-082 · T-189 B）：产物文档标签模型。
 *
 * - 身份 `${runId}:${artifactId}`，与 URL 活动产物、预览缓存口径一致。
 * - 打开集合最多 12 个；第 13 个由 UI 拒绝并提示，不做静默淘汰。
 * - sessionStorage 只存打开集合 + 轻量视图状态 + 评论草稿文本；
 *   不存正文、object URL、`storageKey`、token、页面 URL。
 */
export const MAX_OPEN_ARTIFACT_TABS = 12;
export const ARTIFACT_TABS_STORAGE_PREFIX = 'uw-artifact-tabs:';
export const MAX_DRAFT_BYTES = 16 * 1024;

export interface OpenArtifactTab {
  key: string;
  runId: string;
  artifactId: string;
  openedAt: number;
}

export interface PersistedArtifactViewState {
  mode?: 'preview' | 'source';
  zoom?: number;
  fitWidth?: boolean;
  expandedPaths?: string[];
  wrap?: boolean;
  scrollTop?: number;
  pdfPage?: number;
  pdfZoom?: number;
  mediaTime?: number;
  mediaPaused?: boolean;
}

export interface PersistedArtifactTab {
  runId: string;
  artifactId: string;
  openedAt: number;
  viewState?: PersistedArtifactViewState;
  draft?: string;
}

export interface PersistedArtifactTabs {
  version: 1;
  tabs: PersistedArtifactTab[];
}

export interface LoadedArtifactTabs {
  tabs: OpenArtifactTab[];
  viewStates: Record<string, ArtifactViewerState>;
  drafts: Record<string, string>;
  corrupted: boolean;
}

export function artifactTabKey(runId: string, artifactId: string): string {
  return `${runId}:${artifactId}`;
}

export function browserItemTabKey(item: ArtifactBrowserItem): string {
  return artifactTabKey(item.runId, item.view.artifactId);
}

export function openTabForItem(item: ArtifactBrowserItem, openedAt = Date.now()): OpenArtifactTab {
  return { key: browserItemTabKey(item), runId: item.runId, artifactId: item.view.artifactId, openedAt };
}

export function storageKeyForSession(sessionId: string): string {
  return `${ARTIFACT_TABS_STORAGE_PREFIX}${sessionId}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function truncateUtf8(value: string, maxBytes: number): string {
  if (!value) return value;
  if (typeof TextEncoder === 'undefined') return value.slice(0, maxBytes);
  const encoder = new TextEncoder();
  if (encoder.encode(value).length <= maxBytes) return value;
  let result = '';
  let bytes = 0;
  for (const char of value) {
    const size = encoder.encode(char).length;
    if (bytes + size > maxBytes) break;
    result += char;
    bytes += size;
  }
  return result;
}

/** 只复制白名单字段；任何未知/危险键（url/storageKey/token/正文）都不会进入持久化。 */
export function sanitizeViewState(value: unknown): PersistedArtifactViewState | undefined {
  if (!isRecord(value)) return undefined;
  const zoom = finiteNumber(value.zoom);
  const scrollTop = finiteNumber(value.scrollTop);
  const pdfPage = finiteNumber(value.pdfPage);
  const pdfZoom = finiteNumber(value.pdfZoom);
  const mediaTime = finiteNumber(value.mediaTime);
  const expandedPaths = Array.isArray(value.expandedPaths)
    ? value.expandedPaths.filter((item): item is string => typeof item === 'string').slice(0, 200)
    : undefined;
  const state: PersistedArtifactViewState = {};
  if (value.mode === 'preview' || value.mode === 'source') state.mode = value.mode;
  if (zoom !== undefined) state.zoom = zoom;
  if (typeof value.fitWidth === 'boolean') state.fitWidth = value.fitWidth;
  if (expandedPaths) state.expandedPaths = expandedPaths.map((item) => item.slice(0, 512));
  if (typeof value.wrap === 'boolean') state.wrap = value.wrap;
  if (scrollTop !== undefined && scrollTop >= 0) state.scrollTop = scrollTop;
  if (pdfPage !== undefined && pdfPage >= 1) state.pdfPage = Math.round(pdfPage);
  if (pdfZoom !== undefined && pdfZoom > 0) state.pdfZoom = pdfZoom;
  if (mediaTime !== undefined && mediaTime >= 0) state.mediaTime = mediaTime;
  if (typeof value.mediaPaused === 'boolean') state.mediaPaused = value.mediaPaused;
  return Object.keys(state).length > 0 ? state : undefined;
}

function sanitizeDraft(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const truncated = truncateUtf8(value, MAX_DRAFT_BYTES);
  return truncated.trim() ? truncated : undefined;
}

function sanitizeStoredTab(value: unknown): PersistedArtifactTab | undefined {
  if (!isRecord(value)) return undefined;
  const { runId, artifactId } = value;
  if (typeof runId !== 'string' || !runId.trim()) return undefined;
  if (typeof artifactId !== 'string' || !artifactId.trim()) return undefined;
  const openedAt = finiteNumber(value.openedAt) ?? 0;
  const viewState = sanitizeViewState(value.viewState);
  const draft = sanitizeDraft(value.draft);
  return {
    runId: runId.trim(),
    artifactId: artifactId.trim(),
    openedAt,
    ...(viewState ? { viewState } : {}),
    ...(draft ? { draft } : {}),
  };
}

function safeStorage(): Storage | undefined {
  try {
    if (typeof window === 'undefined') return undefined;
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

/** 读取并按打开顺序、去重、12 上限校验；损坏/不可用只返回空集合，不抛错。 */
export function loadArtifactTabs(
  sessionId: string | undefined,
  storage: Storage | undefined = safeStorage(),
): LoadedArtifactTabs {
  const empty: LoadedArtifactTabs = { tabs: [], viewStates: {}, drafts: {}, corrupted: false };
  if (!sessionId || !storage) return empty;
  let raw: string | null;
  try {
    raw = storage.getItem(storageKeyForSession(sessionId));
  } catch {
    return empty;
  }
  if (!raw) return empty;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...empty, corrupted: true };
  }
  if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.tabs)) {
    return { ...empty, corrupted: true };
  }
  const tabs: OpenArtifactTab[] = [];
  const viewStates: Record<string, ArtifactViewerState> = {};
  const drafts: Record<string, string> = {};
  const seen = new Set<string>();
  parsed.tabs.forEach((entry, index) => {
    if (tabs.length >= MAX_OPEN_ARTIFACT_TABS) return;
    const tab = sanitizeStoredTab(entry);
    if (!tab) return;
    const key = artifactTabKey(tab.runId, tab.artifactId);
    if (seen.has(key)) return;
    seen.add(key);
    tabs.push({ key, runId: tab.runId, artifactId: tab.artifactId, openedAt: tab.openedAt || index });
    if (tab.viewState) {
      viewStates[key] = tab.viewState as ArtifactViewerState;
    }
    if (tab.draft) drafts[key] = tab.draft;
  });
  return { tabs, viewStates, drafts, corrupted: false };
}

export interface SaveArtifactTabsInput {
  tabs: OpenArtifactTab[];
  viewStates: Record<string, ArtifactViewerState>;
  drafts: Record<string, string>;
}

/** 只写白名单字段；序列化/配额失败只影响持久化，不影响内存状态。 */
export function saveArtifactTabs(
  sessionId: string | undefined,
  input: SaveArtifactTabsInput,
  storage: Storage | undefined = safeStorage(),
): void {
  if (!sessionId || !storage) return;
  const tabs: PersistedArtifactTab[] = input.tabs.slice(0, MAX_OPEN_ARTIFACT_TABS).map((tab) => {
    const viewState = sanitizeViewState(input.viewStates[tab.key]);
    const draft = sanitizeDraft(input.drafts[tab.key]);
    return {
      runId: tab.runId,
      artifactId: tab.artifactId,
      openedAt: tab.openedAt,
      ...(viewState ? { viewState } : {}),
      ...(draft ? { draft } : {}),
    };
  });
  const payload: PersistedArtifactTabs = { version: 1, tabs };
  try {
    storage.setItem(storageKeyForSession(sessionId), JSON.stringify(payload));
  } catch {
    // sessionStorage 不可用/超配额：保留内存状态，不阻断使用。
  }
}

/** 关闭确认只关心是否存在未提交草稿；空白草稿也视为未提交（取消后才安全关闭）。 */
export function hasDraftInPane(container: HTMLElement | null | undefined): boolean {
  return Boolean(container?.querySelector('textarea[placeholder="写下这里要怎么改"]'));
}
