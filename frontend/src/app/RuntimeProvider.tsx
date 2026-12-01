import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type PropsWithChildren } from 'react';
import { createInitialState, runtimeReducer, type RuntimeAction } from '@/domain/runtime/event-reducer';
import type { DeleteSessionResult, DesktopControlPayload, RunReplay, RuntimeConsoleState, SessionSummary, StartRunCommand, UserInputRequest } from '@/domain/runtime/types';
import { isTerminalStatus } from '@/domain/runtime/types';
import type { RuntimeDataSource, SessionUpdatePatch, UserInputAnswerCommand } from '@/gateways/RuntimeDataSource';
import { RuntimeEventApiDataSource } from '@/gateways/RuntimeEventApiDataSource';
import { conversationFileApi } from '@/gateways/ConversationFileApi';
import { AppError, isAppError } from '@/gateways/app-error';

export type SessionViewState = 'IDLE' | 'LOADING' | 'READY' | 'NOT_FOUND' | 'ERROR';

export interface StartRunResult {
  ok: boolean;
  sessionId?: string;
  runId?: string;
}

export interface CreateSessionResult {
  ok: boolean;
  sessionId?: string;
  message?: string;
}

export type RunResolution = 'FOUND' | 'MISSING' | 'ERROR';

/** T-03 会话 mutation 结果；失败时保留 AppError 供调用方展示。 */
export interface SessionMutationOutcome {
  ok: boolean;
  error?: unknown;
  session?: SessionSummary;
}

export interface SessionDeleteOutcome {
  ok: boolean;
  error?: unknown;
  result?: DeleteSessionResult;
}

/** 删除确认前的只读影响统计；fileCount 缺失表示文件列表不可读。 */
export interface SessionDeletionImpact {
  runCount: number;
  fileCount?: number;
  artifactCount: number;
}

/** 停止请求结果；accepted=false 表示服务端已终态，本地不得自行改状态。 */
export interface CancelRunOutcome {
  ok: boolean;
  accepted: boolean;
  status?: 'CANCELLING' | string;
  error?: unknown;
}

/** T-09 HITL：回答目标与结果；失败时保留 AppError 供 Dock 映射文案。 */
export interface UserInputAnswerTarget {
  sessionId: string;
  runId: string;
  requestId: string;
}

export interface AnswerUserInputOutcome {
  ok: boolean;
  resumeRequestId?: string;
  /** answer 已 200，即使 resume 失败也保持 true；调用方不得再提示“回答没有提交成功”。 */
  answerSaved?: boolean;
  error?: unknown;
}

export interface UserInputQueryState {
  state: 'LOADING' | 'READY' | 'ERROR';
  error?: unknown;
}

interface RuntimeContextValue {
  state: RuntimeConsoleState;
  sessionViewState: SessionViewState;
  startRun(command: StartRunCommand): Promise<StartRunResult>;
  selectRun(runId: string): void;
  refreshAgents(): Promise<void>;
  refreshRuns(sessionId?: string): Promise<void>;
  loadReplay(runId: string): Promise<RunReplay | undefined>;
  /** 定向解析首屏分页之外的 Run；仅当 Run 属于给定会话时才注入状态。 */
  resolveRun(runId: string, sessionId: string): Promise<RunResolution>;
  sessions: SessionSummary[];
  /** 已知会话摘要（含归档会话与搜索结果），供顶栏标题与直接链接读取。 */
  sessionSummaries: Record<string, SessionSummary>;
  /** 侧栏当前浏览列表：默认列表，或搜索/归档结果。 */
  sessionList: SessionSummary[];
  sessionListActive: boolean;
  sessionsSearching: boolean;
  sessionArchivedView: boolean;
  sessionLifecycleEnabled: boolean;
  searchSessions(query: string): Promise<void>;
  setSessionArchivedView(archived: boolean): Promise<void>;
  updateSession(sessionId: string, patch: SessionUpdatePatch): Promise<SessionMutationOutcome>;
  deleteSession(sessionId: string): Promise<SessionDeleteOutcome>;
  loadSessionDeletionImpact(sessionId: string): Promise<SessionDeletionImpact>;
  /** 请求停止；accepted=true 后保持“正在停止”，直到 RUN_CANCELLED/其它终态到达。 */
  cancelRun(runId: string): Promise<CancelRunOutcome>;
  cancellingRunIds: ReadonlySet<string>;
  /** 服务端已判定不可停止（409/404）的 Run：本进程不再视为活跃，不再提供停止入口。 */
  unstoppableRunIds: ReadonlySet<string>;
  /** 最近一次停止失败（AppError），按 runId 保存；成功请求会清除。 */
  cancelErrors: Record<string, unknown>;
  sessionsHasMore: boolean;
  sessionsLoadingMore: boolean;
  loadMoreSessions(): Promise<void>;
  runsHasMore: boolean;
  runsLoadingEarlier: boolean;
  loadEarlierRuns(): Promise<void>;
  selectSession(sessionId: string): Promise<void>;
  createSession(): Promise<string | undefined>;
  /** 与 createSession 相同，但保留失败原因，供页面显示原因 + 重试。 */
  createSessionResult(): Promise<CreateSessionResult>;
  desktopControls: DesktopControlPayload[];
  completeDesktopControl(controlId: string): Promise<boolean>;
  /** T-09 HITL：服务端问题、查询状态、提交状态与失败原因。 */
  userInputsByRequestId: Record<string, UserInputRequest>;
  userInputQueryByRunId: Record<string, UserInputQueryState>;
  answeringRequestIds: ReadonlySet<string>;
  answerErrorsByRequestId: Record<string, unknown>;
  lastAnsweredRequestId?: string;
  refreshUserInputs(runId: string): Promise<void>;
  answerUserInput(target: UserInputAnswerTarget, answer: UserInputAnswerCommand): Promise<AnswerUserInputOutcome>;
  /** answer 已保存但续跑未完成时，仅重试 resume；不会重复 answer。 */
  resumeAnsweredUserInput(target: UserInputAnswerTarget): Promise<AnswerUserInputOutcome>;
}

