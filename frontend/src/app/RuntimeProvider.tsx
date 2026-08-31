import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type PropsWithChildren } from 'react';
import { createInitialState, runtimeReducer, type RuntimeAction } from '@/domain/runtime/event-reducer';
import type { ImageGenerationWorkbenchCommand, RunReplay, RunSummary, RuntimeConsoleState, SessionSummary, StartRunCommand } from '@/domain/runtime/types';
import type { RuntimeDataSource } from '@/gateways/RuntimeDataSource';
import { RuntimeEventApiDataSource } from '@/gateways/RuntimeEventApiDataSource';

interface RuntimeContextValue {
  state: RuntimeConsoleState;
  startRun(command: StartRunCommand): Promise<void>;
  startImageGenerationRun(command: ImageGenerationWorkbenchCommand): Promise<RunSummary | undefined>;
  selectRun(runId: string): void;
  refreshAgents(): Promise<void>;
  refreshRuns(sessionId?: string): Promise<void>;
  loadReplay(runId: string): Promise<RunReplay | undefined>;
  sessions: SessionSummary[];
  selectSession(sessionId: string): Promise<void>;
  createSession(): Promise<void>;
}

const RuntimeContext = createContext<RuntimeContextValue | undefined>(undefined);
const defaultDataSource = new RuntimeEventApiDataSource();

export function RuntimeProvider({ children, dataSource = defaultDataSource }: PropsWithChildren<{ dataSource?: RuntimeDataSource }>) {
  const [state, dispatch] = useReducer(runtimeReducer, undefined, () => createInitialState());
  const controllers = useRef(new Map<string, AbortController>());
  const terminalRunIds = useRef(new Set<string>());
  const selectedSessionId = useRef(state.activeSessionId);
  const mounted = useRef(true);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);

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

  const refreshSessions = useCallback(async () => {
    try {
      const loadedSessions = await dataSource.listSessions();
      if (mounted.current) setSessions(loadedSessions);
    } catch {
      dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `sessions-${Date.now()}`, message: '无法加载会话列表，请稍后重试。' } });
    }
  }, [dataSource, dispatchIfMounted]);

  useEffect(() => { void refreshSessions(); }, [refreshSessions]);

  const refreshRuns = useCallback(async (sessionId = state.activeSessionId) => {
    try {
      dispatchIfMounted({ type: 'RUNS_LOADED', runs: await dataSource.listRuns(sessionId) });
    } catch {
      dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `history-${Date.now()}`, message: '无法加载 session 历史 Run。' } });
    }
  }, [dataSource, dispatchIfMounted, state.activeSessionId]);

  useEffect(() => { void refreshRuns(); }, [refreshRuns]);

  const hydrateSession = useCallback(async (sessionId: string) => {
    try {
      const snapshot = await dataSource.getConversation(sessionId);
      if (selectedSessionId.current !== sessionId) return;
      dispatchIfMounted({ type: 'RUNS_LOADED', runs: snapshot.replays.map((replay) => replay.run) });
      snapshot.replays.forEach((replay) => dispatchIfMounted({ type: 'REPLAY_LOADED', run: replay.run, events: replay.events }));
    } catch {
      if (selectedSessionId.current === sessionId) {
        dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `conversation-${Date.now()}`, message: '无法加载此会话的历史记录，请稍后重试。' } });
      }
    }
  }, [dataSource, dispatchIfMounted]);

  useEffect(() => { void hydrateSession(state.activeSessionId); }, [hydrateSession, state.activeSessionId]);

  const recoverDisconnectedRun = useCallback(async (runId: string) => {
    try {
      const replay = await dataSource.getRunReplay(runId);
      dispatchIfMounted({ type: 'REPLAY_LOADED', run: replay.run, events: replay.events });
      const terminal = replay.events.some((event) => event.eventType === 'RUN_COMPLETED' || event.eventType === 'RUN_FAILED');
      dispatchIfMounted({
        type: 'STREAM_STATE_CHANGED',
        state: terminal ? 'IDLE' : 'ERROR',
        message: terminal ? undefined : '运行输出连接已断开，已回补已提交的过程。',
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
      if (event.eventType === 'RUN_COMPLETED' || event.eventType === 'RUN_FAILED') terminalRunIds.current.add(runId);
      dispatchIfMounted({ type: 'EVENT_RECEIVED', event });
    }, controller.signal).catch(() => {
      if (!controller.signal.aborted && !terminalRunIds.current.has(runId)) void recoverDisconnectedRun(runId);
    }).finally(() => controllers.current.delete(runId));
  }, [dataSource, dispatchIfMounted, recoverDisconnectedRun]);

  const startRun = useCallback(async (command: StartRunCommand) => {
    try {
      const run = await dataSource.startRun(command);
      dispatchIfMounted({ type: 'RUN_CREATED', run });
      void refreshSessions();
      subscribe(run.runId);
    } catch {
      dispatchIfMounted({ type: 'STREAM_STATE_CHANGED', state: 'ERROR', message: '无法创建新的 Run，请检查输入后重试。' });
    }
  }, [dataSource, dispatchIfMounted, subscribe, refreshSessions]);

  const startImageGenerationRun = useCallback(async (command: ImageGenerationWorkbenchCommand) => {
    if (!dataSource.startImageGenerationRun) {
      dispatchIfMounted({ type: 'STREAM_STATE_CHANGED', state: 'ERROR', message: '当前运行数据源不支持图片工作台。' });
      return undefined;
    }
    try {
      const run = await dataSource.startImageGenerationRun(command);
      dispatchIfMounted({ type: 'RUN_CREATED', run });
      void refreshSessions();
      subscribe(run.runId);
      return run;
    } catch {
      dispatchIfMounted({ type: 'STREAM_STATE_CHANGED', state: 'ERROR', message: '无法创建图片生成 Run，请检查输入后重试。' });
      return undefined;
    }
  }, [dataSource, dispatchIfMounted, refreshSessions, subscribe]);

  const selectSession = useCallback(async (sessionId: string) => {
    selectedSessionId.current = sessionId;
    dispatchIfMounted({ type: 'SESSION_SELECTED', sessionId });
    await hydrateSession(sessionId);
  }, [dispatchIfMounted, hydrateSession]);

  const createSession = useCallback(async () => {
    try {
      const session = await dataSource.createSession();
      if (mounted.current) setSessions((current) => [session, ...current.filter((item) => item.sessionId !== session.sessionId)]);
      selectedSessionId.current = session.sessionId;
      dispatchIfMounted({ type: 'SESSION_SELECTED', sessionId: session.sessionId });
    } catch {
      dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `create-session-${Date.now()}`, message: '无法创建新对话，请稍后重试。' } });
    }
  }, [dataSource, dispatchIfMounted]);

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
    startImageGenerationRun,
    selectRun: (runId) => dispatchIfMounted({ type: 'RUN_SELECTED', runId }),
    refreshAgents,
    refreshRuns,
    loadReplay,
    sessions,
    selectSession,
    createSession,
  }), [state, startRun, startImageGenerationRun, dispatchIfMounted, refreshAgents, refreshRuns, loadReplay, sessions, selectSession, createSession]);

  return <RuntimeContext.Provider value={value}>{children}</RuntimeContext.Provider>;
}

export function useRuntimeContext(): RuntimeContextValue {
  const context = useContext(RuntimeContext);
  if (!context) throw new Error('useRuntimeContext 必须在 RuntimeProvider 中使用。');
  return context;
}
