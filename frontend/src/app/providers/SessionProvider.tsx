import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ConversationSnapshot, RuntimeIssue, SessionRunSummaryPage, SessionSummary } from '@/domain/runtime/types';
import type { RuntimeDataSource, SessionUpdatePatch } from '@/gateways/RuntimeDataSource';
import type { SessionRunSummarySource } from '@/gateways/RuntimeEventApiDataSource';
import { conversationFileApi } from '@/gateways/ConversationFileApi';
import { isAppError } from '@/gateways/app-error';
import { queryKeys } from '@/app/query/queryKeys';
import { flattenSessionPages, sessionPageCapabilities, SESSION_PAGE_SIZE, useSessionListQuery } from '@/app/query/useSessionListQuery';
import type {
  CreateSessionResult, SessionDeleteOutcome, SessionDeletionImpact, SessionMutationOutcome, SessionViewState,
} from './types';

/** RunStreamProvider 通过组合根注册的会话事件；SessionProvider 不直接读取 RunStreamContext。 */
export interface SessionBridge {
  onSessionSelected?(sessionId: string): void;
  /** T-154：摘要优先 hydration 的唯一投递口；RunStreamProvider 不再自行请求摘要。 */
  onConversationSummariesLoaded?(sessionId: string, page: SessionRunSummaryPage): void;
  onConversationLoaded?(snapshot: ConversationSnapshot): void;
  onConversationLoadFailed?(sessionId: string, cause: unknown): void;
  onIssue?(issue: RuntimeIssue): void;
}

export interface EnsureSessionForRunResult {
  session?: SessionSummary;
  error?: unknown;
}

/** 列表失败的最小分类：首页只区分“重新登录”与“重试”。 */
export type SessionListErrorKind = 'OFFLINE' | 'AUTH' | 'SERVER';

export interface SessionContextValue {
  sessionId: string;
  sessionViewState: SessionViewState;
  sessions: SessionSummary[];
  sessionSummaries: Record<string, SessionSummary>;
  sessionList: SessionSummary[];
  sessionListActive: boolean;
  sessionsSearching: boolean;
  /** 首屏/新筛选无缓存时的加载态；有旧缓存时保持旧列表不闪空。 */
  sessionsLoading: boolean;
  /** 当前列表查询失败；`refreshSessions` 即统一重试入口。 */
  sessionsError: boolean;
  /** 仅当 `sessionsError` 为 true 时存在；401/403 → AUTH，网络/5xx → OFFLINE/SERVER。 */
  sessionsErrorKind?: SessionListErrorKind;
  sessionArchivedView: boolean;
  sessionLifecycleEnabled: boolean;
  sessionsHasMore: boolean;
  sessionsLoadingMore: boolean;
  searchSessions(query: string): Promise<void>;
  setSessionArchivedView(archived: boolean): Promise<void>;
  updateSession(sessionId: string, patch: SessionUpdatePatch): Promise<SessionMutationOutcome>;
  deleteSession(sessionId: string): Promise<SessionDeleteOutcome>;
  loadSessionDeletionImpact(sessionId: string): Promise<SessionDeletionImpact>;
  loadMoreSessions(): Promise<void>;
  selectSession(sessionId: string): Promise<void>;
  createSession(): Promise<string | undefined>;
  createSessionResult(): Promise<CreateSessionResult>;
  /** 供 RunStreamProvider 在首页发送时落一条壳会话，不触发历史 hydration。 */
  ensureSessionForRun(): Promise<EnsureSessionForRunResult>;
  refreshSessions(): Promise<void>;
}

const SessionContext = createContext<SessionContextValue | undefined>(undefined);

interface SessionHydrationState {
  sessionId: string;
  state: SessionViewState;
}

const idleHydration: SessionHydrationState = { sessionId: '', state: 'IDLE' };
const activeSessionKey = 'runtime-active-session-id';