interface SessionPageState {
  nextCursor?: string;
  hasMore: boolean;
  loading: boolean;
}

interface RunPageState extends SessionPageState {
  sessionId: string;
}

const emptySessionPage: SessionPageState = { hasMore: false, loading: false };
const emptyRunPage: RunPageState = { sessionId: '', hasMore: false, loading: false };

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

interface SessionHydrationState {
  sessionId: string;
  state: SessionViewState;
}

const idleHydration: SessionHydrationState = { sessionId: '', state: 'IDLE' };

/**
 * T-02 之前数据源只抛出 Message：先按已有 HTTP 状态/错误码判定，
 * 再用后端固定文案兜底；T-02 落地后可直接读取 AppError。
 */
/** 409/404 表示服务端已无活跃令牌或 Run 不存在；继续当作活跃 Run 会把会话锁死。 */
function isNonCancellableError(cause: unknown): boolean {
  return isAppError(cause) && (cause.status === 409 || cause.status === 404
    || cause.code === 'RUN_NOT_CANCELLABLE' || cause.code === 'NOT_FOUND');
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

const RuntimeContext = createContext<RuntimeContextValue | undefined>(undefined);
const defaultDataSource = new RuntimeEventApiDataSource();
const activeSessionKey = 'runtime-active-session-id';

/** 刷新或新开标签页后恢复上次查看的会话；文件内容仍须经过独立令牌校验。 */
function initialRuntimeState() {
  let sessionId: string | null = null;
  try { sessionId = window.localStorage.getItem(activeSessionKey) || window.sessionStorage.getItem(activeSessionKey); }
  catch { /* 禁用存储时使用默认会话。 */ }
  return createInitialState(sessionId || undefined);
}

export function RuntimeProvider({ children, dataSource = defaultDataSource }: PropsWithChildren<{ dataSource?: RuntimeDataSource }>) {
  const [state, dispatch] = useReducer(runtimeReducer, undefined, initialRuntimeState);
  const controllers = useRef(new Map<string, AbortController>());
  const terminalRunIds = useRef(new Set<string>());
  const selectedSessionId = useRef(state.activeSessionId);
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

  useEffect(() => { sessionsRef.current = sessions; }, [sessions]);
  useEffect(() => { sessionSummariesRef.current = sessionSummaries; }, [sessionSummaries]);
  useEffect(() => { sessionListRef.current = sessionList; }, [sessionList]);
  const [runPage, setRunPage] = useState<RunPageState>(emptyRunPage);
  const runPageRef = useRef<RunPageState>(emptyRunPage);
  const [sessionHydration, setSessionHydration] = useState<SessionHydrationState>(idleHydration);
  const hydratingSession = useRef<string | null>(null);
  const [desktopControls, setDesktopControls] = useState<DesktopControlPayload[]>([]);
  const [cancellingRunIds, setCancellingRunIds] = useState<ReadonlySet<string>>(() => new Set());
  const [unstoppableRunIds, setUnstoppableRunIds] = useState<ReadonlySet<string>>(() => new Set());
  const [cancelErrors, setCancelErrors] = useState<Record<string, unknown>>({});
  const [userInputsByRequestId, setUserInputsByRequestId] = useState<Record<string, UserInputRequest>>({});
  const [userInputQueryByRunId, setUserInputQueryByRunId] = useState<Record<string, UserInputQueryState>>({});
  const [answeringRequestIds, setAnsweringRequestIds] = useState<ReadonlySet<string>>(() => new Set());
  const [answerErrorsByRequestId, setAnswerErrorsByRequestId] = useState<Record<string, unknown>>({});
  const [lastAnsweredRequestId, setLastAnsweredRequestId] = useState<string>();
  const answeringRef = useRef<Set<string>>(new Set());
  const userInputQuerySeq = useRef(new Map<string, number>());
  const autoQueriedUserInputs = useRef<Set<string>>(new Set());

  useEffect(() => {
    try { window.localStorage.setItem(activeSessionKey, state.activeSessionId); }
    catch {
      try { window.sessionStorage.setItem(activeSessionKey, state.activeSessionId); }
      catch { /* 浏览器禁用存储时仍允许当前标签页继续使用。 */ }
    }
  }, [state.activeSessionId]);

  const dispatchIfMounted = useCallback((action: RuntimeAction) => {
    if (mounted.current) dispatch(action);
  }, []);

  const refreshAgents = useCallback(async () => {
    dispatchIfMounted({ type: 'AGENTS_LOADING' });
    try {
      dispatchIfMounted({ type: 'AGENTS_LOADED', agents: await dataSource.listAgents() });
    } catch {
      dispatchIfMounted({ type: 'AGENTS_FAILED', message: '无法加载可用 Agent，请稍后重试。' });
    }
  }, [dataSource, dispatchIfMounted]);

  useEffect(() => { void refreshAgents(); }, [refreshAgents]);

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
      dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `sessions-${Date.now()}`, message: '无法加载会话列表，请稍后重试。' } });
    }
  }, [applySessionPage, dataSource, dispatchIfMounted, mergeSummaries]);

  useEffect(() => { void refreshSessions(); }, [refreshSessions]);

  /** 终态到达后才结束“正在停止”；本地不提前改 Run 状态。 */
  useEffect(() => {
    const clearTerminal = (current: ReadonlySet<string>) => {
      if (current.size === 0) return current;
      let changed = false;
      const next = new Set(current);
      current.forEach((runId) => {
        const run = state.runsById[runId];
        if (run && isTerminalStatus(run.status)) { next.delete(runId); changed = true; }
      });
      return changed ? next : current;
    };
    setCancellingRunIds(clearTerminal);
    setUnstoppableRunIds(clearTerminal);
  }, [state.runsById]);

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
        dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `sessions-search-${Date.now()}`, message: '无法加载会话列表，请稍后重试。' } });
      }
    } finally {
      if (requestId === sessionListSeq.current && mounted.current) setSessionsSearching(false);
    }
  }, [applyBrowsePage, dataSource, dispatchIfMounted, mergeSummaries]);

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
          dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `sessions-more-${Date.now()}`, message: '无法加载更多会话，请稍后重试。' } });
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
      dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `sessions-more-${Date.now()}`, message: '无法加载更多会话，请稍后重试。' } });
    }
  }, [applyBrowsePage, applySessionPage, dataSource, dispatchIfMounted, mergeSummaries]);

  const refreshRuns = useCallback(async (sessionId = state.activeSessionId) => {
    try {
      dispatchIfMounted({ type: 'RUNS_LOADED', runs: await dataSource.listRuns(sessionId) });
    } catch {
      dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `history-${Date.now()}`, message: '无法加载 session 历史 Run。' } });
    }
  }, [dataSource, dispatchIfMounted, state.activeSessionId]);

  const applyRunPage = useCallback((page: RunPageState) => {
    runPageRef.current = page;
    setRunPage(page);
  }, []);

  /** T-09：查询失败只标记该 Run 的问题详情不可读，不把等待 Run 当作完成。 */
  const refreshUserInputs = useCallback(async (runId: string) => {
    if (!runId) return;
    if (!dataSource.listUserInputs) {
      setUserInputQueryByRunId((current) => ({ ...current, [runId]: { state: 'READY' } }));
      return;
    }
    const sequence = (userInputQuerySeq.current.get(runId) ?? 0) + 1;
    userInputQuerySeq.current.set(runId, sequence);
    setUserInputQueryByRunId((current) => ({ ...current, [runId]: { state: 'LOADING' } }));
    try {
      const requests = await dataSource.listUserInputs(runId);
      if (!mounted.current || userInputQuerySeq.current.get(runId) !== sequence) return;
      setUserInputsByRequestId((current) => {
        const next = { ...current };
        requests.forEach((request) => { next[request.requestId] = request; });
        return next;
      });
      setUserInputQueryByRunId((current) => ({ ...current, [runId]: { state: 'READY' } }));
    } catch (error) {
      if (!mounted.current || userInputQuerySeq.current.get(runId) !== sequence) return;
      setUserInputQueryByRunId((current) => ({ ...current, [runId]: { state: 'ERROR', error } }));
    }
  }, [dataSource]);

  // 等待事件到达或刷新恢复后补全问题详情；无 requestId 的桌面接管不调用 user-input API。
  useEffect(() => {
    (state.runIdsBySession[state.activeSessionId] ?? []).forEach((runId) => {
      const run = state.runsById[runId];
      if (!run || run.status !== 'WAITING_USER_INPUT') return;
      const waiting = [...(state.eventsByRunId[runId] ?? [])].reverse()
        .find((event) => event.eventType === 'RUN_WAITING_USER_INPUT');
      const requestId = (waiting?.payload as { requestId?: unknown } | undefined)?.requestId;
      if (typeof requestId !== 'string' || !requestId.trim()) return;
      const key = `${runId}:${requestId}`;
      if (autoQueriedUserInputs.current.has(key)) return;
      autoQueriedUserInputs.current.add(key);
      void refreshUserInputs(runId);
    });
  }, [refreshUserInputs, state.activeSessionId, state.eventsByRunId, state.runIdsBySession, state.runsById]);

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
      // 会话 Run 列表保持时间正序，后续「加载更早记录」可以稳定前插。
      const replays = [...snapshot.replays].sort((left, right) =>
        (left.run.startedAt ?? '').localeCompare(right.run.startedAt ?? ''));
      dispatchIfMounted({ type: 'RUNS_LOADED', runs: replays.map((replay) => replay.run) });
      replays.forEach((replay) => dispatchIfMounted({ type: 'REPLAY_LOADED', run: replay.run, events: replay.events }));
      applyRunPage({ sessionId, nextCursor: snapshot.nextCursor, hasMore: snapshot.hasMore, loading: false });
      if (dataSource.listDesktopControls) {
        try {
          const controls = await dataSource.listDesktopControls(sessionId);
          if (selectedSessionId.current === sessionId) setDesktopControls(controls);
        } catch {
          if (selectedSessionId.current === sessionId) setDesktopControls([]);
        }
      }
      if (selectedSessionId.current === sessionId) setSessionHydration({ sessionId, state: 'READY' });
    } catch (cause) {
      if (selectedSessionId.current === sessionId) {
        applyRunPage({ sessionId, hasMore: false, loading: false });
        // 保留当前 URL 与 activeSessionId，由页面显示明确空态，而不是静默回首页。
        setSessionHydration({ sessionId, state: isSessionNotFound(cause) ? 'NOT_FOUND' : 'ERROR' });
        dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `session-${Date.now()}`, sessionId,
          message: '无法加载此会话的历史记录，请稍后重试。' } });
        void refreshSessions();
      }
    } finally {
      if (hydratingSession.current === sessionId) hydratingSession.current = null;
    }
  }, [applyRunPage, dataSource, dispatchIfMounted, mergeSummaries, refreshSessions]);

  useEffect(() => { if (state.activeSessionId) void hydrateSession(state.activeSessionId); }, [hydrateSession, state.activeSessionId]);

  /** 会话详情按游标加载更早的 Run；重复点击不会并发请求。 */
  const loadEarlierRuns = useCallback(async () => {
    const current = runPageRef.current;
    const sessionId = state.activeSessionId;
    if (current.sessionId !== sessionId || !current.hasMore || current.loading || !current.nextCursor) return;
    applyRunPage({ ...current, loading: true });
    try {
      const snapshot = await dataSource.getConversation(sessionId, current.nextCursor);
      if (selectedSessionId.current !== sessionId) return;
      const replays = [...snapshot.replays].sort((left, right) =>
        (left.run.startedAt ?? '').localeCompare(right.run.startedAt ?? ''));
      dispatchIfMounted({ type: 'RUNS_LOADED', runs: replays.map((replay) => replay.run), prepend: true });
      replays.forEach((replay) => dispatchIfMounted({ type: 'REPLAY_LOADED', run: replay.run, events: replay.events }));
      applyRunPage({ sessionId, nextCursor: snapshot.nextCursor, hasMore: snapshot.hasMore, loading: false });
    } catch {
      applyRunPage({ ...current, loading: false });
      dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `history-earlier-${Date.now()}`, sessionId,
        message: '无法加载更早的历史记录，请稍后重试。' } });
    }
  }, [applyRunPage, dataSource, dispatchIfMounted, state.activeSessionId]);

  const runningReplayIds = (state.runIdsBySession[state.activeSessionId] ?? [])
    .filter((id) => {
      const run = state.runsById[id];
      return run && (run.status === 'RUNNING' || run.status === 'CONNECTING') && !controllers.current.has(id);
    }).join(',');

  // 页面重载后 POST SSE 已不存在；持续读取账本回放，直到 Run 落入终态。
  useEffect(() => {
    if (!runningReplayIds) return;
    const sessionId = state.activeSessionId;
    let stopped = false;
    let pending = false;
    const poll = async () => {
      if (pending || stopped) return;
      pending = true;
      try {
        for (const runId of runningReplayIds.split(',')) {
          if (controllers.current.has(runId)) continue;
          const replay = await dataSource.getRunReplay(runId);
          if (stopped || selectedSessionId.current !== sessionId) return;
          dispatchIfMounted({ type: 'REPLAY_LOADED', run: replay.run, events: replay.events });
        }
      } catch { /* 下一轮继续尝试；已显示的回放不受临时网络故障影响。 */ }
      finally { pending = false; }
    };
    const timer = window.setInterval(() => { void poll(); }, 2000);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [dataSource, dispatchIfMounted, runningReplayIds, state.activeSessionId]);

  const recoverDisconnectedRun = useCallback(async (runId: string) => {
    try {
      const replay = await dataSource.getRunReplay(runId);
      dispatchIfMounted({ type: 'REPLAY_LOADED', run: replay.run, events: replay.events });
      const terminal = replay.events.some((event) => event.eventType === 'RUN_COMPLETED' || event.eventType === 'RUN_FAILED'
        || event.eventType === 'RUN_WAITING_USER_INPUT' || event.eventType === 'RUN_CANCELLED');
      dispatchIfMounted({
        type: 'STREAM_STATE_CHANGED',
        state: terminal ? 'IDLE' : 'CONNECTING',
        message: terminal ? undefined : '实时连接已断开，正在通过历史回放跟踪运行。',
      });
    } catch {
      dispatchIfMounted({ type: 'STREAM_STATE_CHANGED', state: 'ERROR', message: '运行输出连接已断开，且无法回补已提交的过程。' });
    }
  }, [dataSource, dispatchIfMounted]);

  const subscribe = useCallback((runId: string) => {
    controllers.current.get(runId)?.abort();
    const controller = new AbortController();
    controllers.current.set(runId, controller);
    terminalRunIds.current.delete(runId);
    dispatchIfMounted({ type: 'STREAM_STATE_CHANGED', state: 'CONNECTING' });
    void dataSource.subscribeRunEvents(runId, (event) => {
      if (event.eventType === 'RUN_COMPLETED' || event.eventType === 'RUN_FAILED'
        || event.eventType === 'RUN_WAITING_USER_INPUT' || event.eventType === 'RUN_CANCELLED') terminalRunIds.current.add(runId);
      if (event.eventType === 'DESKTOP_CONTROL') {
        const control = event.payload as DesktopControlPayload;
        setDesktopControls((current) => [...current.filter((item) => item.controlId !== control.controlId), control]);
      }
      dispatchIfMounted({ type: 'EVENT_RECEIVED', event });
    }, controller.signal).catch(() => {
      if (!controller.signal.aborted && !terminalRunIds.current.has(runId)) void recoverDisconnectedRun(runId);
    }).finally(() => controllers.current.delete(runId));
  }, [dataSource, dispatchIfMounted, recoverDisconnectedRun]);

  const startRun = useCallback(async (command: StartRunCommand): Promise<StartRunResult> => {
    let sessionId = command.sessionId;
    try {
      // 首页或未绑定会话时直接发送：先落一条会话，再开始运行。
      if (!sessionId) {
        const session = await dataSource.createSession();
        if (mounted.current) {
          mergeSummaries([session]);
          setSessions((current) => sortSessionSummaries([session, ...current.filter((item) => item.sessionId !== session.sessionId)]));
        }
        selectedSessionId.current = session.sessionId;
        applyRunPage(emptyRunPage);
        dispatchIfMounted({ type: 'SESSION_SELECTED', sessionId: session.sessionId });
        sessionId = session.sessionId;
      }
      const run = await dataSource.startRun({ ...command, sessionId });
      dispatchIfMounted({ type: 'RUN_CREATED', run });
      void refreshSessions();
      subscribe(run.runId);
      return { ok: true, sessionId, runId: run.runId };
    } catch (cause) {
      dispatchIfMounted({ type: 'STREAM_STATE_CHANGED', state: 'ERROR', message:
        cause instanceof Error ? cause.message : '无法创建新的 Run，请检查输入后重试。' });
      return { ok: false, sessionId: sessionId || undefined };
    }
  }, [applyRunPage, dataSource, dispatchIfMounted, mergeSummaries, subscribe, refreshSessions]);

  const completeDesktopControl = useCallback(async (controlId: string) => {
    if (!dataSource.completeDesktopControl || !dataSource.resumeDesktopControl) return false;
    try {
      const control = await dataSource.completeDesktopControl(state.activeSessionId, controlId);
      setDesktopControls((current) => [...current.filter((item) => item.controlId !== controlId), control]);
      if (!control.resumeRequestId) throw new Error('服务端未返回续跑标识');
      const source = state.runsById[control.sourceRunId];
      if (!source) throw new Error('无法定位源 Run');
      const run = await dataSource.resumeDesktopControl(state.activeSessionId, control.resumeRequestId, source.agentId);
      dispatchIfMounted({ type: 'RUN_CREATED', run });
      subscribe(run.runId);
      return true;
    } catch (cause) {
      dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `desktop-${Date.now()}`,
        message: cause instanceof Error ? cause.message : '桌面续跑失败' } });
      return false;
    }
  }, [dataSource, dispatchIfMounted, state.activeSessionId, state.runsById, subscribe]);

  /**
   * T-09/KI-HITL-002：answer 与 resume 分两段记账。
   * answer 200 后立即保存 ANSWERED + resumeRequestId；resume 失败时不得再声称“回答没有提交成功”，
   * 改由已答标记展示“回答已保存、运行未继续”并只重试 resume。
   */
  const answerUserInput = useCallback(async (target: UserInputAnswerTarget, answer: UserInputAnswerCommand): Promise<AnswerUserInputOutcome> => {
    const { sessionId, runId, requestId } = target;
    if (!requestId || answeringRef.current.has(requestId)) return { ok: false };
    // 已回答/已结束的问题不再发请求；UI 收起 Dock 之前也不允许重复提交。
    const existingRequest = userInputsByRequestId[requestId];
    if (existingRequest?.status === 'ANSWERED') {
      return { ok: true, answerSaved: true, resumeRequestId: existingRequest.resumeRequestId };
    }
    if (existingRequest?.status === 'EXPIRED' || existingRequest?.status === 'CANCELLED') return { ok: false };
    if (!dataSource.answerUserInput || !dataSource.resumeUserInput) {
      const error = new AppError({
        status: 0, code: 'FEATURE_UNAVAILABLE', message: '当前数据源不支持回答问题，请刷新后重试。', retryable: false,
      });
      setAnswerErrorsByRequestId((current) => ({ ...current, [requestId]: error }));
      return { ok: false, error };
    }
    answeringRef.current.add(requestId);
    setAnsweringRequestIds((current) => new Set(current).add(requestId));
    setAnswerErrorsByRequestId((current) => {
      if (!(requestId in current)) return current;
      const next = { ...current };
      delete next[requestId];
      return next;
    });
    try {
      const ack = await dataSource.answerUserInput(sessionId, requestId, answer);
      // answer 已落账：先保存回答事实，后续 resume 失败也不会回退成“未提交”。
      const answeredAt = new Date().toISOString();
      if (mounted.current) {
        setUserInputsByRequestId((current) => {
          const existing = current[requestId];
          const nextRequest: UserInputRequest = {
            requestId,
            runId,
            sessionId,
            kind: existing?.kind ?? 'QUESTION',
            question: existing?.question ?? '',
            allowFreeText: existing?.allowFreeText ?? true,
            status: 'ANSWERED',
            resumeRequestId: ack.resumeRequestId,
            ...(existing?.options ? { options: existing.options } : {}),
            ...(answer.optionId ? { answerOptionId: answer.optionId } : {}),
            ...(answer.text ? { answerText: answer.text } : {}),
            ...(existing?.expiresAt ? { expiresAt: existing.expiresAt } : {}),
            answeredAt,
          };
          return { ...current, [requestId]: nextRequest };
        });
        setLastAnsweredRequestId(requestId);
      }

      try {
        const run = await dataSource.resumeUserInput(sessionId, ack.resumeRequestId, state.runsById[runId]?.agentId);
        if (mounted.current) {
          setUserInputsByRequestId((current) => {
            const existing = current[requestId];
            if (!existing) return current;
            return { ...current, [requestId]: { ...existing, resumeRunId: run.runId } };
          });
          dispatchIfMounted({ type: 'RUN_CREATED', run });
          subscribe(run.runId);
          void refreshSessions();
        }
        return { ok: true, answerSaved: true, resumeRequestId: ack.resumeRequestId };
      } catch (error) {
        if (mounted.current) {
          setAnswerErrorsByRequestId((current) => ({ ...current, [requestId]: error }));
          // 409/404 说明问题或续跑状态已变化：以服务端查询为准，不保留可回答表单。
          if (isAppError(error) && (error.status === 409 || error.status === 404)) void refreshUserInputs(runId);
          // 续跑可能已在服务端创建新 Run；刷新列表让活跃 Run 能被回补跟踪。
          void refreshRuns(sessionId);
        }
        return { ok: false, answerSaved: true, resumeRequestId: ack.resumeRequestId, error };
      }
    } catch (error) {
      if (mounted.current) {
        setAnswerErrorsByRequestId((current) => ({ ...current, [requestId]: error }));
        // 409/404 说明问题状态已变化：以服务端查询为准，不继续展示可提交表单。
        if (isAppError(error) && (error.status === 409 || error.status === 404)) void refreshUserInputs(runId);
        // 续跑可能已在服务端创建新 Run；刷新列表让活跃 Run 能被回补跟踪。
        void refreshRuns(sessionId);
      }
      return { ok: false, error };
    } finally {
      answeringRef.current.delete(requestId);
      if (mounted.current) {
        setAnsweringRequestIds((current) => {
          if (!current.has(requestId)) return current;
          const next = new Set(current);
          next.delete(requestId);
          return next;
        });
      }
    }
  }, [dataSource, dispatchIfMounted, refreshRuns, refreshSessions, refreshUserInputs, state.runsById,
    subscribe, userInputsByRequestId]);

  /** answer 已成功但 resume 未完成：只重试续跑，绝不再发 answer。 */
  const resumeAnsweredUserInput = useCallback(async (target: UserInputAnswerTarget): Promise<AnswerUserInputOutcome> => {
    const { sessionId, runId, requestId } = target;
    const existing = userInputsByRequestId[requestId];
    if (!requestId || !existing || existing.status !== 'ANSWERED') return { ok: false };
    if (existing.resumeRunId) return { ok: true, answerSaved: true, resumeRequestId: existing.resumeRequestId };
    if (answeringRef.current.has(requestId)) return { ok: false, answerSaved: true, resumeRequestId: existing.resumeRequestId };
    if (!dataSource.resumeUserInput) {
      const error = new AppError({
        status: 0, code: 'FEATURE_UNAVAILABLE', message: '当前数据源不支持继续运行，请刷新后重试。', retryable: false,
      });
      setAnswerErrorsByRequestId((current) => ({ ...current, [requestId]: error }));
      return { ok: false, answerSaved: true, error };
    }
    if (!existing.resumeRequestId) {
      const error = new AppError({
        status: 0, code: 'INVALID_STATE', message: '回答已保存，但服务端未返回续跑标识。请刷新后重试。', retryable: true,
      });
      setAnswerErrorsByRequestId((current) => ({ ...current, [requestId]: error }));
      return { ok: false, answerSaved: true, error };
    }
    answeringRef.current.add(requestId);
    setAnsweringRequestIds((current) => new Set(current).add(requestId));
    setAnswerErrorsByRequestId((current) => {
      if (!(requestId in current)) return current;
      const next = { ...current };
      delete next[requestId];
      return next;
    });
    try {
      const run = await dataSource.resumeUserInput(sessionId, existing.resumeRequestId, state.runsById[runId]?.agentId);
      if (mounted.current) {
        setUserInputsByRequestId((current) => {
          const currentRequest = current[requestId];
          if (!currentRequest) return current;
          return { ...current, [requestId]: { ...currentRequest, resumeRunId: run.runId } };
        });
        setLastAnsweredRequestId(requestId);
        dispatchIfMounted({ type: 'RUN_CREATED', run });
        subscribe(run.runId);
        void refreshSessions();
      }
      return { ok: true, answerSaved: true, resumeRequestId: existing.resumeRequestId };
    } catch (error) {
      if (mounted.current) {
        setAnswerErrorsByRequestId((current) => ({ ...current, [requestId]: error }));
        // 409/404 时以服务端 Run/问题状态为准，避免继续展示无效的续跑入口。
        if (isAppError(error) && (error.status === 409 || error.status === 404)) void refreshUserInputs(runId);
        void refreshRuns(sessionId);
      }
      return { ok: false, answerSaved: true, resumeRequestId: existing.resumeRequestId, error };
    } finally {
      answeringRef.current.delete(requestId);
      if (mounted.current) {
        setAnsweringRequestIds((current) => {
          if (!current.has(requestId)) return current;
          const next = new Set(current);
          next.delete(requestId);
          return next;
        });
      }
    }
  }, [dataSource, dispatchIfMounted, refreshRuns, refreshSessions, refreshUserInputs, state.runsById,
    subscribe, userInputsByRequestId]);

  const selectSession = useCallback(async (sessionId: string) => {
    selectedSessionId.current = sessionId;
    setDesktopControls([]);
    applyRunPage(emptyRunPage);
    dispatchIfMounted({ type: 'SESSION_SELECTED', sessionId });
    await hydrateSession(sessionId);
  }, [applyRunPage, dispatchIfMounted, hydrateSession]);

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
      selectedSessionId.current = session.sessionId;
      applyRunPage(emptyRunPage);
      dispatchIfMounted({ type: 'SESSION_SELECTED', sessionId: session.sessionId });
      return { ok: true, sessionId: session.sessionId };
    } catch (cause) {
      const message = cause instanceof Error && cause.message ? cause.message : '无法创建新对话，请稍后重试。';
      dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `create-session-${Date.now()}`, message } });
      return { ok: false, message };
    }
  }, [applyRunPage, dataSource, dispatchIfMounted, mergeSummaries]);

  /** 保持简报冻结的返回契约；需要失败文案的页面使用 createSessionResult。 */
  const createSession = useCallback(async (): Promise<string | undefined> => {
    const result = await createSessionResult();
    return result.ok ? result.sessionId : undefined;
  }, [createSessionResult]);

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
        if (selectedSessionId.current === sessionId) {
          selectedSessionId.current = '';
          dispatchIfMounted({ type: 'SESSION_SELECTED', sessionId: '' });
        }
        void refreshSessions();
        if (sessionQueryRef.current || archivedViewRef.current) void refreshSessionList();
      }
      return { ok: true, result };
    } catch (error) {
      return { ok: false, error };
    }
  }, [dataSource, dispatchIfMounted, refreshSessionList, refreshSessions]);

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

  const loadReplay = useCallback(async (runId: string) => {
    try {
      const replay = await dataSource.getRunReplay(runId);
      dispatchIfMounted({ type: 'REPLAY_LOADED', run: replay.run, events: replay.events });
      return replay;
    } catch {
      dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `replay-${Date.now()}`, runId, message: '无法加载该 Run 的历史回放。' } });
      return undefined;
    }
  }, [dataSource, dispatchIfMounted]);

  /** 显式停止：只发起请求并进入“正在停止”；终态以 RUN_CANCELLED/回放为准。 */
  const cancelRun = useCallback(async (runId: string): Promise<CancelRunOutcome> => {
    if (!runId) return { ok: false, accepted: false };
    setCancellingRunIds((current) => current.has(runId) ? current : new Set(current).add(runId));
    setCancelErrors((current) => {
      if (!(runId in current)) return current;
      const next = { ...current };
      delete next[runId];
      return next;
    });
    try {
      const result = await dataSource.cancelRun(runId);
      if (!mounted.current) return { ok: true, accepted: result.accepted, status: result.status };
      // 受理成功说明服务端仍能控制该 Run；清除此前“不可停止”标记。
      setUnstoppableRunIds((current) => {
        if (!current.has(runId)) return current;
        const next = new Set(current);
        next.delete(runId);
        return next;
      });
      if (!result.accepted) {
        setCancellingRunIds((current) => {
          if (!current.has(runId)) return current;
          const next = new Set(current);
          next.delete(runId);
          return next;
        });
        // accepted=false 表示服务端已有终态；以权威回放对账，不在本地改 Run 状态。
        void loadReplay(runId);
      } else if (state.runsById[runId]?.status === 'WAITING_USER_INPUT') {
        // 等待中的 Run 没有打开的 SSE 连接；受理停止后主动回放，才能拿到 RUN_CANCELLED。
        void loadReplay(runId);
      }
      return { ok: true, accepted: result.accepted, status: result.status };
    } catch (error) {
      if (mounted.current) {
        setCancellingRunIds((current) => {
          if (!current.has(runId)) return current;
          const next = new Set(current);
          next.delete(runId);
          return next;
        });
        setCancelErrors((current) => ({ ...current, [runId]: error }));
        // 409/404：服务端已无活跃令牌或 Run 不存在，本进程不再把它当作可停止的活跃 Run。
        // 只标记“不可停止”，不伪造 CANCELLED/COMPLETED/FAILED 终态。
        if (isNonCancellableError(error)) {
          setUnstoppableRunIds((current) => current.has(runId) ? current : new Set(current).add(runId));
        }
        dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `cancel-${Date.now()}`, runId,
          message: error instanceof Error ? error.message : '停止请求失败，请稍后重试。' } });
      }
      return { ok: false, accepted: false, error };
    }
  }, [dataSource, dispatchIfMounted, loadReplay, state.runsById]);

  const resolveRun = useCallback(async (runId: string, sessionId: string): Promise<RunResolution> => {
    try {
      const replay = await dataSource.getRunReplay(runId);
      // 其他会话的 Run 不注入当前会话状态，避免串会话展示。
      if (replay.run.sessionId !== sessionId) return 'MISSING';
      dispatchIfMounted({ type: 'REPLAY_LOADED', run: replay.run, events: replay.events });
      return 'FOUND';
    } catch (cause) {
      return isSessionNotFound(cause) ? 'MISSING' : 'ERROR';
    }
  }, [dataSource, dispatchIfMounted]);

  useEffect(() => {
    mounted.current = true;
    const activeControllers = controllers.current;
    return () => {
      mounted.current = false;
      activeControllers.forEach((controller) => controller.abort());
    };
  }, []);

  const sessionViewState: SessionViewState = state.activeSessionId
    ? (sessionHydration.sessionId === state.activeSessionId ? sessionHydration.state : 'LOADING')
    : 'IDLE';

  const sessionListActive = Boolean(sessionQuery) || sessionArchivedView;
  const value = useMemo<RuntimeContextValue>(() => ({
    state,
    sessionViewState,
    startRun,
    selectRun: (runId) => dispatchIfMounted({ type: 'RUN_SELECTED', runId }),
    refreshAgents,
    refreshRuns,
    loadReplay,
    resolveRun,
    sessions,
    sessionSummaries,
    sessionList,
    sessionListActive,
    sessionsSearching,
    sessionArchivedView,
    sessionLifecycleEnabled,
    searchSessions,
    setSessionArchivedView,
    updateSession,
    deleteSession,
    loadSessionDeletionImpact,
    cancelRun,
    cancellingRunIds,
    unstoppableRunIds,
    cancelErrors,
    sessionsHasMore: sessionListActive ? browsePage.hasMore : sessionPage.hasMore,
    sessionsLoadingMore: sessionListActive ? browsePage.loading : sessionPage.loading,
    loadMoreSessions,
    runsHasMore: runPage.sessionId === state.activeSessionId && runPage.hasMore,
    runsLoadingEarlier: runPage.sessionId === state.activeSessionId && runPage.loading,
    loadEarlierRuns,
    selectSession,
    createSession,
    createSessionResult,
    desktopControls,
    completeDesktopControl,
    userInputsByRequestId,
    userInputQueryByRunId,
    answeringRequestIds,
    answerErrorsByRequestId,
    lastAnsweredRequestId,
    refreshUserInputs,
    answerUserInput,
    resumeAnsweredUserInput,
  }), [state, sessionViewState, startRun, dispatchIfMounted, refreshAgents, refreshRuns, loadReplay, resolveRun, sessions, sessionSummaries,
    sessionList, sessionListActive, sessionsSearching, sessionArchivedView, sessionLifecycleEnabled, searchSessions, setSessionArchivedView,
    updateSession, deleteSession, loadSessionDeletionImpact, cancelRun, cancellingRunIds, unstoppableRunIds, cancelErrors, sessionPage, browsePage,
    loadMoreSessions, runPage, loadEarlierRuns, selectSession, createSession, createSessionResult, desktopControls, completeDesktopControl,
    userInputsByRequestId, userInputQueryByRunId, answeringRequestIds, answerErrorsByRequestId, lastAnsweredRequestId,
    refreshUserInputs, answerUserInput, resumeAnsweredUserInput]);

  return <RuntimeContext.Provider value={value}>{children}</RuntimeContext.Provider>;
}

export function useRuntimeContext(): RuntimeContextValue {
  const context = useContext(RuntimeContext);
  if (!context) throw new Error('useRuntimeContext 必须在 RuntimeProvider 中使用。');
  return context;
}
