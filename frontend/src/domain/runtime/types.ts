import type { ArtifactViewV1 } from './artifact-view';

export type AgentAvailability = 'AVAILABLE' | 'UNAVAILABLE';
export type RunStatus = 'QUEUED' | 'CONNECTING' | 'RUNNING' | 'WAITING_USER_INPUT' | 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'DISCONNECTED';

export type RuntimeEventType =
  | 'RUN_STARTED'
  | 'INPUT_FILE'
  | 'RUN_STATUS'
  | 'LLM_RESPONSE'
  | 'LLM_REASONING'
  | 'LLM_STREAM_DELTA'
  /** T-155/T-156：工具参数 live-only 增量；不落账本、不进 replay。 */
  | 'TOOL_ARGS_DELTA'
  | 'CONTEXT_USAGE'
  | 'LLM_RETRY'
  | 'LLM_FAILED'
  | 'TOOL_STARTED'
  | 'TOOL_PROGRESS'
  | 'REPORT_CONTENT_DELTA'
  | 'TOOL_RESULT'
  | 'ARTIFACT_CREATED'
  | 'DESKTOP_CONTROL'
  | 'RUN_WAITING_USER_INPUT'
  | 'RUN_COMPLETED'
  | 'RUN_FAILED'
  | 'RUN_CANCELLED'
  /** T-20261212-137：durable non-terminal 回合替代事实；不影响 SSE 终态。 */
  | 'RUN_SUPERSEDED';

/** 回合替代模式；未知值由 reducer 安全降级为“仅隐藏”。 */
export type SupersedeMode = 'EDIT' | 'REGENERATE' | 'REVERT';

export interface AgentSummary {
  agentId: string;
  name: string;
  description?: string;
  availability: AgentAvailability;
}

export interface SessionSummary {
  sessionId: string;
  title: string;
  updatedAt: string;
  runCount: number;
  /** 会话内可见输出产物数（与产物库同口径）；旧后端缺失时保持 undefined。 */
  artifactCount?: number;
  messageCount?: number;
  /** T-03 会话生命周期；旧后端不返回时视为 false。 */
  pinned?: boolean;
  archived?: boolean;
  status?: string;
  latestSummaryText?: string;
  /** 仅前端壳会话：尚未落账（服务端列表未返回），不提供生命周期操作。 */
  localOnly?: boolean;
}

/** 会话列表的一页；nextCursor 对客户端不透明。 */
export interface SessionPage {
  sessions: SessionSummary[];
  nextCursor?: string;
  hasMore: boolean;
  /** T-03 能力声明；false 时隐藏改名/置顶/归档/删除与搜索。 */
  capabilities?: { sessionLifecycle: boolean };
}

/** DELETE 会话的影响计数；deleted=false 表示重复删除的幂等返回。 */
export interface DeleteSessionResult {
  sessionId: string;
  deleted: boolean;
  runCount: number;
  fileCount: number;
  artifactCount: number;
}

export type ConversationMessageKind = 'USER' | 'AGENT' | 'ACTIVITY' | 'SYSTEM' | 'ERROR';
export type ConversationMessageStatus = 'PENDING' | 'STREAMING' | 'COMPLETED' | 'FAILED' | 'HISTORICAL';

export interface ConversationActivity {
  activityId: string;
  kind: 'THINKING' | 'TOOL' | 'ARTIFACT' | 'STATUS';
  label: string;
  summary: string;
  detail?: string;
  state: 'RUNNING' | 'SUCCEEDED' | 'FAILED';
}

export interface ConversationMessage {
  messageId: string;
  sessionId: string;
  runId?: string;
  kind: ConversationMessageKind;
  status: ConversationMessageStatus;
  content: string;
  createdAt: string;
  activities?: ConversationActivity[];
}

export interface RunError {
  code?: string;
  message: string;
}

/**
 * T-20261212-153/154：会话 Run 摘要（不含 events）。
 * 后端只提供账本原样摘要；助手预览由前端 sanitize + 截断。
 */
export interface SessionRunSummary {
  runId: string;
  sessionId: string;
  requestId: string;
  agentId: string;
  task: string;
  status: RunStatus;
  /** 未知 status 的原样值；仅用于文案兜底。 */
  statusRaw?: string;
  startedAt?: string;
  finishedAt?: string;
  summary?: string;
  error?: RunError | null;
  isSuperseded?: boolean;
  supersededByRunId?: string;
}

/**
 * T-154：逐 Run 正文装配状态。
 * summary=只有摘要；loading=按需水合中；ready=事件已装配；error=水合失败可重试。
 */
export type RunHydrationState = 'summary' | 'loading' | 'ready' | 'error';

