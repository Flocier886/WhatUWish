import type { AgentSummary, CancelRunResult, ConversationSnapshot, DeleteSessionResult, DesktopControlPayload, RevertRunResult, RunReplay, RunSummary, RuntimeEvent, SessionPage, SessionSummary, StartRunCommand, UserInputOption, UserInputRequest } from '@/domain/runtime/types';

/** T-20261210-88：多题提问的规范化题目（后端 questions；旧单题响应没有该字段）。 */
export interface UserInputQuestion {
  id: string;
  header?: string;
  question: string;
  options: UserInputOption[];
  multiSelect: boolean;
  allowOther: boolean;
}

/** 单题回答；多选 optionIds ≥1，单选恰好 1，text 为“其他/自由文本”。 */
export interface UserInputAnswerItem {
  questionId: string;
  optionIds?: string[];
  text?: string;
}

/** T-09 HITL / T-88：旧 optionId+text 与多题 answers 二选一；单题仍可走旧 payload。 */
export interface UserInputAnswerCommand {
  optionId?: string;
  text?: string;
  answers?: UserInputAnswerItem[];
}

export interface UserInputAnswerAck {
  requestId: string;
  status: 'ANSWERED';
  resumeRequestId: string;
}

/** T-03 会话列表查询；q/archived 仅在 sessionLifecycle 能力开启时有意义。 */
export interface ListSessionsOptions {
  q?: string;
  archived?: boolean;
  after?: string;
  limit?: number;
}

/** PATCH 会话：三个字段都可选，但调用方必须至少给出一个。 */
export interface SessionUpdatePatch {
  title?: string;
  pinned?: boolean;
  archived?: boolean;
}

/** 续流接入参数；`Last-Event-ID` 只接受已持久化 replay 表示的 eventId。 */
export interface RunEventAttachOptions {
  lastEventId?: string;
  signal: AbortSignal;
  /**
   * 续流帧的身份校验基准。调用方必须先加载 replay 对齐 Run 摘要，
   * 再把 replay.run 传进来；缺失时数据源拒绝接入，避免消费无归属的事件。
   */
  run?: RunSummary;
}

/** SSE 帧 `id:` 游标回调；帧没有 id 时回退为事件自身 eventId。 */
export type RunEventCursorHandler = (lastEventId: string) => void;

/** 会话级跟随流接入参数；lastEventId 可为 `history:<runId>:...` 或数字会话 seq。 */
export interface SessionFollowOptions {
  signal: AbortSignal;
  lastEventId?: string;
  /** 收到响应头 `X-Run-Id` 时回调，供调用方协调同 Run 的 per-run 流。 */
  onTarget?: (runId: string) => void;
}

export interface RuntimeDataSource {
  listSessions(options?: ListSessionsOptions): Promise<SessionPage>;
  createSession(): Promise<SessionSummary>;
  updateSession(sessionId: string, patch: SessionUpdatePatch): Promise<SessionSummary>;
  deleteSession(sessionId: string): Promise<DeleteSessionResult>;
  getConversation(sessionId: string, after?: string, limit?: number): Promise<ConversationSnapshot>;
  listAgents(): Promise<AgentSummary[]>;
  startRun(command: StartRunCommand): Promise<RunSummary>;
  cancelRun(runId: string): Promise<CancelRunResult>;
  /**
   * T-20261212-137：回退到指定轮，服务端标记该轮及其后所有轮为已替代。
   * 返回权威的 revertedRunIds/count；实时 RUN_SUPERSEDED 可能缺失，调用方必须重拉历史。
   */
  revertRun(runId: string, reason?: string): Promise<RevertRunResult>;
  subscribeRunEvents(
    runId: string,
    listener: (event: RuntimeEvent) => void,
    signal: AbortSignal,
    onCursor?: RunEventCursorHandler,
  ): Promise<void>;
  /** T-18 续流：GET /api/v1/runtime-events/runs/{runId}/events；可用时优先于 replay 轮询。 */
  attachRunEvents?(
    runId: string,
    listener: (event: RuntimeEvent) => void,
    options: RunEventAttachOptions,
    onCursor?: RunEventCursorHandler,
  ): Promise<void>;
  /**
   * 会话级跟随：GET /api/v1/runtime-events/sessions/{sessionId}/events（SSE，不创建 Run）。
   * 响应头 `X-Run-Id` 标明当前跟随的 Run；无活跃 Run 时服务端回放最近 Run 后关闭。
   */
  followSessionEvents?(
    sessionId: string,
    listener: (event: RuntimeEvent) => void,
    options: SessionFollowOptions,
    onCursor?: RunEventCursorHandler,
  ): Promise<void>;
  listRuns(sessionId: string): Promise<RunSummary[]>;
  getRunReplay(runId: string): Promise<RunReplay>;
  listDesktopControls?(sessionId: string): Promise<DesktopControlPayload[]>;
  completeDesktopControl?(sessionId: string, controlId: string): Promise<DesktopControlPayload>;
  resumeDesktopControl?(sessionId: string, resumeRequestId: string, agentId: string): Promise<RunSummary>;
  /** T-09 HITL：查询 Run 的问题、回答并续跑；Demo/Fake source 可不实现。 */
  listUserInputs?(runId: string): Promise<UserInputRequest[]>;
  /** T-116：会话级待答问题；补上首屏分页/回放裁剪遗漏的等待 Run。 */
  listPendingUserInputs?(sessionId: string): Promise<UserInputRequest[]>;
  answerUserInput?(sessionId: string, requestId: string, answer: UserInputAnswerCommand): Promise<UserInputAnswerAck>;
  resumeUserInput?(sessionId: string, resumeRequestId: string, agentId?: string): Promise<RunSummary>;
}
