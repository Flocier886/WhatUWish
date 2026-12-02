import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import type { ConversationSnapshot, RuntimeIssue, SessionSummary } from '@/domain/runtime/types';
import type { RuntimeDataSource, SessionUpdatePatch } from '@/gateways/RuntimeDataSource';
import { conversationFileApi } from '@/gateways/ConversationFileApi';
import type {
  CreateSessionResult, SessionDeleteOutcome, SessionDeletionImpact, SessionMutationOutcome, SessionViewState,
} from './types';

/** RunStreamProvider 通过组合根注册的会话事件；SessionProvider 不直接读取 RunStreamContext。 */
export interface SessionBridge {
  onSessionSelected?(sessionId: string): void;
  onConversationLoaded?(snapshot: ConversationSnapshot): void;
  onConversationLoadFailed?(sessionId: string, cause: unknown): void;
  onIssue?(issue: RuntimeIssue): void;
}

export interface EnsureSessionForRunResult {
  session?: SessionSummary;
  error?: unknown;
}

export interface SessionContextValue {
  sessionId: string;
  sessionViewState: SessionViewState;
  sessions: SessionSummary[];
  sessionSummaries: Record<string, SessionSummary>;
  sessionList: SessionSummary[];
  sessionListActive: boolean;
  sessionsSearching: boolean;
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

interface SessionPageState {
  nextCursor?: string;
  hasMore: boolean;
  loading: boolean;
}

interface SessionHydrationState {
  sessionId: string;
  state: SessionViewState;
}

const emptySessionPage: SessionPageState = { hasMore: false, loading: false };
const idleHydration: SessionHydrationState = { sessionId: '', state: 'IDLE' };
const activeSessionKey = 'runtime-active-session-id';

/** 后端排序：pinned DESC, last_active_at DESC, session_id DESC。 */
function sortSessionSummaries(list: SessionSummary[]): SessionSummary[] {
  return [...list].sort((left, right) => Number(right.pinned === true) - Number(left.pinned === true)
    || right.updatedAt.localeCompare(left.updatedAt)
    || right.sessionId.localeCompare(left.sessionId));
}

function mergeSessionPage(existing: SessionSummary[], incoming: SessionSummary[]): SessionSummary[] {
  const known = new Set(existing.map((session) => session.sessionId));
  const merged = [...existing, ...incoming.filter((session) => !known.has(session.sessionId))];
  const updated = new Map(incoming.map((session) => [session.sessionId, session]));
  return sortSessionSummaries(merged.map((session) => updated.get(session.sessionId) ?? session));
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
 * 不持有 Run 事件流；会话快照通过 bridge 交给 RunStreamProvider 消费。
 */
export function SessionProvider({ children, dataSource, bridge, initialSessionId }: PropsWithChildren<{
  dataSource: RuntimeDataSource;
  bridge?: { current: SessionBridge };
  /** 测试注入；未提供时按本地存储恢复。 */
  initialSessionId?: string;
}>) {
  const [activeSessionId, setActiveSessionId] = useState(() => initialSessionId ?? readStoredSessionId());
  const selectedSessionId = useRef(activeSessionId);
  const mounted = useRef(true);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const sessionsRef = useRef<SessionSummary[]>([]);
  const [sessionSummaries, setSessionSummaries] = useState<Record<string, SessionSummary>>({});
  const sessionSummariesRef = useRef<Record<string, SessionSummary>>({});
  const [sessionList, setSessionList] = useState<SessionSummary[]>([]);
  const sessionListRef = useRef<SessionSummary[]>([]);
  const [sessionsSearching, setSessionsSearching] = useState(false);
  const [sessionQuery, setSessionQuery] = useState('');
  const sessionQueryRef = useRef('');
  const [sessionArchivedView, setSessionArchivedViewState] = useState(false);
  const archivedViewRef = useRef(false);
  const [sessionLifecycleEnabled, setSessionLifecycleEnabled] = useState(false);
  const sessionListSeq = useRef(0);
  const [browsePage, setBrowsePage] = useState<SessionPageState>(emptySessionPage);
  const browsePageRef = useRef<SessionPageState>(emptySessionPage);
  const [sessionPage, setSessionPage] = useState<SessionPageState>(emptySessionPage);
  const sessionPageRef = useRef<SessionPageState>(emptySessionPage);
  const [sessionHydration, setSessionHydration] = useState<SessionHydrationState>(idleHydration);
  const hydratingSession = useRef<string | null>(null);

  useEffect(() => { sessionsRef.current = sessions; }, [sessions]);
  useEffect(() => { sessionSummariesRef.current = sessionSummaries; }, [sessionSummaries]);
  useEffect(() => { sessionListRef.current = sessionList; }, [sessionList]);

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

  const applySessionPage = useCallback((page: SessionPageState) => {
    sessionPageRef.current = page;
    setSessionPage(page);
  }, []);

  const applyBrowsePage = useCallback((page: SessionPageState) => {
    browsePageRef.current = page;
    setBrowsePage(page);
  }, []);

  const mergeSummaries = useCallback((items: SessionSummary[]) => {
    if (items.length === 0) return;
    setSessionSummaries((current) => {
      const next = { ...current };
      // localOnly 只在明确标记时保留；服务端列表返回的会话一律视为已落账。
      items.forEach((item) => { next[item.sessionId] = { ...current[item.sessionId], ...item, localOnly: item.localOnly === true }; });
      return next;
    });
  }, []);

  const refreshSessions = useCallback(async () => {
    try {
      const page = await dataSource.listSessions({ limit: 20 });
      if (!mounted.current) return;
      setSessions(page.sessions);
      mergeSummaries(page.sessions);
      if (page.capabilities) setSessionLifecycleEnabled(page.capabilities.sessionLifecycle === true);
      applySessionPage({ nextCursor: page.nextCursor, hasMore: page.hasMore, loading: false });
      // 默认视图下侧栏直接复用列表；搜索/归档视图由 refreshSessionList 独立维护。
      if (!sessionQueryRef.current && !archivedViewRef.current) setSessionList(page.sessions);
    } catch {
      reportIssue({ id: `sessions-${Date.now()}`, message: '无法加载会话列表，请稍后重试。' });
    }
  }, [applySessionPage, dataSource, mergeSummaries, reportIssue]);

  useEffect(() => { void refreshSessions(); }, [refreshSessions]);

  /** 搜索/归档视图独立分页；默认视图直接复用主列表，避免影响首页“最近会话”。 */
  const refreshSessionList = useCallback(async () => {
    if (!sessionQueryRef.current && !archivedViewRef.current) {
      sessionListSeq.current += 1;
      setSessionList(sessionsRef.current);
      setSessionsSearching(false);
      return;
    }
    const requestId = ++sessionListSeq.current;
    setSessionsSearching(true);
    try {
      const page = await dataSource.listSessions({
        q: sessionQueryRef.current || undefined,
        archived: archivedViewRef.current,
        limit: 20,
      });
      if (!mounted.current || requestId !== sessionListSeq.current) return;
      setSessionList(page.sessions);
      mergeSummaries(page.sessions);
      if (page.capabilities) setSessionLifecycleEnabled(page.capabilities.sessionLifecycle === true);
      applyBrowsePage({ nextCursor: page.nextCursor, hasMore: page.hasMore, loading: false });
    } catch {
      if (requestId === sessionListSeq.current) {
        reportIssue({ id: `sessions-search-${Date.now()}`, message: '无法加载会话列表，请稍后重试。' });
      }
    } finally {
      if (requestId === sessionListSeq.current && mounted.current) setSessionsSearching(false);
    }
  }, [applyBrowsePage, dataSource, mergeSummaries, reportIssue]);

  const searchSessions = useCallback(async (query: string) => {
    const trimmed = query.trim();
    sessionQueryRef.current = trimmed;
    setSessionQuery(trimmed);
    await refreshSessionList();
  }, [refreshSessionList]);

  const setSessionArchivedView = useCallback(async (archived: boolean) => {
    archivedViewRef.current = archived;
    setSessionArchivedViewState(archived);
    await refreshSessionList();
  }, [refreshSessionList]);

  /** 滚动到侧栏底部时加载下一页；搜索视图与默认视图各自使用游标。 */
  const loadMoreSessions = useCallback(async () => {
    const browseActive = Boolean(sessionQueryRef.current) || archivedViewRef.current;
    const current = browseActive ? browsePageRef.current : sessionPageRef.current;
    if (!current.hasMore || current.loading || !current.nextCursor) return;
    const query = sessionQueryRef.current;
    const archived = archivedViewRef.current;
    if (browseActive) {
      const requestId = ++sessionListSeq.current;
      applyBrowsePage({ ...current, loading: true });
      try {
        const page = await dataSource.listSessions({ after: current.nextCursor, q: query || undefined, archived, limit: 20 });
        if (!mounted.current || requestId !== sessionListSeq.current) return;
        setSessionList(mergeSessionPage(sessionListRef.current, page.sessions));
        mergeSummaries(page.sessions);
        applyBrowsePage({ nextCursor: page.nextCursor, hasMore: page.hasMore, loading: false });
      } catch {
        if (requestId === sessionListSeq.current) {
          applyBrowsePage({ ...current, loading: false });
          reportIssue({ id: `sessions-more-${Date.now()}`, message: '无法加载更多会话，请稍后重试。' });
        }
      }
      return;
    }
    applySessionPage({ ...current, loading: true });
    try {
      const page = await dataSource.listSessions({ after: current.nextCursor, limit: 20 });
      if (!mounted.current) return;
      const merged = mergeSessionPage(sessionsRef.current, page.sessions);
      setSessions(merged);
      mergeSummaries(page.sessions);
      if (!sessionQueryRef.current && !archivedViewRef.current) setSessionList(merged);
      applySessionPage({ nextCursor: page.nextCursor, hasMore: page.hasMore, loading: false });
    } catch {
      applySessionPage({ ...current, loading: false });
      reportIssue({ id: `sessions-more-${Date.now()}`, message: '无法加载更多会话，请稍后重试。' });
    }
  }, [applyBrowsePage, applySessionPage, dataSource, mergeSummaries, reportIssue]);

  const hydrateSession = useCallback(async (sessionId: string) => {
    if (!sessionId || hydratingSession.current === sessionId) return;
    hydratingSession.current = sessionId;
    setSessionHydration({ sessionId, state: 'LOADING' });
    try {
      const snapshot = await dataSource.getConversation(sessionId);
      if (selectedSessionId.current !== sessionId) return;
      mergeSummaries([snapshot.session]);
      // 归档会话可通过直链只读打开，但不回到“最近”列表；标题由 sessionSummaries 提供。
      if (snapshot.session.archived !== true) {
        // 基于最新列表做函数式合并：刷新时列表请求与详情恢复会并发，读 ref 旧值会把侧栏覆盖成单条会话。
        const mergeSession = (items: SessionSummary[]) => sortSessionSummaries([snapshot.session,
          ...items.filter((item) => item.sessionId !== sessionId)]);
        setSessions(mergeSession);
        if (!sessionQueryRef.current && !archivedViewRef.current) setSessionList(mergeSession);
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
    activateSession(sessionId);
    bridge?.current.onSessionSelected?.(sessionId);
    await hydrateSession(sessionId);
  }, [activateSession, bridge, hydrateSession]);

  const createSessionResult = useCallback(async (): Promise<CreateSessionResult> => {
    try {
      // 显式创建得到的是尚未落账的壳会话：只用于需要文件凭据的场景，不提供生命周期操作。
      const created = await dataSource.createSession();
      const session: SessionSummary = { ...created, localOnly: true };
      if (mounted.current) {
        mergeSummaries([session]);
        const next = sortSessionSummaries([session, ...sessionsRef.current.filter((item) => item.sessionId !== session.sessionId)]);
        setSessions(next);
        if (!sessionQueryRef.current && !archivedViewRef.current) setSessionList(next);
      }
      activateSession(session.sessionId);
      return { ok: true, sessionId: session.sessionId };
    } catch (cause) {
      const message = cause instanceof Error && cause.message ? cause.message : '无法创建新对话，请稍后重试。';
      reportIssue({ id: `create-session-${Date.now()}`, message });
      return { ok: false, message };
    }
  }, [activateSession, dataSource, mergeSummaries, reportIssue]);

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
        const next = sortSessionSummaries([session, ...sessionsRef.current.filter((item) => item.sessionId !== session.sessionId)]);
        setSessions(next);
        if (!sessionQueryRef.current && !archivedViewRef.current) setSessionList(next);
      }
      activateSession(session.sessionId);
      return { session };
    } catch (error) {
      return { error };
    }
  }, [activateSession, dataSource, mergeSummaries]);