/** 摘要分页；session 仅在首屏返回，旧/精简后端可缺省。 */
export interface SessionRunSummaryPage {
  session?: SessionSummary;
  runs: SessionRunSummary[];
  nextCursor?: string;
  hasMore: boolean;
}

export interface RunSummary {
  runId: string;
  sessionId: string;
  requestId: string;
  agentId: string;
  task: string;
  status: RunStatus;
  /** T-154：未知 status 的原样值；仅用于文案兜底，不参与状态机判断。 */
  statusRaw?: string;
  startedAt?: string;
  finishedAt?: string;
  summary?: string;
  error?: RunError;
  isHistorical?: boolean;
  dataIncomplete?: boolean;
  /** S2b：最后一次有实测的上下文占用；旧回放缺失时为 undefined。 */
  contextUsage?: ContextUsage | null;
  /** S2b：仅回放 DTO 提供；无调用数据时为 undefined/null。 */
  tokenSummary?: RunTokenSummary | null;
  /** S2b：仅 live 可见的重试瞬态；刷新/回放后消失。 */
  llmRetry?: LlmRetryPayload | null;
  /**
   * T-20261212-137：服务端已确认该轮被替代/回退。
   * 前端只标记隐藏，不物理删除账本或事件；默认会话历史由服务端过滤。
   */
  isSuperseded?: boolean;
  supersededByRunId?: string;
  supersedeMode?: SupersedeMode;
  supersededAt?: string;
}

export interface ArtifactPreviewDescriptor {
  kind: string;
  schemaVersion: string;
}

export interface InputFilePayload {
  fileId: string;
  name: string;
  mimeType: string;
  size: number;
  order: number;
  status: 'AVAILABLE' | 'UNAVAILABLE';
}

export type {
  ArtifactPreviewUnavailable, ArtifactVersionViewV1, ArtifactViewAccessV1, ArtifactViewPreviewV1,
  ArtifactViewProvenanceV1, ArtifactViewV1,
} from './artifact-view';

export interface ArtifactReference {
  artifactId: string;
  runId?: string;
  reference: string;
  name: string;
  artifactType: string;
  mimeType?: string;
  size?: number;
  summary?: string;
  visibility: 'VISIBLE' | 'RESTRICTED';
  sourceToolInvocationId?: string;
  sourceStage?: string;
  accessState?: 'AVAILABLE' | 'UNAVAILABLE' | 'FORBIDDEN' | 'NOT_FOUND';
  previewSupported?: boolean;
  downloadSupported?: boolean;
  preview?: ArtifactPreviewDescriptor;
  /**
   * T-05 ArtifactViewV1；由 event-reducer 白名单清洗后注入。
   * T-309 D179：类型已下沉到 domain/runtime/artifact-view，不再用 unknown 过渡。
   */
  view?: ArtifactViewV1;
}

export interface RunStartedPayload { status: RunStatus; task: string }
export interface RunStatusPayload { status: RunStatus; message?: string }
export interface LlmResponsePayload {
  llmInvocationId: string;
  stepNo?: number;
  model?: string;
  scene?: string;
  text: string;
  /** T-07：该轮工具调用数；0 表示终答轮，主对话不得再把它当过程段落展示。 */
  toolCallCount?: number;
  /** T-157：仅 LLM_REASONING 提供；live=实测、replay=latencyMs，缺失/负值为 null。 */
  durationMs?: number | null;
}
/** T-07：reasoning 是独立终态事件，payload 与 LLM_RESPONSE 同形，scene=llm_reasoning。 */
export type LlmReasoningPayload = LlmResponsePayload;
/** T-11 live-only 增量；不落账本、不进 replay，仅用于当前轮草稿。 */
export type LlmStreamChannel = 'content' | 'reasoning';
export interface LlmStreamDeltaPayload {
  schemaVersion: 'llm.stream_delta.v1';
  llmInvocationId: string;
  stepNo?: number;
  /** 服务端按 channel 填充；前端以 channel 推导为准，不参与草稿合并。 */
  scene?: string | null;
  channel: LlmStreamChannel;
  chunkIndex: number;
  text: string;
}
/** 按 llmInvocationId 维护的当前轮草稿；channel 用 lastChunkIndex 独立去重。 */
export interface LlmStreamDraft {
  runId: string;
  llmInvocationId: string;
  stepNo?: number;
  scene?: string;
  reasoning: string;
  content: string;
  lastChunkIndex: { reasoning: number; content: number };
  truncated: boolean;
}
/** 每个 channel 的 final 标记；final 后迟到 delta 一律丢弃，不重建草稿。 */
export interface LlmFinalChannels {
  runId: string;
  reasoning?: boolean;
  content?: boolean;
}
/** 断号乱序时按 chunkIndex 缓冲，补齐后按序追加。 */
export interface LlmPendingChunks {
  reasoning: Record<number, string>;
  content: Record<number, string>;
}

