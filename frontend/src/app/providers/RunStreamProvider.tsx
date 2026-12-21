import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type PropsWithChildren } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { createInitialState, runtimeReducer, type RuntimeAction } from '@/domain/runtime/event-reducer';
import type {
  ConversationSnapshot, DesktopControlPayload, RevertRunResult, RunHydrationState, RunReplay, RunSummary,
  RuntimeConsoleState, RuntimeEvent, SessionRunSummary, SessionSummary, StartRunCommand, UserInputRequest,
} from '@/domain/runtime/types';
import { isTerminalStatus } from '@/domain/runtime/types';
import {
  RECONNECTED_COPY, RECONNECTING_COPY, RECOVERY_FAILED_COPY, REPLAY_FALLBACK_COPY,
} from '@/domain/runtime/stream-copy';
import type { RuntimeDataSource, UserInputAnswerCommand, UserInputAnswerItem, UserInputQuestion } from '@/gateways/RuntimeDataSource';
import { mergeUserInputRequest, type UserInputRequestDetails } from '@/features/conversation/user-input';
import { AppError, isAppError, RUN_IN_PROGRESS_MESSAGE, runInProgressDetails } from '@/gateways/app-error';
import type { InjectRunResult } from '@/gateways/RuntimeEventApiDataSource';
import { queryKeys } from '@/app/query/queryKeys';
import { useAgentsQuery } from '@/app/query/useAgentsQuery';
import { fetchRuns, useRunsQuery } from '@/app/query/useRunsQuery';
import type { SessionBridge } from './SessionProvider';
import type {
  AnswerUserInputOutcome, CancelRunOutcome, RunResolution, StartRunResult, UserInputAnswerTarget, UserInputQueryState,
} from './types';

export interface RunStreamContextValue {
  state: RuntimeConsoleState;
  refreshAgents(): Promise<void>;
  refreshRuns(sessionId?: string): Promise<void>;
  loadReplay(runId: string): Promise<RunReplay | undefined>;
  resolveRun(runId: string, sessionId: string): Promise<RunResolution>;
  selectRun(runId: string): void;
  startRun(command: StartRunCommand): Promise<StartRunResult>;
  cancelRun(runId: string): Promise<CancelRunOutcome>;
  /** T-20261212-137：回退到此；成功后仅隐藏服务端确认的 Run，由调用方重拉历史回填草稿。 */
  revertRun(runId: string, reason?: string): Promise<RevertRunResult>;
  /** T-20261210-86：运行中加入一条补充指导；不改 Run 状态机。 */
  injectRun(runId: string, text: string): Promise<InjectRunResult>;
  cancellingRunIds: ReadonlySet<string>;
  unstoppableRunIds: ReadonlySet<string>;
  cancelErrors: Record<string, unknown>;
  /** T-154：逐 Run 重连标记；回合行与导航消费，不再只依赖全局连接条。 */
  reconnectingRunIds: ReadonlySet<string>;
  /** T-154：逐 Run 正文装配状态（summary/loading/ready/error）。 */
  turnHydration: Readonly<Record<string, RunHydrationState>>;
  /** T-154：会话摘要端点状态；UNAVAILABLE 表示已回退旧详情全量路径。 */
  sessionTurnSummaryState: SessionTurnSummaryState;
  /** T-154：摘要端点返回的会话标题；会话详情未就绪时先用于页头。 */
  sessionSummaryTitle?: string;
  /** T-154：按需水合单个 Run 正文；按 runId 去重并缓存，失败返回 false 可重试。 */
  hydrateTurn(runId: string): Promise<boolean>;
  runsHasMore: boolean;
  runsLoadingEarlier: boolean;
  loadEarlierRuns(): Promise<void>;
  desktopControls: DesktopControlPayload[];
  completeDesktopControl(controlId: string): Promise<boolean>;
  userInputsByRequestId: Record<string, UserInputRequest>;
  userInputQueryByRunId: Record<string, UserInputQueryState>;
  answeringRequestIds: ReadonlySet<string>;
  answerErrorsByRequestId: Record<string, unknown>;
  lastAnsweredRequestId?: string;
  refreshUserInputs(runId: string): Promise<void>;
  answerUserInput(target: UserInputAnswerTarget, answer: UserInputAnswerCommand): Promise<AnswerUserInputOutcome>;
  resumeAnsweredUserInput(target: UserInputAnswerTarget): Promise<AnswerUserInputOutcome>;
}

interface RunPageState {
  sessionId: string;
  nextCursor?: string;
  hasMore: boolean;
  loading: boolean;
}

export type SessionTurnSummaryState = 'IDLE' | 'LOADING' | 'READY' | 'UNAVAILABLE';
/** T-154：首屏只水合最近 8 个 Run；更早回合在窗口/跳转时按需水合。 */
export const RECENT_RUN_HYDRATION_LIMIT = 8;

const emptyRunPage: RunPageState = { sessionId: '', hasMore: false, loading: false };
const RunStreamContext = createContext<RunStreamContextValue | undefined>(undefined);

/** 409/404 表示服务端已无活跃令牌或 Run 不存在；继续当作活跃 Run 会把会话锁死。 */
function isNonCancellableError(cause: unknown): boolean {
  return isAppError(cause) && (cause.status === 409 || cause.status === 404
    || cause.code === 'RUN_NOT_CANCELLABLE' || cause.code === 'NOT_FOUND');
}

function isSessionMissing(cause: unknown): boolean {
  if (cause && typeof cause === 'object') {
    const candidate = cause as { status?: unknown; code?: unknown; message?: unknown };
    if (candidate.status === 404) return true;
    if (typeof candidate.code === 'string' && /NOT_FOUND/i.test(candidate.code)) return true;
    if (typeof candidate.message === 'string' && /404|NOT_FOUND|未找到|不存在|已删除/.test(candidate.message)) return true;
    return false;
  }
  return typeof cause === 'string' && /404|NOT_FOUND|未找到|不存在|已删除/.test(cause);
}

function replayOrder(replay: RunReplay): string {
  return replay.run.startedAt ?? '';
}

/** T-154：摘要行 → 既有 Run 快照；不带事件，首屏装配成本只与轮数相关。 */
function summaryToRun(summary: SessionRunSummary): RunSummary {
  return {
    runId: summary.runId,
    sessionId: summary.sessionId,
    requestId: summary.requestId,
    agentId: summary.agentId,
    task: summary.task,
    status: summary.status,
    ...(summary.statusRaw ? { statusRaw: summary.statusRaw } : {}),
    ...(summary.startedAt ? { startedAt: summary.startedAt } : {}),
    ...(summary.finishedAt ? { finishedAt: summary.finishedAt } : {}),
    ...(summary.summary ? { summary: summary.summary } : {}),
    ...(summary.error ? { error: summary.error } : {}),
    ...(summary.isSuperseded ? { isSuperseded: true } : {}),
    ...(summary.supersededByRunId ? { supersededByRunId: summary.supersededByRunId } : {}),
    isHistorical: true,
  };
}

const TERMINAL_EVENT_TYPES = new Set<RuntimeEvent['eventType']>([
  'RUN_COMPLETED', 'RUN_FAILED', 'RUN_WAITING_USER_INPUT', 'RUN_CANCELLED',
]);

const ACTIVE_RUN_STATUSES = new Set<RunSummary['status']>(['QUEUED', 'CONNECTING', 'RUNNING']);
const RUN_STATUSES = new Set<RunSummary['status']>([
  'QUEUED', 'CONNECTING', 'RUNNING', 'WAITING_USER_INPUT', 'COMPLETED', 'FAILED', 'CANCELLED', 'DISCONNECTED',
]);

function isActiveRunStatus(status: RunSummary['status']): boolean {
  return ACTIVE_RUN_STATUSES.has(status);
}

/** 会话跟随流首帧发现的 Run：只带事件信封里的稳定关联字段，不猜任务/摘要。 */
function followEventToRun(event: RuntimeEvent): RunSummary {
  const payload = event.payload && typeof event.payload === 'object'
    ? event.payload as Record<string, unknown> : {};
  let status: RunSummary['status'] = 'RUNNING';
  if (event.eventType === 'RUN_COMPLETED') status = 'COMPLETED';
  else if (event.eventType === 'RUN_FAILED') status = 'FAILED';
  else if (event.eventType === 'RUN_CANCELLED') status = 'CANCELLED';
  else if (event.eventType === 'RUN_WAITING_USER_INPUT') status = 'WAITING_USER_INPUT';
  else if ((event.eventType === 'RUN_STARTED' || event.eventType === 'RUN_STATUS')
    && typeof payload.status === 'string' && RUN_STATUSES.has(payload.status as RunSummary['status'])) {
    status = payload.status as RunSummary['status'];
  }
  return {
    runId: event.runId,
    sessionId: event.sessionId,
    requestId: event.requestId,
    agentId: event.agentId,
    task: typeof payload.task === 'string' ? payload.task : '',
    status,
    startedAt: event.occurredAt,
    isHistorical: false,
  };
}