/** 后端排序：pinned DESC, last_active_at DESC, session_id DESC。 */
function sortSessionSummaries(list: SessionSummary[]): SessionSummary[] {
  return [...list].sort((left, right) => Number(right.pinned === true) - Number(left.pinned === true)
    || right.updatedAt.localeCompare(left.updatedAt)
    || right.sessionId.localeCompare(left.sessionId));
}

function patchSessionSummary(session: SessionSummary, patch: SessionUpdatePatch): SessionSummary {
  return {
    ...session,
    ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
    ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
    ...(patch.archived !== undefined ? { archived: patch.archived } : {}),
  };
}

/** 刷新或新开标签页后恢复上次查看的会话；文件内容仍须经过独立令牌校验。 */
function readStoredSessionId(): string {
  try { return window.localStorage.getItem(activeSessionKey) || window.sessionStorage.getItem(activeSessionKey) || ''; }
  catch { return ''; }
}

/** 首页只按“要不要重新登录”分流；不改后端 DTO，也不把 AppError 原文透出到界面。 */
function classifySessionListError(cause: unknown): SessionListErrorKind {
  const candidate = cause as { status?: unknown; code?: unknown } | undefined;
  const status = isAppError(cause)
    ? cause.status
    : typeof candidate?.status === 'number' ? candidate.status : undefined;
  const code = isAppError(cause)
    ? cause.code
    : typeof candidate?.code === 'string' ? candidate.code : undefined;
  if (status === 401 || status === 403) return 'AUTH';
  if (status === 0 || code === 'NETWORK_ERROR') return 'OFFLINE';
  return 'SERVER';
}

function isSessionNotFound(cause: unknown): boolean {
  if (cause && typeof cause === 'object') {
    const candidate = cause as { status?: unknown; code?: unknown; message?: unknown };
    if (candidate.status === 404) return true;
    if (typeof candidate.code === 'string' && /NOT_FOUND/i.test(candidate.code)) return true;
    if (typeof candidate.message === 'string' && /404|NOT_FOUND|未找到|不存在|已删除/.test(candidate.message)) return true;
    return false;
  }
  return typeof cause === 'string' && /404|NOT_FOUND|未找到|不存在|已删除/.test(cause);
}

/**
 * 会话列表、当前会话与历史 hydration 的唯一所有者。
 * T-16：列表读取/分页/搜索统一走 React Query；Run 事件流仍由 RunStreamProvider 持有。
 */