  /** 改名/置顶/归档：先乐观更新并快照，失败整体回滚，成功后以服务端返回为准。 */
  const updateSession = useCallback(async (sessionId: string, patch: SessionUpdatePatch): Promise<SessionMutationOutcome> => {
    const baseSnapshot = sessionsRef.current;
    const listSnapshot = sessionListRef.current;
    const summariesSnapshot = sessionSummariesRef.current;
    const patchList = (list: SessionSummary[]) => sortSessionSummaries(list.map((session) =>
      session.sessionId === sessionId ? patchSessionSummary(session, patch) : session));
    setSessions(patchList(baseSnapshot).filter((session) => session.archived !== true));
    setSessionList(patchList(listSnapshot).filter((session) => (session.archived === true) === archivedViewRef.current));
    setSessionSummaries((current) => {
      const existing = current[sessionId];
      return existing ? { ...current, [sessionId]: patchSessionSummary(existing, patch) } : current;
    });
    try {
      const session = await dataSource.updateSession(sessionId, patch);
      if (mounted.current) {
        setSessionSummaries((current) => ({ ...current, [sessionId]: session }));
        void refreshSessions();
        if (sessionQueryRef.current || archivedViewRef.current) void refreshSessionList();
      }
      return { ok: true, session };
    } catch (error) {
      if (mounted.current) {
        setSessions(baseSnapshot);
        setSessionList(listSnapshot);
        setSessionSummaries(summariesSnapshot);
      }
      return { ok: false, error };
    }
  }, [dataSource, refreshSessionList, refreshSessions]);