/** T-18 §4.2：500ms → 1s → 2s → 2s → 2s，最多 5 次重连。 */
const RECONNECT_BACKOFF_MS = [500, 1000, 2000, 2000, 2000] as const;

function pageIsHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

/**
 * Run 事件流、Run 列表、HITL、桌面接管与停止请求的唯一所有者。
 * 会话切换由 sessionId 属性驱动；会话快照通过组合根注册的 bridge 注入。
 */
export function RunStreamProvider({ children, dataSource, sessionId, bridge, ensureSessionForRun, onRunStarted }: PropsWithChildren<{
  dataSource: RuntimeDataSource;
  sessionId: string;
  bridge?: { current: SessionBridge };
  ensureSessionForRun?: () => Promise<{ session?: SessionSummary; error?: unknown }>;
  onRunStarted?: () => void;
}>) {
  const [state, dispatch] = useReducer(runtimeReducer, sessionId, createInitialState);
  const controllers = useRef(new Map<string, AbortController>());
  /** T-17 P2-1：同一 Run 同一时间只允许一条 attach 在途；并发触发直接复用/忽略。 */
  const attachInFlight = useRef(new Set<string>());
  const terminalRunIds = useRef(new Set<string>());
  const sessionRef = useRef(sessionId);
  const mounted = useRef(true);
  // T-18：每 Run 的续流游标、退避计时器、已尝试次数与页面隐藏期间的待重连标记。
  const lastEventIdByRun = useRef(new Map<string, string>());
  /** T-13：只记录持久化事件的 eventId；live-only delta 不得成为 attach cursor。 */
  const lastPersistedEventIdByRun = useRef(new Map<string, string>());
  const reconnectTimers = useRef(new Map<string, number>());
  const reconnectAttempts = useRef(new Map<string, number>());
  const pendingReconnects = useRef(new Set<string>());
  const reconnectingRunIdsRef = useRef<ReadonlySet<string>>(new Set());
  const reconnectImpl = useRef<(runId: string) => void>(() => undefined);
  const reconnectNow = useRef<(runId: string) => void>(() => undefined);
  /** T-13：新页面 replay 后每个 Run 只自动尝试一次 live 续接；失败回退后不再自动重试。 */
  const freshAttachTried = useRef(new Set<string>());
  /** T-13：fresh attach 正在接管该 Run 时阻止 replay 轮询；回退时清除，轮询重新接管。 */
  const freshAttachActive = useRef(new Set<string>());
  const freshAttachRef = useRef<(runId: string) => boolean>(() => false);
  /** T-13：当前由续接连接接管的 Run；其 delta 允许首个 chunkIndex>1 建立新基线。 */
  const llmBaselineRunIds = useRef(new Set<string>());
  const [reconnectingRunIds, setReconnectingRunIds] = useState<ReadonlySet<string>>(() => new Set());
  // T-154：逐 Run 正文装配状态；ref 供跳转/水合去重同步读取。
  const [turnHydration, setTurnHydration] = useState<Record<string, RunHydrationState>>({});
  const turnHydrationRef = useRef<Record<string, RunHydrationState>>({});
  const hydrationPromises = useRef(new Map<string, Promise<boolean>>());
  const hydrationControllers = useRef(new Map<string, AbortController>());
  /** bridge 回调注册早于 hydrateTurn 定义，用 ref 保持两者解耦。 */
  const hydrateTurnRef = useRef<(runId: string) => Promise<boolean>>(() => Promise.resolve(false));
  const [sessionTurnSummaryState, setSessionTurnSummaryState] = useState<SessionTurnSummaryState>('IDLE');
  const sessionTurnSummaryStateRef = useRef<SessionTurnSummaryState>('IDLE');
  const [sessionSummaryTitle, setSessionSummaryTitle] = useState<string>();
  const [runPage, setRunPage] = useState<RunPageState>(emptyRunPage);
  const runPageRef = useRef<RunPageState>(emptyRunPage);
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
  /** T-116：会话级待答查询的世代号；切会话后旧响应直接丢弃。 */
  const pendingUserInputSeq = useRef(0);
  /** 会话级跟随流：与 per-run 流协调，避免同一 Run 双订阅；切会话/卸载时 abort。 */
  const stateRef = useRef(state);
  stateRef.current = state;
  const followControllerRef = useRef<AbortController | null>(null);
  const followTimerRef = useRef<number | null>(null);
  const followGenerationRef = useRef(0);
  const followActiveRef = useRef(false);
  const followRunIdRef = useRef<string | null>(null);
  const followCursorRef = useRef<string | undefined>(undefined);
  const followAttemptsRef = useRef(0);
  const followLiveRef = useRef(false);
  const startSessionFollowRef = useRef<() => void>(() => undefined);
  const [followActiveRunId, setFollowActiveRunId] = useState<string | null>(null);

  // T-16：Agent/Run 列表统一走查询层；Run 查询只提供摘要，事件流仍由 reducer 收敛。
  const queryClient = useQueryClient();
  const agentsQuery = useAgentsQuery(dataSource);
  const runsQuery = useRunsQuery(dataSource, sessionId, { enabled: false });
  const refetchAgents = agentsQuery.refetch;
  const agentsData = agentsQuery.data;
  const agentsError = agentsQuery.isError;
  const agentsPending = agentsQuery.isPending;

  const dispatchIfMounted = useCallback((action: RuntimeAction) => {
    if (mounted.current) dispatch(action);
  }, []);

  const applyRunPage = useCallback((page: RunPageState) => {
    runPageRef.current = page;
    setRunPage(page);
  }, []);

  const setReconnectMarker = useCallback((runId: string, reconnecting: boolean) => {
    setReconnectingRunIds((current) => {
      const has = current.has(runId);
      if (reconnecting === has) return current;
      const next = new Set(current);
      if (reconnecting) next.add(runId);
      else next.delete(runId);
      return next;
    });
  }, []);

  const setRunHydration = useCallback((runId: string, state: RunHydrationState) => {
    if (turnHydrationRef.current[runId] === state) return;
    const next = { ...turnHydrationRef.current, [runId]: state };
    turnHydrationRef.current = next;
    if (mounted.current) setTurnHydration(next);
  }, []);

  const resetRunHydration = useCallback(() => {
    turnHydrationRef.current = {};
    hydrationPromises.current.clear();
    hydrationControllers.current.forEach((controller) => controller.abort());
    hydrationControllers.current.clear();
    if (mounted.current) setTurnHydration({});
  }, []);

  const clearReconnectTimer = useCallback((runId: string) => {
    const timer = reconnectTimers.current.get(runId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      reconnectTimers.current.delete(runId);
    }
  }, []);

  const stopReconnecting = useCallback((runId: string) => {
    clearReconnectTimer(runId);
    reconnectAttempts.current.delete(runId);
    pendingReconnects.current.delete(runId);
    setReconnectMarker(runId, false);
  }, [clearReconnectTimer, setReconnectMarker]);

  /** 终态/HITL 等待到达即停止重连；事件仍交给 reducer 收敛状态。 */
  const handleRuntimeEvent = useCallback((runId: string, event: RuntimeEvent) => {
    if (event.eventType !== 'LLM_STREAM_DELTA') {
      lastPersistedEventIdByRun.current.set(runId, event.eventId);
    }
    if (TERMINAL_EVENT_TYPES.has(event.eventType)) {
      terminalRunIds.current.add(runId);
      freshAttachActive.current.delete(runId);
      llmBaselineRunIds.current.delete(runId);
      stopReconnecting(runId);
      // 终态后立即停止 attach/轮询；迟到 delta 由 reducer 终态守卫丢弃。
      const controller = controllers.current.get(runId);
      if (controller) {
        controller.abort();
        controllers.current.delete(runId);
      }
      // 终态后会话摘要/Run 列表需要按 §4.3 失效；事件本身仍以 reducer 为实时权威。
      void queryClient.invalidateQueries({ queryKey: queryKeys.sessions.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.runs.bySession(event.sessionId) });
    }
    if (event.eventType === 'DESKTOP_CONTROL') {
      const control = event.payload as DesktopControlPayload;
      setDesktopControls((current) => [...current.filter((item) => item.controlId !== control.controlId), control]);
    }
    dispatchIfMounted({
      type: 'EVENT_RECEIVED',
      event,
      allowLlmBaseline: event.eventType === 'LLM_STREAM_DELTA' && llmBaselineRunIds.current.has(runId),
    });
  }, [dispatchIfMounted, queryClient, stopReconnecting]);

  /**
   * T-13：replay 已载入的活跃 Run 自动尝试一次 live 续接。
   * 终态/HITL、已连接、已尝试过或数据源不支持 attach 时不重复发起。
   */
  const maybeFreshAttach = useCallback((replay: RunReplay) => {
    if (!dataSource.attachRunEvents) return;
    const runId = replay.run.runId;
    if (replay.run.sessionId !== sessionRef.current) return;
    if (replay.run.status !== 'RUNNING' && replay.run.status !== 'CONNECTING') return;
    if (replay.events.some((event) => TERMINAL_EVENT_TYPES.has(event.eventType))) return;
    // 会话跟随流已接管该 Run 时不再另开 per-run 续流，避免双连接重复/序列冲突。
    if (followActiveRef.current && followRunIdRef.current === runId) return;
    if (controllers.current.has(runId) || freshAttachTried.current.has(runId)) return;
    freshAttachTried.current.add(runId);
    freshAttachActive.current.add(runId);
    // 连接实现由 reconnect effect 注入；尚未注入时不占用“已尝试”标记，后续 replay 仍可触发。
    if (!freshAttachRef.current(runId)) {
      freshAttachTried.current.delete(runId);
      freshAttachActive.current.delete(runId);
    }
  }, [dataSource]);

  /** T-154：任何来源的 replay 成功都表示正文已装配，统一更新水合状态。 */
  const applyReplay = useCallback((replay: RunReplay) => {
    dispatchIfMounted({ type: 'REPLAY_LOADED', run: replay.run, events: replay.events });
    setRunHydration(replay.run.runId, 'ready');
  }, [dispatchIfMounted, setRunHydration]);

  /**
   * T-179：回答成功后重新拉取源 Run 的 replay。
   * `answer` 200 后 AskUserReplayProjector 会从当前记录投影 ANSWERED/answers；
   * 不重新水合时，检查器仍消费回答前的 PENDING toolResult。
   * 失败只记录为“未刷新”，不能回退已回答事实，也不影响 answer/resume 结果。
   */
  const rehydrateAnsweredRun = useCallback(async (runId: string): Promise<boolean> => {
    try {
      const replay = await dataSource.getRunReplay(runId);
      if (!mounted.current) return false;
      if (replay.run.runId !== runId || replay.run.sessionId !== sessionRef.current) return false;
      applyReplay(replay);
      return true;
    } catch {
      return false;
    }
  }, [applyReplay, dataSource]);

  /** 旧详情全量回退：仅在摘要端点缺失/失败时使用，行为与改造前一致。 */
  const applyFullConversationSnapshot = useCallback((snapshot: ConversationSnapshot) => {
    const sorted = [...snapshot.replays].sort((left, right) => replayOrder(left).localeCompare(replayOrder(right)));
    dispatchIfMounted({ type: 'RUNS_LOADED', runs: sorted.map((replay) => replay.run) });
    sorted.forEach((replay) => {
      applyReplay(replay);
      maybeFreshAttach(replay);
    });
    applyRunPage({ sessionId: snapshot.session.sessionId, nextCursor: snapshot.nextCursor, hasMore: snapshot.hasMore, loading: false });
  }, [applyReplay, applyRunPage, dispatchIfMounted, maybeFreshAttach]);

  /** T-154：摘要与旧详情两条 hydration 路径共享的会话附属数据加载。 */
  const loadSessionAuxiliary = useCallback((targetSessionId: string) => {
    if (dataSource.listDesktopControls) {
      void dataSource.listDesktopControls(targetSessionId).then((controls) => {
        if (mounted.current && sessionRef.current === targetSessionId) setDesktopControls(controls);
      }).catch(() => {
        if (mounted.current && sessionRef.current === targetSessionId) setDesktopControls([]);
      });
    }
    // T-116：会话加载后补拉一次会话级待答问题；失败只影响 Dock 数据源，不影响正文。
    if (dataSource.listPendingUserInputs) {
      const sequence = ++pendingUserInputSeq.current;
      void dataSource.listPendingUserInputs(targetSessionId).then((requests) => {
        if (!mounted.current || sessionRef.current !== targetSessionId
          || pendingUserInputSeq.current !== sequence) return;
        setUserInputsByRequestId((current) => {
          const next = { ...current };
          requests.forEach((request) => {
            // 已回答/已离场记录以本地终态为准；陈旧 PENDING 不覆盖已验证的回答。
            next[request.requestId] = mergeUserInputRequest(
              next[request.requestId] as UserInputRequestDetails | undefined,
              request as UserInputRequestDetails,
            );
          });
          return next;
        });
      }).catch(() => {
        if (!mounted.current || sessionRef.current !== targetSessionId
          || pendingUserInputSeq.current !== sequence) return;
        dispatchIfMounted({
          type: 'ISSUE_REPORTED',
          issue: {
            id: `pending-user-inputs-${Date.now()}`,
            sessionId: targetSessionId,
            message: '无法读取会话的待回答问题，问题面板可能不完整。',
          },
        });
      });
    }
  }, [dataSource, dispatchIfMounted]);

  useEffect(() => {
    reconnectingRunIdsRef.current = reconnectingRunIds;
  }, [reconnectingRunIds]);

  useEffect(() => {
    mounted.current = true;
    const activeControllers = controllers.current;
    const timers = reconnectTimers.current;
    return () => {
      mounted.current = false;
      activeControllers.forEach((controller) => controller.abort());
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);

  // T-13：切会话时 abort 旧会话的 live/附加连接，避免旧 delta 混入新会话。
  useEffect(() => {
    const activeSessionId = sessionId;
    controllers.current.forEach((controller, runId) => {
      const run = state.runsById[runId];
      if (run?.sessionId === activeSessionId) return;
      controller.abort();
      controllers.current.delete(runId);
      freshAttachTried.current.delete(runId);
      freshAttachActive.current.delete(runId);
      llmBaselineRunIds.current.delete(runId);
      lastEventIdByRun.current.delete(runId);
      lastPersistedEventIdByRun.current.delete(runId);
      stopReconnecting(runId);
    });
  }, [sessionId, state.runsById, stopReconnecting]);

  const refreshAgents = useCallback(async () => {
    dispatchIfMounted({ type: 'AGENTS_LOADING' });
    const result = await refetchAgents();
    if (result.isError) {
      dispatchIfMounted({ type: 'AGENTS_FAILED', message: '无法加载可用 Agent，请稍后重试。' });
      return;
    }
    if (result.data) dispatchIfMounted({ type: 'AGENTS_LOADED', agents: result.data });
  }, [dispatchIfMounted, refetchAgents]);

  useEffect(() => {
    if (agentsPending) dispatchIfMounted({ type: 'AGENTS_LOADING' });
  }, [agentsPending, dispatchIfMounted]);

  useEffect(() => {
    if (agentsError) {
      dispatchIfMounted({ type: 'AGENTS_FAILED', message: '无法加载可用 Agent，请稍后重试。' });
      return;
    }
    if (agentsData) dispatchIfMounted({ type: 'AGENTS_LOADED', agents: agentsData });
  }, [agentsData, agentsError, dispatchIfMounted]);

  useEffect(() => {
    if (runsQuery.data) dispatchIfMounted({ type: 'RUNS_LOADED', runs: runsQuery.data });
  }, [dispatchIfMounted, runsQuery.data]);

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
    // D193：Run 进入终态后清理旧停止错误，避免错误提示滞留到后续操作。
    setCancelErrors((current) => {
      const keys = Object.keys(current);
      if (keys.length === 0) return current;
      let changed = false;
      const next = { ...current };
      keys.forEach((runId) => {
        const run = state.runsById[runId];
        if (run && isTerminalStatus(run.status)) {
          delete next[runId];
          changed = true;
        }
      });
      return changed ? next : current;
    });
  }, [state.runsById]);

  /**
   * 会话切换只同步 reducer 的活动会话；Run 页与桌面控件由 onSessionSelected 同步清理，
   * 避免 hydration 先完成、effect 后到把刚载入的分页/控件再清空。
   */
  useEffect(() => {
    sessionRef.current = sessionId;
    // 会话切换（含组合根直接改 sessionId）同样让旧待答响应失效。
    pendingUserInputSeq.current += 1;
    // D193：离开会话后不保留旧停止错误。
    setCancelErrors((current) => Object.keys(current).length === 0 ? current : {});
    dispatchIfMounted({ type: 'SESSION_SELECTED', sessionId });
  }, [dispatchIfMounted, sessionId]);

  /** 组合根注册回调：SessionProvider 不直接读取 RunStream 内部状态。 */
  useEffect(() => {
    if (!bridge) return;
    const handlers: SessionBridge = {
      onSessionSelected: (selectedSessionId) => {
        sessionRef.current = selectedSessionId;
        // 会话切换后，旧会话的待答响应不得再写入当前 Dock 数据源。
        pendingUserInputSeq.current += 1;
        setDesktopControls([]);
        applyRunPage(emptyRunPage);
      },
      /** T-154：摘要优先 hydration 的唯一消费入口；不发第二次摘要/详情请求。 */
      onConversationSummariesLoaded: (targetSessionId, page) => {
        if (sessionRef.current !== targetSessionId) return;
        const runs = page.runs.map(summaryToRun);
        if (page.session?.title) setSessionSummaryTitle(page.session.title);
        dispatchIfMounted({ type: 'RUNS_LOADED', runs });
        runs.forEach((run) => setRunHydration(run.runId, 'summary'));
        applyRunPage({ sessionId: targetSessionId, nextCursor: page.nextCursor, hasMore: page.hasMore, loading: false });
        sessionTurnSummaryStateRef.current = 'READY';
        setSessionTurnSummaryState('READY');
        const latest = [...runs]
          .sort((left, right) => (left.startedAt ?? '').localeCompare(right.startedAt ?? ''))
          .slice(-RECENT_RUN_HYDRATION_LIMIT);
        latest.forEach((run) => { void hydrateTurnRef.current(run.runId); });
        loadSessionAuxiliary(targetSessionId);
        // 会话打开/切回时若有活跃 Run，额外走会话级跟随；与 per-run 续流通过目标 Run 协调。
        if (runs.some((run) => isActiveRunStatus(run.status))) startSessionFollowRef.current();
      },
      /** 旧详情全量路径：仅当摘要能力缺失/404/501/失败时由 SessionProvider 调用。 */
      onConversationLoaded: (snapshot) => {
        const sorted = [...snapshot.replays].sort((left, right) => replayOrder(left).localeCompare(replayOrder(right)));
        // 用会话快照播种 Run 查询缓存，避免同一会话再发一次 listRuns。
        queryClient.setQueryData(queryKeys.runs.bySession(snapshot.session.sessionId), sorted.map((replay) => replay.run));
        sessionTurnSummaryStateRef.current = 'UNAVAILABLE';
        setSessionTurnSummaryState('UNAVAILABLE');
        setSessionSummaryTitle(undefined);
        applyFullConversationSnapshot(snapshot);
        loadSessionAuxiliary(snapshot.session.sessionId);
        if (sorted.some((replay) => isActiveRunStatus(replay.run.status))) startSessionFollowRef.current();
      },
      onConversationLoadFailed: (failedSessionId) => {
        applyRunPage({ sessionId: failedSessionId, hasMore: false, loading: false });
        dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `session-${Date.now()}`, sessionId: failedSessionId,
          message: '无法加载此会话的历史记录，请稍后重试。' } });
      },
      onIssue: (issue) => dispatchIfMounted({ type: 'ISSUE_REPORTED', issue }),
    };
    bridge.current = { ...bridge.current, ...handlers };
    return () => {
      delete bridge.current.onSessionSelected;
      delete bridge.current.onConversationSummariesLoaded;
      delete bridge.current.onConversationLoaded;
      delete bridge.current.onConversationLoadFailed;
      delete bridge.current.onIssue;
    };
  }, [applyFullConversationSnapshot, applyRunPage, bridge, dataSource, dispatchIfMounted,
    loadSessionAuxiliary, queryClient, setRunHydration]);

  const refreshRuns = useCallback(async (targetSessionId?: string) => {
    const target = targetSessionId ?? sessionRef.current;
    if (!target) return;
    try {
      // 显式刷新强制取服务端最新 Run；缓存只负责会话切换时的种子数据。
      const runs = await fetchRuns(queryClient, dataSource, target);
      dispatchIfMounted({ type: 'RUNS_LOADED', runs });
      if (runs.some((run) => isActiveRunStatus(run.status))) startSessionFollowRef.current();
    } catch {
      dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `history-${Date.now()}`, message: '无法加载 session 历史 Run。' } });
    }
  }, [dataSource, dispatchIfMounted, queryClient]);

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
        requests.forEach((request) => {
          // 同一 requestId 合并：本地终态不被陈旧查询结果覆盖，续跑字段也不被清空。
          next[request.requestId] = mergeUserInputRequest(
            next[request.requestId] as UserInputRequestDetails | undefined,
            request as UserInputRequestDetails,
          );
        });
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
    (state.runIdsBySession[sessionId] ?? []).forEach((runId) => {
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
  }, [refreshUserInputs, sessionId, state.eventsByRunId, state.runIdsBySession, state.runsById]);

  /** 会话详情按游标加载更早的 Run；重复点击不会并发请求。 */
  const loadEarlierRuns = useCallback(async () => {
    const current = runPageRef.current;
    const activeSessionId = sessionRef.current;
    if (current.sessionId !== activeSessionId || !current.hasMore || current.loading || !current.nextCursor) return;
    applyRunPage({ ...current, loading: true });
    try {
      const snapshot = await dataSource.getConversation(activeSessionId, current.nextCursor);
      if (sessionRef.current !== activeSessionId) return;
      const replays = [...snapshot.replays].sort((left, right) => replayOrder(left).localeCompare(replayOrder(right)));
      dispatchIfMounted({ type: 'RUNS_LOADED', runs: replays.map((replay) => replay.run), prepend: true });
      replays.forEach((replay) => applyReplay(replay));
      applyRunPage({ sessionId: activeSessionId, nextCursor: snapshot.nextCursor, hasMore: snapshot.hasMore, loading: false });
    } catch {
      applyRunPage({ ...current, loading: false });
      dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `history-earlier-${Date.now()}`, sessionId: activeSessionId,
        message: '无法加载更早的历史记录，请稍后重试。' } });
    }
  }, [applyReplay, applyRunPage, dataSource, dispatchIfMounted]);

  const followedRunId = followActiveRunId ?? followRunIdRef.current;
  const runningReplayIds = (state.runIdsBySession[sessionId] ?? [])
    .filter((id) => {
      const run = state.runsById[id];
      return run && (run.status === 'RUNNING' || run.status === 'CONNECTING')
        && !controllers.current.has(id) && !reconnectingRunIds.has(id)
        && !terminalRunIds.current.has(id)
        // T-13：fresh attach 进行中/已接管时不让轮询竞争；失败回退时该标记会被清除。
        && !freshAttachActive.current.has(id)
        // 会话跟随流接管中的 Run 由 follow 自身重连/回退，不并发 replay 轮询。
        && !(followActiveRef.current && followedRunId === id);
    }).join(',');

  // 页面重载后 POST SSE 已不存在；持续读取账本回放，直到 Run 落入终态。
  useEffect(() => {
    if (!runningReplayIds) return;
    const activeSessionId = sessionRef.current;
    let stopped = false;
    let pending = false;
    const poll = async () => {
      // 页面隐藏时停止主动轮询；可见后下一轮继续，不取消 Run。
      if (pending || stopped || pageIsHidden()) return;
      pending = true;
      try {
        for (const runId of runningReplayIds.split(',')) {
          if (controllers.current.has(runId)) continue;
          const replay = await dataSource.getRunReplay(runId);
          if (stopped || sessionRef.current !== activeSessionId) return;
          applyReplay(replay);
        }
      } catch { /* 下一轮继续尝试；已显示的回放不受临时网络故障影响。 */ }
      finally { pending = false; }
    };
    const timer = window.setInterval(() => { void poll(); }, 2000);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [applyReplay, dataSource, runningReplayIds]);

  /** 重连失败或端点不支持续流：回退到 replay + 2s 轮询，不伪造实时输出。 */
  const recoverDisconnectedRun = useCallback(async (runId: string) => {
    freshAttachActive.current.delete(runId);
    llmBaselineRunIds.current.delete(runId);
    stopReconnecting(runId);
    try {
      const replay = await dataSource.getRunReplay(runId);
      applyReplay(replay);
      const terminal = isTerminalStatus(replay.run.status)
        || replay.events.some((event) => TERMINAL_EVENT_TYPES.has(event.eventType));
      if (terminal) terminalRunIds.current.add(runId);
      dispatchIfMounted({
        type: 'STREAM_STATE_CHANGED',
        state: terminal ? 'IDLE' : 'REPLAY_FALLBACK',
        message: terminal ? undefined : REPLAY_FALLBACK_COPY,
      });
    } catch {
      dispatchIfMounted({ type: 'STREAM_STATE_CHANGED', state: 'ERROR', message: RECOVERY_FAILED_COPY });
    }
  }, [applyReplay, dataSource, dispatchIfMounted, stopReconnecting]);

  /**
   * T-18 重连主流程。每次尝试先加载 replay 对齐 Run 摘要与事件，再带 replay 最后 eventId 接入；
   * 页面隐藏只登记待重连，不做新请求。5 次仍失败则回退 replay + 轮询。
   */
  useEffect(() => {
    const timers = reconnectTimers.current;
    const scheduleAttempt = (runId: string, attempt: number) => {
      if (terminalRunIds.current.has(runId)) return;
      reconnectAttempts.current.set(runId, attempt);
      if (attempt >= RECONNECT_BACKOFF_MS.length) {
        void recoverDisconnectedRun(runId);
        return;
      }
      clearReconnectTimer(runId);
      if (pageIsHidden()) {
        pendingReconnects.current.add(runId);
        return;
      }
      const timer = window.setTimeout(() => {
        reconnectTimers.current.delete(runId);
        void runAttempt(runId, attempt);
      }, RECONNECT_BACKOFF_MS[attempt]);
      reconnectTimers.current.set(runId, timer);
    };

    const runAttemptInner = async (runId: string, attempt: number, mode: 'reconnect' | 'fresh' = 'reconnect') => {
      if (terminalRunIds.current.has(runId)) {
        freshAttachActive.current.delete(runId);
        llmBaselineRunIds.current.delete(runId);
        stopReconnecting(runId);
        return;
      }
      if (pageIsHidden()) {
        reconnectAttempts.current.set(runId, attempt);
        pendingReconnects.current.add(runId);
        return;
      }
      reconnectAttempts.current.set(runId, attempt);
      let replay: RunReplay;
      try {
        replay = await dataSource.getRunReplay(runId);
      } catch {
        if (mode === 'fresh' && attempt === 0) {
          void recoverDisconnectedRun(runId);
          return;
        }
        scheduleAttempt(runId, attempt + 1);
        return;
      }
      if (terminalRunIds.current.has(runId)) {
        freshAttachActive.current.delete(runId);
        llmBaselineRunIds.current.delete(runId);
        stopReconnecting(runId);
        return;
      }
      // 会话已切换或被切换中断：不为旧会话继续重连。
      if (sessionRef.current !== replay.run.sessionId) {
        freshAttachTried.current.delete(runId);
        freshAttachActive.current.delete(runId);
        llmBaselineRunIds.current.delete(runId);
        stopReconnecting(runId);
        return;
      }
      applyReplay(replay);
      const replayTerminal = isTerminalStatus(replay.run.status)
        || replay.events.some((event) => TERMINAL_EVENT_TYPES.has(event.eventType));
      if (replayTerminal) {
        terminalRunIds.current.add(runId);
        freshAttachActive.current.delete(runId);
        llmBaselineRunIds.current.delete(runId);
        dispatchIfMounted({ type: 'STREAM_STATE_CHANGED', state: 'IDLE' });
        stopReconnecting(runId);
        return;
      }
      // 会话跟随流已接管该 Run：不并发建立 per-run 续流；follow 失败后由回退/轮询接管。
      if (followActiveRef.current && followRunIdRef.current === runId) {
        freshAttachActive.current.delete(runId);
        llmBaselineRunIds.current.delete(runId);
        stopReconnecting(runId);
        return;
      }
      if (!dataSource.attachRunEvents) {
        void recoverDisconnectedRun(runId);
        return;
      }
      // 续接连接接管该 Run：允许首个高 chunkIndex delta 建立新基线。
      llmBaselineRunIds.current.add(runId);
      // Last-Event-ID 只用 replay 排序后的持久化事件；live-only delta 不能作 cursor。
      const sorted = [...replay.events]
        .filter((event) => event.eventType !== 'LLM_STREAM_DELTA')
        .sort((left, right) => left.sequence - right.sequence);
      const cursor = sorted.at(-1)?.eventId ?? lastPersistedEventIdByRun.current.get(runId);
      const controller = new AbortController();
      controllers.current.get(runId)?.abort();
      controllers.current.set(runId, controller);
      let connected = false;
      try {
        await dataSource.attachRunEvents(runId, (event) => {
          if (!connected) {
            connected = true;
            reconnectAttempts.current.set(runId, 0);
            dispatchIfMounted({ type: 'STREAM_STATE_CHANGED', state: 'STREAMING', message: RECONNECTED_COPY });
          }
          handleRuntimeEvent(runId, event);
        }, { lastEventId: cursor, signal: controller.signal, run: replay.run }, (lastEventId) => {
          lastEventIdByRun.current.set(runId, lastEventId);
        });
      } catch (cause) {
        if (controller.signal.aborted || terminalRunIds.current.has(runId)) {
          freshAttachActive.current.delete(runId);
          llmBaselineRunIds.current.delete(runId);
          return;
        }
        // 404/无权限等不可重试错误直接回退，避免无意义退避。
        if (isAppError(cause) && !cause.retryable) {
          void recoverDisconnectedRun(runId);
          return;
        }
        // T-13：首次自动续接失败直接回退 replay 轮询，不进入 5 次退避。
        // 已连上后断开（connected=true）仍走既有重连退避。
        if (mode === 'fresh' && attempt === 0 && !connected) {
          void recoverDisconnectedRun(runId);
          return;
        }
        scheduleAttempt(runId, attempt + 1);
        return;
      } finally {
        if (controllers.current.get(runId) === controller) controllers.current.delete(runId);
      }
      if (terminalRunIds.current.has(runId)) {
        freshAttachActive.current.delete(runId);
        llmBaselineRunIds.current.delete(runId);
        stopReconnecting(runId);
        return;
      }
      // 首次续接没有收到任何帧就关闭：直接回退轮询；已连上后关闭才按失败退避。
      if (mode === 'fresh' && attempt === 0 && !connected) {
        void recoverDisconnectedRun(runId);
        return;
      }
      // 正常关闭但未收到终态：按一次失败继续退避。
      scheduleAttempt(runId, attempt + 1);
    };

    /**
     * P2-1：fresh attach 与 visibility reconnectNow 可能在 replay 读取期间并发触发。
     * 以 Run 为键占住 attach 在途窗口；重复触发直接返回，不再用同一 cursor 发第二次请求。
     */
    const runAttempt = async (runId: string, attempt: number, mode: 'reconnect' | 'fresh' = 'reconnect') => {
      if (attachInFlight.current.has(runId)) return;
      attachInFlight.current.add(runId);
      try {
        await runAttemptInner(runId, attempt, mode);
      } finally {
        attachInFlight.current.delete(runId);
      }
    };

    reconnectImpl.current = (runId: string) => {
      if (terminalRunIds.current.has(runId)) return;
      // 无续流端点：不做假重连，立即回退 replay + 轮询。
      if (!dataSource.attachRunEvents) {
        void recoverDisconnectedRun(runId);
        return;
      }
      reconnectAttempts.current.set(runId, 0);
      setReconnectMarker(runId, true);
      dispatchIfMounted({ type: 'STREAM_STATE_CHANGED', state: 'RECONNECTING', message: RECONNECTING_COPY });
      scheduleAttempt(runId, 0);
    };
    reconnectNow.current = (runId: string) => {
      if (controllers.current.has(runId) || terminalRunIds.current.has(runId)) return;
      void runAttempt(runId, reconnectAttempts.current.get(runId) ?? 0);
    };
    freshAttachRef.current = (runId: string) => {
      if (controllers.current.has(runId) || terminalRunIds.current.has(runId)) return false;
      if (followActiveRef.current && followRunIdRef.current === runId) return false;
      void runAttempt(runId, 0, 'fresh');
      return true;
    };
    return () => {
      reconnectImpl.current = () => undefined;
      reconnectNow.current = () => undefined;
      freshAttachRef.current = () => false;
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, [applyReplay, clearReconnectTimer, dataSource, dispatchIfMounted, handleRuntimeEvent, recoverDisconnectedRun,
    setReconnectMarker, stopReconnecting]);

  /**
   * 会话级跟随流：会话打开/切回发现活跃 Run、多标签回到前台、以及跟随自身断线重连。
   * 与 per-run 流通过 X-Run-Id 协调：同 Run 已有 per-run 控制则中止 follow，follow 接管时
   * per-run fresh attach 让路；事件统一经 handleRuntimeEvent 进入 reducer 做 eventId/sequence 去重。
   */
  useEffect(() => {
    const resetFollow = () => {
      followGenerationRef.current += 1;
      if (followTimerRef.current !== null) {
        window.clearTimeout(followTimerRef.current);
        followTimerRef.current = null;
      }
      followControllerRef.current?.abort();
      followControllerRef.current = null;
      followActiveRef.current = false;
      followRunIdRef.current = null;
      followCursorRef.current = undefined;
      followAttemptsRef.current = 0;
      followLiveRef.current = false;
      if (mounted.current) setFollowActiveRunId(null);
    };

    const scheduleRetry = (targetSessionId: string, generation: number) => {
      if (generation !== followGenerationRef.current) return;
      const attempt = followAttemptsRef.current;
      const targetRunId = followRunIdRef.current;
      if (attempt >= RECONNECT_BACKOFF_MS.length) {
        resetFollow();
        if (targetRunId) {
          const run = stateRef.current.runsById[targetRunId];
          if (!run || !isTerminalStatus(run.status)) void recoverDisconnectedRun(targetRunId);
        }
        return;
      }
      followAttemptsRef.current = attempt + 1;
      if (targetRunId && controllers.current.size === 0) {
        dispatchIfMounted({ type: 'STREAM_STATE_CHANGED', state: 'RECONNECTING', message: RECONNECTING_COPY });
      }
      followTimerRef.current = window.setTimeout(() => {
        followTimerRef.current = null;
        if (generation !== followGenerationRef.current) return;
        void runAttempt(targetSessionId, generation, true);
      }, RECONNECT_BACKOFF_MS[attempt]);
    };

    const runAttempt = async (targetSessionId: string, generation: number, isRetry: boolean) => {
      if (!dataSource.followSessionEvents || generation !== followGenerationRef.current) return;
      const controller = new AbortController();
      followControllerRef.current = controller;
      let supersededByRunStream = false;
      let terminalReceived = false;
      let receivedAny = false;
      let knownActiveRun = Object.values(stateRef.current.runsById)
        .some((run) => run.sessionId === targetSessionId && isActiveRunStatus(run.status)) || followLiveRef.current;
      let cursor = followCursorRef.current;

      // 跟随断线重连前先用 replay 对齐该 Run，避免 live 重编号 sequence 与已展示事件冲突。
      if (isRetry && followRunIdRef.current) {
        const targetRunId = followRunIdRef.current;
        try {
          const replay = await dataSource.getRunReplay(targetRunId);
          if (generation !== followGenerationRef.current || controller.signal.aborted) return;
          if (replay.run.sessionId !== targetSessionId) {
            resetFollow();
            return;
          }
          applyReplay(replay);
          const terminal = isTerminalStatus(replay.run.status)
            || replay.events.some((event) => TERMINAL_EVENT_TYPES.has(event.eventType));
          if (terminal) {
            terminalRunIds.current.add(targetRunId);
            resetFollow();
            return;
          }
          knownActiveRun = true;
          const sorted = [...replay.events]
            .filter((event) => event.eventType !== 'LLM_STREAM_DELTA')
            .sort((left, right) => left.sequence - right.sequence);
          cursor = sorted.at(-1)?.eventId ?? cursor;
        } catch {
          if (generation !== followGenerationRef.current || controller.signal.aborted) return;
          if (followControllerRef.current === controller) followControllerRef.current = null;
          // replay 对齐失败时不带着旧游标直接重连，避免重编号 sequence 与已展示事件冲突。
          scheduleRetry(targetSessionId, generation);
          return;
        }
      }

      try {
        await dataSource.followSessionEvents(targetSessionId, (event) => {
          if (generation !== followGenerationRef.current || controller.signal.aborted) return;
          if (sessionRef.current !== targetSessionId || event.sessionId !== targetSessionId) return;
          if (!followRunIdRef.current) {
            followRunIdRef.current = event.runId;
            if (mounted.current) setFollowActiveRunId(event.runId);
          }
          // 同 Run 的 per-run 流已接管时丢弃 follow 副本，避免重复/序列冲突。
          if (controllers.current.has(event.runId) || attachInFlight.current.has(event.runId)) return;
          if (!stateRef.current.runsById[event.runId]) {
            dispatchIfMounted({ type: 'RUN_DISCOVERED', run: followEventToRun(event) });
          }
          if (!receivedAny) {
            receivedAny = true;
            followAttemptsRef.current = 0;
            if (isRetry) {
              dispatchIfMounted({ type: 'STREAM_STATE_CHANGED', state: 'STREAMING', message: RECONNECTED_COPY });
            }
          }
          if (TERMINAL_EVENT_TYPES.has(event.eventType)) terminalReceived = true;
          if (!event.eventId.startsWith('history:')) followLiveRef.current = true;
          handleRuntimeEvent(event.runId, event);
        }, {
          lastEventId: cursor,
          signal: controller.signal,
          onTarget: (runId) => {
            if (generation !== followGenerationRef.current || controller.signal.aborted) return;
            if (controllers.current.has(runId) || attachInFlight.current.has(runId)) {
              supersededByRunStream = true;
              controller.abort();
              return;
            }
            followRunIdRef.current = runId;
            if (mounted.current) setFollowActiveRunId(runId);
          },
        }, (lastEventId) => {
          if (generation !== followGenerationRef.current) return;
          followCursorRef.current = lastEventId;
        });
      } catch (cause) {
        if (generation !== followGenerationRef.current) return;
        if (supersededByRunStream) { resetFollow(); return; }
        if (controller.signal.aborted) return;
        if (isAppError(cause) && (cause.status === 404 || !cause.retryable)) {
          // 404：会话无 Run/不可跟随；不当作权限错误或断线提示。
          resetFollow();
          return;
        }
        scheduleRetry(targetSessionId, generation);
        return;
      } finally {
        if (followControllerRef.current === controller) followControllerRef.current = null;
      }

      if (generation !== followGenerationRef.current) return;
      if (supersededByRunStream) { resetFollow(); return; }
      if (controller.signal.aborted) return;
      if (terminalReceived) { resetFollow(); return; }
      const targetRunId = followRunIdRef.current;
      if (!targetRunId) { resetFollow(); return; }
      const run = stateRef.current.runsById[targetRunId];
      if (run && isTerminalStatus(run.status)) { resetFollow(); return; }
      // replay-only（无活跃 Run）正常关闭不算断线；只有确认过活跃/实时帧才重试。
      if (!knownActiveRun && !followLiveRef.current) { resetFollow(); return; }
      scheduleRetry(targetSessionId, generation);
    };

    startSessionFollowRef.current = () => {
      if (!dataSource.followSessionEvents || !sessionId) return;
      if (followActiveRef.current) return;
      followActiveRef.current = true;
      followRunIdRef.current = null;
      followCursorRef.current = undefined;
      followAttemptsRef.current = 0;
      followLiveRef.current = false;
      if (mounted.current) setFollowActiveRunId(null);
      const generation = followGenerationRef.current + 1;
      followGenerationRef.current = generation;
      void runAttempt(sessionId, generation, false);
    };

    return () => {
      resetFollow();
      startSessionFollowRef.current = () => undefined;
    };
  }, [applyReplay, dataSource, dispatchIfMounted, handleRuntimeEvent, recoverDisconnectedRun, sessionId]);

  // 页面可见：立即重试所有待重连 Run（每次尝试内部会先 replay 对齐），并检查会话级活跃 Run。
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      const pendingRunIds = new Set([
        ...pendingReconnects.current,
        ...reconnectingRunIdsRef.current,
      ]);
      pendingReconnects.current.clear();
      pendingRunIds.forEach((runId) => {
        clearReconnectTimer(runId);
        reconnectNow.current(runId);
      });
      // 多标签/切回前台：重新走会话跟随以发现其它标签启动的活跃 Run。
      startSessionFollowRef.current();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [clearReconnectTimer]);

  const subscribe = useCallback((runId: string) => {
    controllers.current.get(runId)?.abort();
    const controller = new AbortController();
    controllers.current.set(runId, controller);
    terminalRunIds.current.delete(runId);
    dispatchIfMounted({ type: 'STREAM_STATE_CHANGED', state: 'CONNECTING' });
    void dataSource.subscribeRunEvents(runId, (event: RuntimeEvent) => {
      handleRuntimeEvent(runId, event);
    }, controller.signal, (lastEventId) => {
      lastEventIdByRun.current.set(runId, lastEventId);
    }).catch(() => {
      if (controller.signal.aborted || terminalRunIds.current.has(runId)) return;
      reconnectImpl.current(runId);
    }).finally(() => {
      if (controllers.current.get(runId) === controller) controllers.current.delete(runId);
    });
  }, [dataSource, dispatchIfMounted, handleRuntimeEvent]);

  const startRun = useCallback(async (command: StartRunCommand): Promise<StartRunResult> => {
    let targetSessionId = command.sessionId;
    try {
      // 首页或未绑定会话时直接发送：先落一条会话，再开始运行。
      if (!targetSessionId) {
        applyRunPage(emptyRunPage);
        const ensured = await ensureSessionForRun?.();
        if (!ensured?.session) {
          throw ensured?.error instanceof Error ? ensured.error : new Error('无法创建新的会话，请检查网络后重试。');
        }
        targetSessionId = ensured.session.sessionId;
        sessionRef.current = targetSessionId;
        dispatchIfMounted({ type: 'SESSION_SELECTED', sessionId: targetSessionId });
      }
      sessionRef.current = targetSessionId;
      const run = await dataSource.startRun({ ...command, sessionId: targetSessionId });
      dispatchIfMounted({ type: 'RUN_CREATED', run });
      // live Run 正文由 SSE 直接装配，不需要再水合。
      setRunHydration(run.runId, 'ready');
      // T-20261212-137：只有服务端 2xx（已建立 SSE）后才隐藏旧轮；事件到达时再幂等收敛。
      if (command.supersedesRunId) {
        dispatchIfMounted({
          type: 'RUNS_SUPERSEDED',
          runIds: [command.supersedesRunId],
          mode: command.supersedeMode,
          supersededByRunId: run.runId,
          supersededAt: new Date().toISOString(),
        });
      }
      // 会话列表由 onRunStarted 立即刷新；Run 列表标记失效，下次显式刷新时取新摘要。
      void queryClient.invalidateQueries({ queryKey: queryKeys.sessions.all, refetchType: 'none' });
      void queryClient.invalidateQueries({ queryKey: queryKeys.runs.bySession(targetSessionId) });
      onRunStarted?.();
      subscribe(run.runId);
      return { ok: true, sessionId: targetSessionId, runId: run.runId };
    } catch (cause) {
      // T-20261212-137：409 RUN_ALREADY_SUPERSEDED 是服务端对“旧轮已被替代”的权威确认；
      // 默认历史重拉是合并式的，不会移除本地已有 Run，因此这里显式标记隐藏。
      if (command.supersedesRunId && isAppError(cause) && cause.code === 'RUN_ALREADY_SUPERSEDED') {
        dispatchIfMounted({
          type: 'RUNS_SUPERSEDED',
          runIds: [command.supersedesRunId],
          mode: command.supersedeMode,
          supersededAt: new Date().toISOString(),
        });
      }
      const conflict = runInProgressDetails(cause);
      dispatchIfMounted({ type: 'STREAM_STATE_CHANGED', state: 'ERROR', message: conflict
        ? RUN_IN_PROGRESS_MESSAGE
        : cause instanceof Error ? cause.message : '无法创建新的 Run，请检查输入后重试。' });
      return {
        ok: false,
        sessionId: targetSessionId || undefined,
        ...(conflict ? { conflict } : {}),
        error: cause,
      };
    }
  }, [applyRunPage, dataSource, dispatchIfMounted, ensureSessionForRun, onRunStarted, queryClient, setRunHydration, subscribe]);

  const completeDesktopControl = useCallback(async (controlId: string) => {
    if (!dataSource.completeDesktopControl || !dataSource.resumeDesktopControl) return false;
    const sessionId = sessionRef.current;
    try {
      const control = await dataSource.completeDesktopControl(sessionId, controlId);
      setDesktopControls((current) => [...current.filter((item) => item.controlId !== controlId), control]);
      if (!control.resumeRequestId) throw new Error('服务端未返回续跑标识');
      const source = state.runsById[control.sourceRunId];
      if (!source) throw new Error('无法定位源 Run');
      const run = await dataSource.resumeDesktopControl(sessionId, control.resumeRequestId, source.agentId);
      dispatchIfMounted({ type: 'RUN_CREATED', run });
      setRunHydration(run.runId, 'ready');
      void queryClient.invalidateQueries({ queryKey: queryKeys.sessions.all, refetchType: 'none' });
      void queryClient.invalidateQueries({ queryKey: queryKeys.runs.bySession(sessionId) });
      subscribe(run.runId);
      return true;
    } catch (cause) {
      dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `desktop-${Date.now()}`,
        message: cause instanceof Error ? cause.message : '桌面续跑失败' } });
      return false;
    }
  }, [dataSource, dispatchIfMounted, queryClient, setRunHydration, state.runsById, subscribe]);

  /**
   * T-09/KI-HITL-002：answer 与 resume 分两段记账。
   * answer 200 后立即保存 ANSWERED + resumeRequestId；resume 失败时不得再声称“回答没有提交成功”，
   * 改由已答标记展示“回答已保存、运行未继续”并只重试 resume。
   */
  const answerUserInput = useCallback(async (target: UserInputAnswerTarget, answer: UserInputAnswerCommand): Promise<AnswerUserInputOutcome> => {
    const { sessionId: targetSessionId, runId, requestId } = target;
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
      const ack = await dataSource.answerUserInput(targetSessionId, requestId, answer);
      // answer 已落账：先保存回答事实，后续 resume 失败也不会回退成“未提交”。
      // T-179：并发重新水合源 Run；不 await，避免 replay 慢拖住回答/续跑反馈。
      void rehydrateAnsweredRun(runId);
      const answeredAt = new Date().toISOString();
      if (mounted.current) {
        setUserInputsByRequestId((current) => {
          const existing = current[requestId];
          // T-88：续跑失败时仍要能显示逐题摘要，因此保留 questions 并保存本次 answers。
          const details = existing as (UserInputRequest & {
            questions?: UserInputQuestion[];
            answers?: UserInputAnswerItem[];
          }) | undefined;
          const nextRequest: UserInputRequest & {
            questions?: UserInputQuestion[];
            answers?: UserInputAnswerItem[];
          } = {
            requestId,
            runId,
            sessionId: targetSessionId,
            kind: existing?.kind ?? 'QUESTION',
            question: existing?.question ?? '',
            allowFreeText: existing?.allowFreeText ?? true,
            status: 'ANSWERED',
            resumeRequestId: ack.resumeRequestId,
            ...(existing?.options ? { options: existing.options } : {}),
            ...(details?.questions ? { questions: details.questions } : {}),
            ...(answer.answers ? { answers: answer.answers } : {}),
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
        const run = await dataSource.resumeUserInput(targetSessionId, ack.resumeRequestId, state.runsById[runId]?.agentId);
        if (mounted.current) {
          setUserInputsByRequestId((current) => {
            const existing = current[requestId];
            if (!existing) return current;
            return { ...current, [requestId]: { ...existing, resumeRunId: run.runId } };
          });
          dispatchIfMounted({ type: 'RUN_CREATED', run });
          setRunHydration(run.runId, 'ready');
          void queryClient.invalidateQueries({ queryKey: queryKeys.sessions.all, refetchType: 'none' });
          void queryClient.invalidateQueries({ queryKey: queryKeys.runs.bySession(targetSessionId) });
          subscribe(run.runId);
          onRunStarted?.();
        }
        return { ok: true, answerSaved: true, resumeRequestId: ack.resumeRequestId };
      } catch (error) {
        if (mounted.current) {
          setAnswerErrorsByRequestId((current) => ({ ...current, [requestId]: error }));
          // 409/404 说明问题或续跑状态已变化：以服务端查询为准，不保留可回答表单。
          if (isAppError(error) && (error.status === 409 || error.status === 404)) void refreshUserInputs(runId);
          // 续跑可能已在服务端创建新 Run；刷新列表让活跃 Run 能被回补跟踪。
          void refreshRuns(targetSessionId);
        }
        return { ok: false, answerSaved: true, resumeRequestId: ack.resumeRequestId, error };
      }
    } catch (error) {
      if (mounted.current) {
        setAnswerErrorsByRequestId((current) => ({ ...current, [requestId]: error }));
        // 409/404 说明问题状态已变化：以服务端查询为准，不继续展示可提交表单。
        if (isAppError(error) && (error.status === 409 || error.status === 404)) void refreshUserInputs(runId);
        // 续跑可能已在服务端创建新 Run；刷新列表让活跃 Run 能被回补跟踪。
        void refreshRuns(targetSessionId);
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
  }, [dataSource, dispatchIfMounted, onRunStarted, queryClient, refreshRuns, refreshUserInputs, rehydrateAnsweredRun,
    setRunHydration, state.runsById, subscribe, userInputsByRequestId]);

  /** answer 已成功但 resume 未完成：只重试续跑，绝不再发 answer。 */
  const resumeAnsweredUserInput = useCallback(async (target: UserInputAnswerTarget): Promise<AnswerUserInputOutcome> => {
    const { sessionId: targetSessionId, runId, requestId } = target;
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
      const run = await dataSource.resumeUserInput(targetSessionId, existing.resumeRequestId, state.runsById[runId]?.agentId);
      if (mounted.current) {
        setUserInputsByRequestId((current) => {
          const currentRequest = current[requestId];
          if (!currentRequest) return current;
          return { ...current, [requestId]: { ...currentRequest, resumeRunId: run.runId } };
        });
        setLastAnsweredRequestId(requestId);
        dispatchIfMounted({ type: 'RUN_CREATED', run });
        setRunHydration(run.runId, 'ready');
        void queryClient.invalidateQueries({ queryKey: queryKeys.sessions.all, refetchType: 'none' });
        void queryClient.invalidateQueries({ queryKey: queryKeys.runs.bySession(targetSessionId) });
        subscribe(run.runId);
        onRunStarted?.();
      }
      // T-179：回答早已落账；续跑成功后再补一次源 Run 水合，覆盖首次 rehydrate 失败的情况。
      void rehydrateAnsweredRun(runId);
      return { ok: true, answerSaved: true, resumeRequestId: existing.resumeRequestId };
    } catch (error) {
      if (mounted.current) {
        setAnswerErrorsByRequestId((current) => ({ ...current, [requestId]: error }));
        // 409/404 时以服务端 Run/问题状态为准，避免继续展示无效的续跑入口。
        if (isAppError(error) && (error.status === 409 || error.status === 404)) void refreshUserInputs(runId);
        void refreshRuns(targetSessionId);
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
  }, [dataSource, dispatchIfMounted, onRunStarted, queryClient, refreshRuns, refreshUserInputs, rehydrateAnsweredRun,
    setRunHydration, state.runsById, subscribe, userInputsByRequestId]);

  const loadReplay = useCallback(async (runId: string) => {
    try {
      const replay = await dataSource.getRunReplay(runId);
      applyReplay(replay);
      maybeFreshAttach(replay);
      return replay;
    } catch {
      dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `replay-${Date.now()}`, runId, message: '无法加载该 Run 的历史回放。' } });
      return undefined;
    }
  }, [applyReplay, dataSource, dispatchIfMounted, maybeFreshAttach]);

  /**
   * T-154：按需水合单个 Run 正文。
   * - 已 ready 直接返回，重复跳转/进入窗口不重复请求；
   * - 同 runId 在途复用同一 Promise，避免请求风暴；
   * - 失败置 error 并允许再次调用重试；会话切换会 abort 旧请求。
   */
  const hydrateTurn = useCallback(async (runId: string): Promise<boolean> => {
    if (!runId) return false;
    if (turnHydrationRef.current[runId] === 'ready') return true;
    const inFlight = hydrationPromises.current.get(runId);
    if (inFlight) return inFlight;
    const controller = new AbortController();
    hydrationControllers.current.set(runId, controller);
    setRunHydration(runId, 'loading');
    const promise = (async () => {
      try {
        const replay = await dataSource.getRunReplay(runId);
        if (controller.signal.aborted || !mounted.current) return false;
        if (replay.run.sessionId !== sessionRef.current) return false;
        applyReplay(replay);
        maybeFreshAttach(replay);
        return true;
      } catch {
        if (!controller.signal.aborted && mounted.current) setRunHydration(runId, 'error');
        return false;
      } finally {
        hydrationPromises.current.delete(runId);
        hydrationControllers.current.delete(runId);
      }
    })();
    hydrationPromises.current.set(runId, promise);
    return promise;
  }, [applyReplay, dataSource, maybeFreshAttach, setRunHydration]);

  useEffect(() => { hydrateTurnRef.current = hydrateTurn; }, [hydrateTurn]);

  /**
   * T-154：切会话先清空水合与摘要态；摘要请求由 SessionProvider 统一发起，
   * 经 bridge 交给本 Provider 装配骨架和最近 8 个 Run，避免双请求。
   */
  useEffect(() => {
    resetRunHydration();
    sessionTurnSummaryStateRef.current = 'IDLE';
    setSessionTurnSummaryState('IDLE');
    setSessionSummaryTitle(undefined);
  }, [resetRunHydration, sessionId]);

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
      // 停止受理后列表摘要可能变化；终态事件到达时会再次失效。
      void queryClient.invalidateQueries({ queryKey: queryKeys.sessions.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.runs.bySession(state.runsById[runId]?.sessionId ?? sessionRef.current), refetchType: 'none' });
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
          // 服务端已无活跃取消令牌：以权威回放刷新真实终态，错误块才可能显示“已完成/已取消”。
          void loadReplay(runId);
        }
        dispatchIfMounted({ type: 'ISSUE_REPORTED', issue: { id: `cancel-${Date.now()}`, runId,
          message: error instanceof Error ? error.message : '停止请求失败，请稍后重试。' } });
      }
      return { ok: false, accepted: false, error };
    }
  }, [dataSource, dispatchIfMounted, loadReplay, queryClient, state.runsById]);

  /**
   * T-20261212-137：REVERT 可能没有 live SSE。以 POST 响应为权威先隐藏被回退 Run，
   * 会话历史重拉由调用方完成；失败原样抛 AppError，由页面映射文案。
   */
  const revertRun = useCallback(async (runId: string, reason?: string): Promise<RevertRunResult> => {
    const targetSessionId = state.runsById[runId]?.sessionId ?? sessionRef.current;
    const result = await dataSource.revertRun(runId, reason);
    dispatchIfMounted({
      type: 'RUNS_SUPERSEDED',
      runIds: result.revertedRunIds.length > 0 ? result.revertedRunIds : [runId],
      mode: 'REVERT',
      supersededAt: new Date().toISOString(),
    });
    void queryClient.invalidateQueries({ queryKey: queryKeys.runs.bySession(targetSessionId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.sessions.all, refetchType: 'none' });
    return result;
  }, [dataSource, dispatchIfMounted, queryClient, state.runsById]);

  /**
   * T-20261210-86：只代理注入口，不改 Run 状态机/停止语义。
   * 404 时沿用现有回放对账刷新当前 Run；拒绝结果（new_run 等）原样返回给输入区映射。
   */
  const injectRun = useCallback(async (runId: string, text: string): Promise<InjectRunResult> => {
    const injectable = dataSource as RuntimeDataSource & {
      injectRun?: (id: string, content: string) => Promise<InjectRunResult>;
    };
    if (!injectable.injectRun) {
      throw new AppError({
        status: 0, code: 'FEATURE_UNAVAILABLE', message: '当前数据源不支持加入指导，请刷新后重试。', retryable: false,
      });
    }
    try {
      return await injectable.injectRun(runId, text);
    } catch (error) {
      // 404：Run 已结束/不存在，用权威回放对齐状态；不伪造终态。
      if (isAppError(error) && (error.status === 404 || error.code === 'NOT_FOUND')) void loadReplay(runId);
      throw error;
    }
  }, [dataSource, loadReplay]);

  const resolveRun = useCallback(async (runId: string, targetSessionId: string): Promise<RunResolution> => {
    try {
      const replay = await dataSource.getRunReplay(runId);
      // 其他会话的 Run 不注入当前会话状态，避免串会话展示。
      if (replay.run.sessionId !== targetSessionId) return 'MISSING';
      applyReplay(replay);
      maybeFreshAttach(replay);
      return 'FOUND';
    } catch (cause) {
      return isSessionMissing(cause) ? 'MISSING' : 'ERROR';
    }
  }, [applyReplay, dataSource, maybeFreshAttach]);

  const value = useMemo<RunStreamContextValue>(() => ({
    state,
    refreshAgents,
    refreshRuns,
    loadReplay,
    resolveRun,
    selectRun: (runId) => dispatchIfMounted({ type: 'RUN_SELECTED', runId }),
    startRun,
    cancelRun,
    revertRun,
    injectRun,
    cancellingRunIds,
    unstoppableRunIds,
    cancelErrors,
    reconnectingRunIds,
    turnHydration,
    sessionTurnSummaryState,
    sessionSummaryTitle,
    hydrateTurn,
    runsHasMore: runPage.sessionId === sessionId && runPage.hasMore,
    runsLoadingEarlier: runPage.sessionId === sessionId && runPage.loading,
    loadEarlierRuns,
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
  }), [state, refreshAgents, refreshRuns, loadReplay, resolveRun, startRun, cancelRun, revertRun, injectRun, cancellingRunIds,
    unstoppableRunIds, cancelErrors, reconnectingRunIds, turnHydration, sessionTurnSummaryState, sessionSummaryTitle,
    hydrateTurn, runPage, sessionId, loadEarlierRuns, desktopControls, completeDesktopControl,
    userInputsByRequestId, userInputQueryByRunId, answeringRequestIds, answerErrorsByRequestId, lastAnsweredRequestId,
    refreshUserInputs, answerUserInput, resumeAnsweredUserInput, dispatchIfMounted]);

  return <RunStreamContext.Provider value={value}>{children}</RunStreamContext.Provider>;
}

export function useRunStreamContext(): RunStreamContextValue {
  const context = useContext(RunStreamContext);
  if (!context) throw new Error('useRunStreamContext 必须在 RunStreamProvider 中使用。');
  return context;
}