/**
 * T-155/T-156：工具参数 live-only 增量。
 * `argumentsDelta` 是服务端已脱敏的新增文本；前端仍做二次脱敏/截断。
 */
export interface ToolArgsDeltaPayload {
  /** 可选版本标记：缺省按 v1；未知版本记录 issue 后丢弃。 */
  schemaVersion?: 'tool.args_delta.v1' | string;
  llmInvocationId: string;
  stepNo?: number;
  toolCallId: string;
  toolName: string;
  argumentsDelta: string;
  chunkIndex: number;
}

/** 按 toolCallId 维护的参数草稿；不进入 eventsByRunId/replay。 */
export interface ToolArgsDraft {
  runId: string;
  llmInvocationId: string;
  toolCallId: string;
  toolName: string;
  stepNo?: number;
  argsText: string;
  lastChunkIndex: number;
  truncated: boolean;
  parse: 'partial' | 'invalid' | 'ready';
  /** 首帧事件序号，仅用于会话内稳定排序；不属于后端契约。 */
  sequence?: number;
  /** 首帧时间，仅用于诊断/排序兜底。 */
  occurredAt?: string;
}

/** 每个 toolCallId 的乱序分片缓冲；补齐后按 chunkIndex 追加。 */
export type ToolArgsPendingChunks = Record<number, string>;
/** S2b：缓存的提供状态；NOT_SUPPORTED 时不得显示 0% 或假命中率。 */
export type CacheStatus = 'REPORTED' | 'NOT_SUPPORTED' | 'UNKNOWN';
/** S2b：一次实测的上下文占用；maxTokens 未配置时为 null，禁止画百分比。 */
export interface ContextUsage {
  promptTokens: number | null;
  completionTokens: number | null;
  maxTokens: number | null;
  used: number | null;
  source: string | null;
  cacheStatus: CacheStatus | null;
}
/** S2b：Run 回放 token 汇总；字段均可能为 null，null 表示后端未提供。 */
export interface RunTokenSummary {
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  cachedPromptTokens: number | null;
  invocationCount: number | null;
  failedInvocationCount: number | null;
}
/** S2b：重试中 transient 事件；刷新后由后端明确不重放。 */
export interface LlmRetryPayload {
  attempt: number | null;
  maxAttempts: number | null;
  delayMs: number | null;
  errorCode: string | null;
  model: string | null;
}
/** S2b：失败模型步骤；复用现有 FAILED 语义，不新增假入口。 */
export interface LlmFailedPayload {
  llmInvocationId: string | null;
  stepNo: number | null;
  model: string | null;
  scene: string | null;
  status: 'FAILED' | 'CANCELLED' | null;
  errorCode: string | null;
  errorMessage: string | null;
  latencyMs: number | null;
}
export interface ToolStartedPayload {
  toolInvocationId: string;
  toolCallId?: string;
  parentLlmInvocationId?: string;
  stepNo?: number;
  dispatchOrder?: number;
  toolName: string;
  status: 'RUNNING';
  association?: 'PERSISTED' | 'INFERRED' | 'ORPHAN';
  argumentsSummary?: string;
}
export interface ToolResultPayload {
  toolInvocationId: string;
  toolCallId?: string;
  parentLlmInvocationId?: string;
  stepNo?: number;
  dispatchOrder?: number;
  toolName: string;
  status: 'SUCCEEDED' | 'PARTIAL_SUCCESS' | 'FAILED';
  association?: 'PERSISTED' | 'INFERRED' | 'ORPHAN';
  argumentsSummary?: string;
  /** T-20261206-10c：结构化结果摘要，单行、脱敏、≤80 字；来自后端 structuredOutput，不从 observation 截断。 */
  resultSummary?: string;
  observation: string;
  /** T-22：完整、脱敏、display-safe 的工具结果；旧 replay 为 null。 */
  toolResult?: string | null;
  /** toolResult 是否因超过 16K 字符被截断。 */
  toolResultTruncated?: boolean;
  errorCode?: string;
  errorMessage?: string;
  artifactIds?: string[];
    presentation?: {
      kind: 'canvas.publish.v1'; schemaVersion: '1';
      data: { artifactId: string; title: string; openInPanel: boolean };
    } | {
      kind: 'genui.tree.v1' | 'genui.patch.v1'; schemaVersion: string;
      data: Record<string, unknown>;
    };
}
export interface ToolProgressPayload {
  runtimeEventId: string;
  toolInvocationId: string;
  toolName: string;
  toolSequence?: number;
  stage: string;
  status: string;
  message: string;
  artifactId?: string;
  presentationKind: string;
  presentationSchemaVersion: string;
  presentationData: Record<string, unknown>;
}
export interface ReportContentDeltaPayload {
  schemaVersion: 'report.content_delta.v1';
  toolInvocationId: string;
  toolName: string;
  outputType: 'markdown' | 'html' | 'ppt';
  chunkIndex: number;
  content: string;
}
export type ArtifactCreatedPayload = Omit<ArtifactReference, 'runId'>;
/**
 * T-20261212-137：`payload.runId` 永远是被隐藏的旧 Run；事件信封 runId 在
 * EDIT/REGENERATE 实时流中是**新 Run**，REVERT 回放中是被回退的 Run 自身。
 * 字段按“可缺失/可未知”接收，reducer 不因未知值崩溃。
 */