  /** 软删除成功后从所有列表与摘要中移除；删除当前会话时清空活动会话，由页面跳回 /。 */
  const deleteSession = useCallback(async (sessionId: string): Promise<SessionDeleteOutcome> => {
    try {
      const result = await dataSource.deleteSession(sessionId);
      if (mounted.current) {
        setSessions((current) => current.filter((session) => session.sessionId !== sessionId));
        setSessionList((current) => current.filter((session) => session.sessionId !== sessionId));
        setSessionSummaries((current) => {
          if (!current[sessionId]) return current;
          const next = { ...current };
          delete next[sessionId];
          return next;
        });
        if (selectedSessionId.current === sessionId) activateSession('');
        void refreshSessions();
        if (sessionQueryRef.current || archivedViewRef.current) void refreshSessionList();
      }
      return { ok: true, result };
    } catch (error) {
      return { ok: false, error };
    }
  }, [activateSession, dataSource, refreshSessionList, refreshSessions]);

  /** 删除确认前的只读统计：分页读取 Replay 统计产物，文件数走文件服务。 */
  const loadSessionDeletionImpact = useCallback(async (sessionId: string): Promise<SessionDeletionImpact> => {
    const known = sessionSummariesRef.current[sessionId]
      ?? sessionsRef.current.find((session) => session.sessionId === sessionId)
      ?? sessionListRef.current.find((session) => session.sessionId === sessionId);
    const artifactIds = new Set<string>();
    let runCount = known?.runCount ?? 0;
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
    let fileCount: number | undefined;
    try { fileCount = (await conversationFileApi.list(sessionId)).length; } catch { fileCount = undefined; }
    return { runCount, fileCount, artifactCount: artifactIds.size };
  }, [dataSource]);

  const sessionViewState: SessionViewState = activeSessionId
    ? (sessionHydration.sessionId === activeSessionId ? sessionHydration.state : 'LOADING')
    : 'IDLE';
  const sessionListActive = Boolean(sessionQuery) || sessionArchivedView;
  const sessionsHasMore = sessionListActive ? browsePage.hasMore : sessionPage.hasMore;
  const sessionsLoadingMore = sessionListActive ? browsePage.loading : sessionPage.loading;

  const value = useMemo<SessionContextValue>(() => ({
    sessionId: activeSessionId,
    sessionViewState,
    sessions,
    sessionSummaries,
    sessionList,
    sessionListActive,
    sessionsSearching,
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
    sessionsSearching, sessionArchivedView, sessionLifecycleEnabled, sessionsHasMore, sessionsLoadingMore,
    searchSessions, setSessionArchivedView, updateSession, deleteSession, loadSessionDeletionImpact,
    loadMoreSessions, selectSession, createSession, createSessionResult, ensureSessionForRun, refreshSessions]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSessionContext(): SessionContextValue {
  const context = useContext(SessionContext);
  if (!context) throw new Error('useSessionContext 必须在 SessionProvider 中使用。');
  return context;
}
