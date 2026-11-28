import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type PropsWithChildren } from 'react';
import { createInitialState, runtimeReducer, type RuntimeAction } from '@/domain/runtime/event-reducer';
import type { DesktopControlPayload, RunReplay, RuntimeConsoleState, SessionSummary, StartRunCommand } from '@/domain/runtime/types';
import type { RuntimeDataSource } from '@/gateways/RuntimeDataSource';
import { RuntimeEventApiDataSource } from '@/gateways/RuntimeEventApiDataSource';

interface RuntimeContextValue {
  state: RuntimeConsoleState;
  startRun(command: StartRunCommand): Promise<boolean>;
  selectRun(runId: string): void;
  refreshAgents(): Promise<void>;
  refreshRuns(sessionId?: string): Promise<void>;
  loadReplay(runId: string): Promise<RunReplay | undefined>;
  sessions: SessionSummary[];
  sessionsHasMore: boolean;
  sessionsLoadingMore: boolean;
  loadMoreSessions(): Promise<void>;
  runsHasMore: boolean;
  runsLoadingEarlier: boolean;
  loadEarlierRuns(): Promise<void>;
  selectSession(sessionId: string): Promise<void>;
  createSession(): Promise<void>;
  desktopControls: DesktopControlPayload[];
  completeDesktopControl(controlId: string): Promise<boolean>;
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
  const [sessionPage, setSessionPage] = useState<SessionPageState>(emptySessionPage);
  const sessionPageRef = useRef<SessionPageState>(emptySessionPage);
  const [runPage, setRunPage] = useState<RunPageState>(emptyRunPage);
  const runPageRef = useRef<RunPageState>(emptyRunPage);
  const [desktopControls, setDesktopControls] = useState<DesktopControlPayload[]>([]);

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