export interface RunSupersededPayload {
  runId?: string;
  supersededByRunId?: string | null;
  mode?: SupersedeMode | string | null;
  supersededAt?: string | null;
  reason?: string | null;
}
export interface RunCompletedPayload { status: 'COMPLETED'; summary: string; artifactIds?: string[]; artifactSelection?: 'explicit' | 'fallback'; primaryArtifactId?: string }
export interface RunFailedPayload { status: 'FAILED'; errorCode?: string; errorMessage: string }
export interface RunCancelledPayload { status: 'CANCELLED'; message: string }
export interface DesktopControlPayload {
  presentationSchemaVersion: 'v1';
  controlId: string;
  sourceRunId: string;
  resumeRunId?: string;
  toolCallId: string;
  reason: string;
  streamUrl?: string;
  holdUntil?: number;
  status: 'PENDING' | 'RESUME_PENDING' | 'RESUMING' | 'COMPLETED' | 'FAILED' | 'EXPIRED' | 'CANCELLED';
  resumeRequestId?: string;
}
/** T-08 冻结契约：HITL 用户输入请求；未知 kind 由前端按普通问题安全降级。 */
export type UserInputKind = 'QUESTION' | 'PLAN_APPROVAL';
export type UserInputStatus = 'PENDING' | 'ANSWERED' | 'EXPIRED' | 'CANCELLED';

export interface UserInputOption {
  id: string;
  label: string;
  description?: string;
}

export interface UserInputRequest {
  requestId: string;
  runId: string;
  sessionId: string;
  kind: UserInputKind;
  question: string;
  options?: UserInputOption[];
  allowFreeText: boolean;
  status: UserInputStatus;
  answerOptionId?: string;
  answerText?: string;
  /** 回答成功后由服务端返回；可在刷新后仅凭它重试续跑，不重复回答。 */
  resumeRequestId?: string;
  /** 续跑 Run 已创建时记录；null/缺失表示回答已保存但运行未继续。 */
  resumeRunId?: string;
  expiresAt?: string;
  answeredAt?: string;
}

/** 等待事件只增不改；没有 requestId 仍表示桌面接管，不得渲染可回答表单。 */
export interface RunWaitingUserInputPayload {
  status: 'WAITING_USER_INPUT';
  message: string;
  requestId?: string;
  kind?: UserInputKind;
  question?: string;
  options?: UserInputOption[];
  allowFreeText?: boolean;
  expiresAt?: string;
  /** 多题等待事件的规范化题目与已答内容（旧事件可能没有）。 */
  questions?: Array<{
    id: string;
    header?: string;
    question: string;
    options: UserInputOption[];
    multiSelect?: boolean;
    allowOther?: boolean;
  }>;
  answers?: Array<{ questionId: string; optionIds?: string[]; text?: string }>;
  /** 问题生命周期（PENDING/ANSWERED/EXPIRED/CANCELLED）；status 仍是事件状态 WAITING_USER_INPUT。 */
  requestStatus?: UserInputStatus;
  answeredAt?: string;
  resumeRequestId?: string;
  resumeRunId?: string;
}

export type RuntimePayload =
  | RunStartedPayload
  | InputFilePayload
  | RunStatusPayload
  | LlmResponsePayload
  | LlmReasoningPayload
  | LlmStreamDeltaPayload
  | ToolArgsDeltaPayload
  | ContextUsage
  | LlmRetryPayload
  | LlmFailedPayload
  | ToolStartedPayload
  | ToolProgressPayload
  | ReportContentDeltaPayload
  | ToolResultPayload
  | ArtifactCreatedPayload
  | RunCompletedPayload
  | RunFailedPayload
  | RunCancelledPayload
  | DesktopControlPayload
  | RunWaitingUserInputPayload
  | RunSupersededPayload;

