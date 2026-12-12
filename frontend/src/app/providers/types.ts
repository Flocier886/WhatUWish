import type { DeleteSessionResult, DesktopControlPayload, RunReplay, RuntimeConsoleState, SessionSummary, StartRunCommand, UserInputRequest } from '@/domain/runtime/types';
import type { SessionUpdatePatch, UserInputAnswerCommand } from '@/gateways/RuntimeDataSource';
import type { AppErrorDetails } from '@/gateways/app-error';

export type SessionViewState = 'IDLE' | 'LOADING' | 'READY' | 'NOT_FOUND' | 'ERROR';

export interface StartRunResult {
  ok: boolean;
  sessionId?: string;
  runId?: string;
  /** 409 RUN_IN_PROGRESS：服务端给出的已有活跃 Run 身份；缺失时按普通发送失败处理。 */
  conflict?: AppErrorDetails;
  /** 原始 AppError；替代失败需要按 code 区分 409/422，不得吞成通用错误。 */
  error?: unknown;
  /** 发送失败的可读文案；输入区优先展示它而不是通用兜底。 */
  message?: string;
}

/** 输入区发送结果；兼容既有只返回 boolean 的调用方。 */
export type SendRunOutcome = boolean | StartRunResult | void;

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

/**
 * 旧 `useRuntimeContext()` 的兼容契约。
 * 字段与拆分前逐项一致；新代码应优先消费四个子 Provider 的 hooks。
 */
export interface RuntimeContextValue {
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
  sessionsLoading: boolean;
  sessionsError: boolean;
  sessionArchivedView: boolean;
  sessionLifecycleEnabled: boolean;
  searchSessions(query: string): Promise<void>;
  setSessionArchivedView(archived: boolean): Promise<void>;
  /** 统一列表重试入口：同时刷新默认列表与当前筛选列表。 */
  refreshSessions(): Promise<void>;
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