  const refreshSessions = useCallback(async () => {
    try {
      const page = await dataSource.listSessions();
      if (!mounted.current) return;
      setSessions(page.sessions);
      applySessionPage({ nextCursor: page.nextCursor, hasMore: page.hasMore, loading: false });
    } catch {
      dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `sessions-${Date.now()}`, message: '无法加载会话列表，请稍后重试。' } });
    }
  }, [applySessionPage, dataSource, dispatchIfMounted]);

  useEffect(() => { void refreshSessions(); }, [refreshSessions]);

  /** 滚动到侧栏底部时加载下一页；同一游标不会被并发重复请求。 */
  const loadMoreSessions = useCallback(async () => {
    const current = sessionPageRef.current;
    if (!current.hasMore || current.loading || !current.nextCursor) return;
    applySessionPage({ ...current, loading: true });
    try {
      const page = await dataSource.listSessions(current.nextCursor);
      if (!mounted.current) return;
      setSessions((existing) => {
        const known = new Set(existing.map((session) => session.sessionId));
        return [...existing, ...page.sessions.filter((session) => !known.has(session.sessionId))];
      });
      applySessionPage({ nextCursor: page.nextCursor, hasMore: page.hasMore, loading: false });
    } catch {
      applySessionPage({ ...current, loading: false });
      dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `sessions-more-${Date.now()}`, message: '无法加载更多会话，请稍后重试。' } });
    }
  }, [applySessionPage, dataSource, dispatchIfMounted]);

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

  const hydrateSession = useCallback(async (sessionId: string) => {
    try {
      const snapshot = await dataSource.getConversation(sessionId);
      if (selectedSessionId.current !== sessionId) return;
      setSessions((current) => [snapshot.session, ...current.filter((item) => item.sessionId !== sessionId)]
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)));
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
    } catch {
      if (selectedSessionId.current === sessionId) {
        applyRunPage({ sessionId, hasMore: false, loading: false });
        dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `conversation-${Date.now()}`, sessionId,
          message: '无法加载此会话的历史记录，请稍后重试。' } });
        // 会话可能属于其他账号或已被删除：回到欢迎页并重新拉取当前账号的会话列表。
        dispatchIfMounted({ type: 'SESSION_SELECTED', sessionId: '' });
        void refreshSessions();
      }
    }
  }, [applyRunPage, dataSource, dispatchIfMounted, refreshSessions]);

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
      const terminal = replay.events.some((event) => event.eventType === 'RUN_COMPLETED' || event.eventType === 'RUN_FAILED' || event.eventType === 'RUN_WAITING_USER_INPUT');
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
      if (event.eventType === 'RUN_COMPLETED' || event.eventType === 'RUN_FAILED' || event.eventType === 'RUN_WAITING_USER_INPUT') terminalRunIds.current.add(runId);
      if (event.eventType === 'DESKTOP_CONTROL') {
        const control = event.payload as DesktopControlPayload;
        setDesktopControls((current) => [...current.filter((item) => item.controlId !== control.controlId), control]);
      }
      dispatchIfMounted({ type: 'EVENT_RECEIVED', event });
    }, controller.signal).catch(() => {
      if (!controller.signal.aborted && !terminalRunIds.current.has(runId)) void recoverDisconnectedRun(runId);
    }).finally(() => controllers.current.delete(runId));
  }, [dataSource, dispatchIfMounted, recoverDisconnectedRun]);

  const startRun = useCallback(async (command: StartRunCommand) => {
    try {
      // 欢迎页直接发送时还没有会话：先落一条会话，再开始运行。
      let sessionId = command.sessionId;
      if (!sessionId) {
        const session = await dataSource.createSession();
        if (mounted.current) setSessions((current) => [session, ...current.filter((item) => item.sessionId !== session.sessionId)]);
        selectedSessionId.current = session.sessionId;
        applyRunPage(emptyRunPage);
        dispatchIfMounted({ type: 'SESSION_SELECTED', sessionId: session.sessionId });
        sessionId = session.sessionId;
      }
      const run = await dataSource.startRun({ ...command, sessionId });
      dispatchIfMounted({ type: 'RUN_CREATED', run });
      void refreshSessions();
      subscribe(run.runId);
      return true;
    } catch (cause) {
      dispatchIfMounted({ type: 'STREAM_STATE_CHANGED', state: 'ERROR', message:
        cause instanceof Error ? cause.message : '无法创建新的 Run，请检查输入后重试。' });
      return false;
    }
  }, [applyRunPage, dataSource, dispatchIfMounted, subscribe, refreshSessions]);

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

  const selectSession = useCallback(async (sessionId: string) => {
    selectedSessionId.current = sessionId;
    setDesktopControls([]);
    applyRunPage(emptyRunPage);
    dispatchIfMounted({ type: 'SESSION_SELECTED', sessionId });
    await hydrateSession(sessionId);
  }, [applyRunPage, dispatchIfMounted, hydrateSession]);

  /** 新账号或会话列表刷新后，默认打开最近的一条会话；没有会话时停在欢迎页。 */
  const autoSelectedSession = useRef<string | null>(null);
  useEffect(() => {
    const first = sessions[0];
    if (state.activeSessionId || !first || autoSelectedSession.current === first.sessionId) return;
    autoSelectedSession.current = first.sessionId;
    void selectSession(first.sessionId);
  }, [sessions, selectSession, state.activeSessionId]);

  const createSession = useCallback(async () => {
    try {
      const session = await dataSource.createSession();
      if (mounted.current) setSessions((current) => [session, ...current.filter((item) => item.sessionId !== session.sessionId)]);
      selectedSessionId.current = session.sessionId;
      applyRunPage(emptyRunPage);
      dispatchIfMounted({ type: 'SESSION_SELECTED', sessionId: session.sessionId });
    } catch {
      dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `create-session-${Date.now()}`, message: '无法创建新对话，请稍后重试。' } });
    }
  }, [applyRunPage, dataSource, dispatchIfMounted]);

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

  useEffect(() => {
    mounted.current = true;
    const activeControllers = controllers.current;
    return () => {
      mounted.current = false;
      activeControllers.forEach((controller) => controller.abort());
    };
  }, []);

  const value = useMemo<RuntimeContextValue>(() => ({
    state,
    startRun,
    selectRun: (runId) => dispatchIfMounted({ type: 'RUN_SELECTED', runId }),
    refreshAgents,
    refreshRuns,
    loadReplay,
    sessions,
    sessionsHasMore: sessionPage.hasMore,
    sessionsLoadingMore: sessionPage.loading,
    loadMoreSessions,
    runsHasMore: runPage.sessionId === state.activeSessionId && runPage.hasMore,
    runsLoadingEarlier: runPage.sessionId === state.activeSessionId && runPage.loading,
    loadEarlierRuns,
    selectSession,
    createSession,
    desktopControls,
    completeDesktopControl,
  }), [state, startRun, dispatchIfMounted, refreshAgents, refreshRuns, loadReplay, sessions, sessionPage,
    loadMoreSessions, runPage, loadEarlierRuns, selectSession, createSession, desktopControls, completeDesktopControl]);

  return <RuntimeContext.Provider value={value}>{children}</RuntimeContext.Provider>;
}

export function useRuntimeContext(): RuntimeContextValue {
  const context = useContext(RuntimeContext);
  if (!context) throw new Error('useRuntimeContext 必须在 RuntimeProvider 中使用。');
  return context;
}