export interface RuntimeEvent<TPayload extends RuntimePayload = RuntimePayload> {
  schemaVersion: 'v1';
  eventId: string;
  sequence: number;
  eventType: RuntimeEventType;
  occurredAt: string;
  sessionId: string;
  runId: string;
  requestId: string;
  agentId: string;
  payload: TPayload;
}

export interface RunReplay {
  run: RunSummary;
  events: RuntimeEvent[];
}

export interface ConversationSnapshot {
  session: SessionSummary;
  replays: RunReplay[];
  nextCursor?: string;
  hasMore: boolean;
}

export interface StartRunCommand {
  agentId: string;
  sessionId: string;
  task: string;
  maxStep?: number;
  fileIds?: string[];
  /**
   * T-20261212-137：仅当显式发起替代时携带。
   * EDIT 必须带非空 message；REGENERATE 服务端忽略 message 并复用旧 queryText。
   */
  supersedesRunId?: string;
  supersedeMode?: 'EDIT' | 'REGENERATE';
}

/** T-20261212-137：回退到此的权威响应；前端以它和重拉历史为准，不依赖 SSE。 */
export interface RevertRunResult {
  revertedRunIds: string[];
  count: number;
}

export interface RuntimeIssue {
  id: string;
  runId?: string;
  sessionId?: string;
  message: string;
}

/** 仅属于当前 Live Run 的临时 Report 草稿，不可由历史回放恢复。 */
export interface ReportLiveDraft {
  runId: string;
  toolInvocationId: string;
  toolName: string;
  outputType: 'markdown' | 'html' | 'ppt';
  lastChunkIndex: number;
  content: string;
  truncated?: boolean;
}

export interface RuntimeConsoleState {
  agents: AgentSummary[];
  agentsLoadState: 'IDLE' | 'LOADING' | 'READY' | 'ERROR';
  activeSessionId: string;
  selectedRunId?: string;
  runsById: Record<string, RunSummary>;
  runIdsBySession: Record<string, string[]>;
  eventsByRunId: Record<string, RuntimeEvent[]>;
  artifactsById: Record<string, ArtifactReference>;
  reportDraftsByToolInvocationId: Record<string, ReportLiveDraft>;
  /** T-11：按 llmInvocationId 维护的当前轮正文/思考草稿；live-only，不进 replay。 */
  llmDraftsByInvocationId: Record<string, LlmStreamDraft>;
  /** T-11：final 后的 channel 墓碑，用于丢弃迟到 delta。 */
  llmFinalChannelsByInvocationId: Record<string, LlmFinalChannels>;
  /** T-11：乱序分片缓冲；只在草稿合并内部使用。 */
  llmPendingChunksByInvocationId: Record<string, LlmPendingChunks>;
  /** T-156：按 toolCallId 的工具参数草稿；live-only，不进 replay。 */
  toolArgsDraftsByToolCallId: Record<string, ToolArgsDraft>;
  /** T-156：乱序工具参数分片；补齐后按 chunkIndex 追加。 */
  toolArgsPendingChunksByToolCallId: Record<string, ToolArgsPendingChunks>;
  /** T-11：失败/取消时保留已收部分供展示；不参与增长。 */
  llmArchivedDraftsByRunId: Record<string, LlmStreamDraft[]>;
  /** T-18：RECONNECTING 为退避重连中，REPLAY_FALLBACK 为回退 replay + 轮询。 */
  streamState: 'IDLE' | 'CONNECTING' | 'STREAMING' | 'RECONNECTING' | 'REPLAY_FALLBACK' | 'ERROR';
  issues: RuntimeIssue[];
}

/** 取消 API 的受理结果；accepted=false 表示 Run 已是终态，以服务端返回的 status 为准。 */
export interface CancelRunResult {
  runId: string;
  status: RunStatus | 'CANCELLING';
  accepted: boolean;
}

/** 回合替代的失败分类，供 UI 决定是否保留草稿/编辑态与刷新。 */
export interface SupersedeFailureInfo {
  message: string;
  /** 409 已替代/非尾部、404 等需要以服务端历史为准。 */
  refetch: boolean;
  /** true 时保留编辑并重跑模式（422 缺内容）。 */
  keepEditMode: boolean;
}

export const isTerminalStatus = (status: RunStatus): boolean => status === 'COMPLETED' || status === 'FAILED'
  || status === 'WAITING_USER_INPUT' || status === 'CANCELLED';