export function SessionProvider({ children, dataSource, bridge, initialSessionId }: PropsWithChildren<{
  dataSource: RuntimeDataSource;
  bridge?: { current: SessionBridge };
  /** 测试注入；未提供时按本地存储恢复。 */
  initialSessionId?: string;
}>) {
  const queryClient = useQueryClient();
  const [activeSessionId, setActiveSessionId] = useState(() => initialSessionId ?? readStoredSessionId());
  const selectedSessionId = useRef(activeSessionId);
  const mounted = useRef(true);
  const [sessionSummaries, setSessionSummaries] = useState<Record<string, SessionSummary>>({});
  const sessionSummariesRef = useRef<Record<string, SessionSummary>>({});
  const [sessionQuery, setSessionQuery] = useState('');
  const [sessionArchivedView, setSessionArchivedViewState] = useState(false);
  const [sessionLifecycleEnabled, setSessionLifecycleEnabled] = useState(false);
  // D175：能力真正切换（false↔true）时递增查询代次，丢弃旧游标/旧缓存页重新分页。
  const [sessionLifecycleGeneration, setSessionLifecycleGeneration] = useState(0);
  const lifecycleKnownRef = useRef<boolean | undefined>(undefined);
  // 尚未出现在服务端列表里的会话：新建壳会话与深链打开的首屏外会话。
  const [supplementalSessions, setSupplementalSessions] = useState<SessionSummary[]>([]);
  // 乐观改名/置顶/归档；失败时移除即回滚，列表始终由服务端缓存 + 本层补丁派生。
  const [pendingPatches, setPendingPatches] = useState<Record<string, SessionUpdatePatch>>({});
  const [removedSessionIds, setRemovedSessionIds] = useState<ReadonlySet<string>>(() => new Set());
  const [sessionHydration, setSessionHydration] = useState<SessionHydrationState>(idleHydration);
  const hydratingSession = useRef<string | null>(null);
  const sessionsRef = useRef<SessionSummary[]>([]);
  const sessionListRef = useRef<SessionSummary[]>([]);
  const browseActiveRef = useRef(false);

  const defaultFilters = useMemo(() => ({ q: '', archived: false, limit: SESSION_PAGE_SIZE }), []);
  const browseFilters = useMemo(() => ({ q: sessionQuery, archived: sessionArchivedView, limit: SESSION_PAGE_SIZE }),
    [sessionQuery, sessionArchivedView]);
  const browseActive = Boolean(sessionQuery) || sessionArchivedView;
  browseActiveRef.current = browseActive;

  const defaultQuery = useSessionListQuery(dataSource, defaultFilters, { lifecycleGeneration: sessionLifecycleGeneration });
  const browseQuery = useSessionListQuery(dataSource, browseFilters, {
    enabled: browseActive,
    lifecycleGeneration: sessionLifecycleGeneration,
  });
  const defaultRemote = useMemo(() => flattenSessionPages(defaultQuery.data), [defaultQuery.data]);
  const browseRemote = useMemo(() => flattenSessionPages(browseQuery.data), [browseQuery.data]);

  useEffect(() => { sessionSummariesRef.current = sessionSummaries; }, [sessionSummaries]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    try { window.localStorage.setItem(activeSessionKey, activeSessionId); }
    catch {
      try { window.sessionStorage.setItem(activeSessionKey, activeSessionId); }
      catch { /* 浏览器禁用存储时仍允许当前标签页继续使用。 */ }
    }
  }, [activeSessionId]);

  const activateSession = useCallback((sessionId: string) => {
    selectedSessionId.current = sessionId;
    setActiveSessionId(sessionId);
  }, []);

  const reportIssue = useCallback((issue: RuntimeIssue) => {
    bridge?.current.onIssue?.(issue);
  }, [bridge]);

  const mergeSummaries = useCallback((items: SessionSummary[]) => {
    if (items.length === 0) return;
    setSessionSummaries((current) => {
      const next = { ...current };
      // localOnly 只在明确标记时保留；服务端列表返回的会话一律视为已落账。
      items.forEach((item) => { next[item.sessionId] = { ...current[item.sessionId], ...item, localOnly: item.localOnly === true }; });
      return next;
    });
  }, []);

  const applyPatch = useCallback((session: SessionSummary) => {
    const patch = pendingPatches[session.sessionId];
    return patch ? patchSessionSummary(session, patch) : session;
  }, [pendingPatches]);

  const sessions = useMemo(() => {
    const remoteIds = new Set(defaultRemote.map((session) => session.sessionId));
    const extras = supplementalSessions.filter((session) => !remoteIds.has(session.sessionId));
    return sortSessionSummaries([...extras, ...defaultRemote].map(applyPatch))
      .filter((session) => session.archived !== true && !removedSessionIds.has(session.sessionId));
  }, [applyPatch, defaultRemote, removedSessionIds, supplementalSessions]);

  const sessionList = useMemo(() => {
    if (!browseActive) return sessions;
    return sortSessionSummaries(browseRemote.map(applyPatch)
      .filter((session) => (session.archived === true) === sessionArchivedView && !removedSessionIds.has(session.sessionId)));
  }, [applyPatch, browseActive, browseRemote, removedSessionIds, sessionArchivedView, sessions]);

  useEffect(() => { sessionsRef.current = sessions; }, [sessions]);
  useEffect(() => { sessionListRef.current = sessionList; }, [sessionList]);

  useEffect(() => { if (defaultRemote.length > 0) mergeSummaries(defaultRemote); }, [defaultRemote, mergeSummaries]);
  useEffect(() => { if (browseRemote.length > 0) mergeSummaries(browseRemote); }, [browseRemote, mergeSummaries]);

  useEffect(() => {
    const capabilities = sessionPageCapabilities(defaultQuery.data) ?? sessionPageCapabilities(browseQuery.data);
    if (!capabilities) return;
    const next = capabilities.sessionLifecycle === true;
    // 首次获知能力不做代次切换；之后能力变化才重置分页游标与缓存。
    if (lifecycleKnownRef.current !== undefined && lifecycleKnownRef.current !== next) {
      setSessionLifecycleGeneration((value) => value + 1);
    }
    lifecycleKnownRef.current = next;
    setSessionLifecycleEnabled(next);
  }, [browseQuery.data, defaultQuery.data]);

  // 服务端列表已包含的补充会话不再本地持有，避免刷新后重复。
  useEffect(() => {
    const remoteIds = new Set(defaultRemote.map((session) => session.sessionId));
    setSupplementalSessions((current) => {
      const next = current.filter((session) => !remoteIds.has(session.sessionId));
      return next.length === current.length ? current : next;
    });
  }, [defaultRemote]);

  /** 列表错误沿用现有 issue 通道；重试入口是 refreshSessions，不新增视觉。 */
  useEffect(() => {
    if (defaultQuery.isError) {
      reportIssue({ id: `sessions-${Date.now()}`, message: '无法加载会话列表，请稍后重试。' });
    }
  }, [defaultQuery.isError, reportIssue]);

  useEffect(() => {
    if (browseActive && browseQuery.isError) {
      reportIssue({ id: `sessions-search-${Date.now()}`, message: '无法加载会话列表，请稍后重试。' });
    }
  }, [browseActive, browseQuery.isError, reportIssue]);

  const refetchDefault = defaultQuery.refetch;
  const refetchBrowse = browseQuery.refetch;
  const refreshSessions = useCallback(async () => {
    await refetchDefault();
    if (browseActiveRef.current) await refetchBrowse();
  }, [refetchBrowse, refetchDefault]);

  const searchSessions = useCallback(async (query: string) => {
    setSessionQuery(query.trim());
  }, []);

  const setSessionArchivedView = useCallback(async (archived: boolean) => {
    setSessionArchivedViewState(archived);
  }, []);

  /** 滚动到侧栏底部时加载下一页；默认视图与搜索/归档视图各自使用游标。 */
  const loadMoreSessions = useCallback(async () => {
    const active = browseActiveRef.current ? browseQuery : defaultQuery;
    if (!active.hasNextPage || active.isFetchingNextPage) return;
    await active.fetchNextPage();
  }, [browseQuery, defaultQuery]);

  const hydrateSession = useCallback(async (sessionId: string, keepReady = false) => {
    if (!sessionId || hydratingSession.current === sessionId) return;
    hydratingSession.current = sessionId;
    // 同会话重复选择且当前已 READY 时不闪 LOADING；快照仍在后台刷新。
    if (!keepReady) setSessionHydration({ sessionId, state: 'LOADING' });
    try {
      // T-154：摘要能力存在时整页只发一次摘要，不拉全量详情；由 bridge 把骨架页交给
      // RunStreamProvider。摘要失败才回退旧详情（错误不外抛，避免误判 NOT_FOUND）。
      const summarySource = dataSource as RuntimeDataSource & SessionRunSummarySource;
      const listSummaries = summarySource.listSessionRunSummaries;
      const deliverSummaries = bridge?.current.onConversationSummariesLoaded;
      if (typeof listSummaries === 'function' && typeof deliverSummaries === 'function') {
        try {
          const page = await listSummaries.call(dataSource, sessionId, { limit: 50 });
          if (selectedSessionId.current !== sessionId) return;
          const session = page.session;
          if (session) {
            mergeSummaries([session]);
            // 归档会话可通过直链只读打开，但不回到“最近”列表；标题由 sessionSummaries 提供。
            if (session.archived !== true) {
              setSupplementalSessions((current) => sortSessionSummaries([session,
                ...current.filter((item) => item.sessionId !== sessionId)]));
            }
          }
          deliverSummaries(sessionId, page);
          if (selectedSessionId.current === sessionId) setSessionHydration({ sessionId, state: 'READY' });
          return;
        } catch {
          // 404/501/网络错误/契约异常：继续走旧详情，最终状态由详情请求决定。
        }
      }
      const snapshot = await dataSource.getConversation(sessionId);
      if (selectedSessionId.current !== sessionId) return;
      mergeSummaries([snapshot.session]);
      // 归档会话可通过直链只读打开，但不回到“最近”列表；标题由 sessionSummaries 提供。
      if (snapshot.session.archived !== true) {
        setSupplementalSessions((current) => sortSessionSummaries([snapshot.session,
          ...current.filter((item) => item.sessionId !== sessionId)]));
      }
      bridge?.current.onConversationLoaded?.(snapshot);
      if (selectedSessionId.current === sessionId) setSessionHydration({ sessionId, state: 'READY' });
    } catch (cause) {
      if (selectedSessionId.current === sessionId) {
        // 保留当前 URL 与 activeSessionId，由页面显示明确空态，而不是静默回首页。
        setSessionHydration({ sessionId, state: isSessionNotFound(cause) ? 'NOT_FOUND' : 'ERROR' });
        bridge?.current.onConversationLoadFailed?.(sessionId, cause);
        void refreshSessions();
      }
    } finally {
      if (hydratingSession.current === sessionId) hydratingSession.current = null;
    }
  }, [bridge, dataSource, mergeSummaries, refreshSessions]);

  useEffect(() => { if (activeSessionId) void hydrateSession(activeSessionId); }, [activeSessionId, hydrateSession]);

  const selectSession = useCallback(async (sessionId: string) => {
    const sameSession = selectedSessionId.current === sessionId;
    const keepReady = sameSession && sessionHydration.sessionId === sessionId && sessionHydration.state === 'READY';
    activateSession(sessionId);
    bridge?.current.onSessionSelected?.(sessionId);
    // P2-2：切回已加载过的会话也要先对齐最新快照；同会话已 READY 时只后台刷新，不闪 LOADING。
    if (!keepReady) {
      setSessionHydration((current) => current.sessionId === sessionId && current.state === 'LOADING'
        ? current : { sessionId, state: 'LOADING' });
    }
    await hydrateSession(sessionId, keepReady);
  }, [activateSession, bridge, hydrateSession, sessionHydration.sessionId, sessionHydration.state]);

  const createSessionResult = useCallback(async (): Promise<CreateSessionResult> => {
    try {
      // 显式创建得到的是尚未落账的壳会话：只用于需要文件凭据的场景，不提供生命周期操作。
      const created = await dataSource.createSession();
      const session: SessionSummary = { ...created, localOnly: true };
      if (mounted.current) {
        mergeSummaries([session]);
        setSupplementalSessions((current) => sortSessionSummaries([session,
          ...current.filter((item) => item.sessionId !== session.sessionId)]));
        void queryClient.invalidateQueries({ queryKey: queryKeys.sessions.all });
      }
      activateSession(session.sessionId);
      return { ok: true, sessionId: session.sessionId };
    } catch (cause) {
      const message = cause instanceof Error && cause.message ? cause.message : '无法创建新对话，请稍后重试。';
      reportIssue({ id: `create-session-${Date.now()}`, message });
      return { ok: false, message };
    }
  }, [activateSession, dataSource, mergeSummaries, queryClient, reportIssue]);

  /** 保持简报冻结的返回契约；需要失败文案的页面使用 createSessionResult。 */
  const createSession = useCallback(async (): Promise<string | undefined> => {
    const result = await createSessionResult();
    return result.ok ? result.sessionId : undefined;
  }, [createSessionResult]);

  /** 首页发送且未绑定会话：创建壳会话并立即设为当前会话，不触发历史 hydration。 */
  const ensureSessionForRun = useCallback(async (): Promise<EnsureSessionForRunResult> => {
    try {
      const created = await dataSource.createSession();
      const session: SessionSummary = { ...created, localOnly: true };
      if (mounted.current) {
        mergeSummaries([session]);
        setSupplementalSessions((current) => sortSessionSummaries([session,
          ...current.filter((item) => item.sessionId !== session.sessionId)]));
        void queryClient.invalidateQueries({ queryKey: queryKeys.sessions.all });
      }
      activateSession(session.sessionId);
      return { session };
    } catch (error) {
      return { error };
    }
  }, [activateSession, dataSource, mergeSummaries, queryClient]);

  /** 改名/置顶/归档：先乐观更新补丁，失败移除补丁回滚，成功后以服务端返回为准并失效列表。 */
  const updateSession = useCallback(async (sessionId: string, patch: SessionUpdatePatch): Promise<SessionMutationOutcome> => {
    const summariesSnapshot = sessionSummariesRef.current;
    setPendingPatches((current) => ({ ...current, [sessionId]: { ...current[sessionId], ...patch } }));
    setSessionSummaries((current) => {
      const existing = current[sessionId];
      return existing ? { ...current, [sessionId]: patchSessionSummary(existing, patch) } : current;
    });
    try {
      const session = await dataSource.updateSession(sessionId, patch);
      if (mounted.current) {
        setSessionSummaries((current) => ({ ...current, [sessionId]: session }));
        setPendingPatches((current) => {
          if (!(sessionId in current)) return current;
          const next = { ...current };
          delete next[sessionId];
          return next;
        });
        void queryClient.invalidateQueries({ queryKey: queryKeys.sessions.all });
        void queryClient.invalidateQueries({ queryKey: queryKeys.runs.bySession(sessionId) });
      }
      return { ok: true, session };
    } catch (error) {
      if (mounted.current) {
        setSessionSummaries(summariesSnapshot);
        setPendingPatches((current) => {
          if (!(sessionId in current)) return current;
          const next = { ...current };
          delete next[sessionId];
          return next;
        });
      }
      return { ok: false, error };
    }
  }, [dataSource, queryClient]);

  /** 软删除成功后从列表缓存、补充会话与摘要中移除；删除当前会话时清空活动会话。 */
  const deleteSession = useCallback(async (sessionId: string): Promise<SessionDeleteOutcome> => {
    try {
      const result = await dataSource.deleteSession(sessionId);
      if (mounted.current) {
        setRemovedSessionIds((current) => current.has(sessionId) ? current : new Set(current).add(sessionId));
        setSupplementalSessions((current) => current.filter((session) => session.sessionId !== sessionId));
        setSessionSummaries((current) => {
          if (!current[sessionId]) return current;
          const next = { ...current };
          delete next[sessionId];
          return next;
        });
        if (selectedSessionId.current === sessionId) activateSession('');
        void queryClient.invalidateQueries({ queryKey: queryKeys.sessions.all });
        void queryClient.invalidateQueries({ queryKey: queryKeys.runs.bySession(sessionId) });
      }
      return { ok: true, result };
    } catch (error) {
      return { ok: false, error };
    }
  }, [activateSession, dataSource, queryClient]);

  /** 删除确认前的只读统计：优先用列表摘要产物数，缺失时退回分页扫描 Replay。 */
  const loadSessionDeletionImpact = useCallback(async (sessionId: string): Promise<SessionDeletionImpact> => {
    const known = sessionSummariesRef.current[sessionId]
      ?? sessionsRef.current.find((session) => session.sessionId === sessionId)
      ?? sessionListRef.current.find((session) => session.sessionId === sessionId);
    let runCount = known?.runCount ?? 0;
    let artifactCount: number | undefined = typeof known?.artifactCount === 'number' && Number.isFinite(known.artifactCount)
      ? Math.max(0, Math.floor(known.artifactCount))
      : undefined;
    // 文件计数与产物统计相互独立，并行发起，避免串行等待。
    const fileCountPromise = conversationFileApi.list(sessionId)
      .then((items) => items.length)
      .catch(() => undefined);

    if (artifactCount === undefined) {
      // D184：旧后端/未落账壳会话没有摘要 artifactCount 时才扫描 Replay（最多 20 页 × 100 Run）。
      const artifactIds = new Set<string>();
      let fetchedRuns = 0;
      let after: string | undefined;
      try {
        for (let pageIndex = 0; pageIndex < 20; pageIndex += 1) {
          const snapshot = await dataSource.getConversation(sessionId, after, 100);
          fetchedRuns += snapshot.replays.length;
          snapshot.replays.forEach((replay) => replay.events.forEach((event) => {
            const payload = event.payload as { artifactId?: unknown; artifactIds?: unknown };
            if (typeof payload.artifactId === 'string' && payload.artifactId) artifactIds.add(payload.artifactId);
            if (Array.isArray(payload.artifactIds)) {
              payload.artifactIds.forEach((artifactId) => {
                if (typeof artifactId === 'string' && artifactId) artifactIds.add(artifactId);
              });
            }
          }));
          if (!snapshot.hasMore || !snapshot.nextCursor) break;
          after = snapshot.nextCursor;
        }
        runCount = Math.max(runCount, fetchedRuns);
      } catch { /* 统计失败时退回已知运行数，不阻塞删除确认。 */ }
      artifactCount = artifactIds.size;
    }
    return { runCount, fileCount: await fileCountPromise, artifactCount };
  }, [dataSource]);

  const sessionViewState: SessionViewState = activeSessionId
    ? (sessionHydration.sessionId === activeSessionId ? sessionHydration.state : 'LOADING')
    : 'IDLE';
  const sessionListActive = browseActive;
  const sessionsHasMore = browseActive ? Boolean(browseQuery.hasNextPage) : Boolean(defaultQuery.hasNextPage);
  const sessionsLoadingMore = browseActive ? browseQuery.isFetchingNextPage : defaultQuery.isFetchingNextPage;
  const sessionsSearching = browseActive && (browseQuery.isPending || (browseQuery.isFetching && !browseQuery.isFetchingNextPage));
  const sessionsLoading = browseActive
    ? (browseQuery.isPending || (browseQuery.isFetching && !browseQuery.isFetchingNextPage))
    : defaultQuery.isPending;
  const sessionsError = browseActive
    ? browseQuery.isError && !browseQuery.isFetching
    : defaultQuery.isError && !defaultQuery.isFetching;
  const sessionsErrorKind = sessionsError
    ? classifySessionListError(browseActive ? browseQuery.error : defaultQuery.error)
    : undefined;

  const value = useMemo<SessionContextValue>(() => ({
    sessionId: activeSessionId,
    sessionViewState,
    sessions,
    sessionSummaries,
    sessionList,
    sessionListActive,
    sessionsSearching,
    sessionsLoading,
    sessionsError,
    sessionsErrorKind,
    sessionArchivedView,
    sessionLifecycleEnabled,
    sessionsHasMore,
    sessionsLoadingMore,
    searchSessions,
    setSessionArchivedView,
    updateSession,
    deleteSession,
    loadSessionDeletionImpact,
    loadMoreSessions,
    selectSession,
    createSession,
    createSessionResult,
    ensureSessionForRun,
    refreshSessions,
  }), [activeSessionId, sessionViewState, sessions, sessionSummaries, sessionList, sessionListActive,
    sessionsSearching, sessionsLoading, sessionsError, sessionsErrorKind, sessionArchivedView,
    sessionLifecycleEnabled, sessionsHasMore, sessionsLoadingMore,
    searchSessions, setSessionArchivedView, updateSession, deleteSession, loadSessionDeletionImpact,
    loadMoreSessions, selectSession, createSession, createSessionResult, ensureSessionForRun, refreshSessions]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSessionContext(): SessionContextValue {
  const context = useContext(SessionContext);
  if (!context) throw new Error('useSessionContext 必须在 SessionProvider 中使用。');
  return context;
}
