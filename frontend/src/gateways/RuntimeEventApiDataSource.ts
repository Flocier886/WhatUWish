import { sanitizeContextUsage, sanitizeTokenSummary } from '@/domain/runtime/observability';
import type { AgentSummary, CancelRunResult, ConversationSnapshot, DeleteSessionResult, DesktopControlPayload, ReportContentDeltaPayload, RevertRunResult, RunReplay, RunStatus, RunSummary, RuntimeEvent, SessionPage, SessionRunSummary, SessionRunSummaryPage, SessionSummary, StartRunCommand, ToolProgressPayload, UserInputOption, UserInputRequest, UserInputStatus } from '@/domain/runtime/types';
import type { ListSessionsOptions, RunEventAttachOptions, RunEventCursorHandler, RuntimeDataSource, SessionFollowOptions, SessionUpdatePatch, UserInputAnswerAck, UserInputAnswerCommand, UserInputAnswerItem, UserInputQuestion } from './RuntimeDataSource';
import { apiFetch } from './apiFetch';
import { readEnvelope } from './api-envelope';
import { AppError, isAppError, malformedResponse } from './app-error';
type RuntimeAgentResponse = {
  agentId?: unknown;
  displayName?: unknown;
  description?: unknown;
  available?: unknown;
};
type RuntimeSessionResponse = {
  sessionId?: unknown; title?: unknown; updatedAt?: unknown; lastActiveAt?: unknown; runCount?: unknown; latestQueryText?: unknown;
  status?: unknown; latestSummaryText?: unknown; pinned?: unknown; archived?: unknown; artifactCount?: unknown;
};
type RuntimeRunResponse = {
  runId?: unknown; sessionId?: unknown; requestId?: unknown; agentId?: unknown; task?: unknown; status?: unknown;
  startedAt?: unknown; finishedAt?: unknown; summary?: unknown; error?: unknown; errorCode?: unknown; errorMessage?: unknown;
  historical?: unknown; dataIncomplete?: unknown; events?: unknown;
  /** T-154：摘要端点带替代字段；旧详情不返回时保持 undefined。 */
  isSuperseded?: unknown; supersededByRunId?: unknown;
  /** S2b：回放 DTO；旧后端/旧回放缺失时保持 undefined。 */
  contextUsage?: unknown; tokenSummary?: unknown;
};
type RuntimeSessionHistoryResponse = { session?: RuntimeSessionResponse; replays?: RuntimeRunResponse[]; historical?: unknown; nextCursor?: unknown; hasMore?: unknown };
type RuntimeSessionRunsResponse = { session?: RuntimeSessionResponse; runs?: RuntimeRunResponse[]; nextCursor?: unknown; hasMore?: unknown };
type RuntimeSessionPageResponse = {
  sessions?: RuntimeSessionResponse[]; nextCursor?: unknown; hasMore?: unknown;
  capabilities?: { sessionLifecycle?: unknown };
};
type RuntimeDeleteSessionResponse = {
  sessionId?: unknown; deleted?: unknown; runCount?: unknown; fileCount?: unknown; artifactCount?: unknown;
};
type RuntimeCancelRunResponse = { runId?: unknown; status?: unknown; accepted?: unknown };
type RuntimeInjectRunResponse = { accepted?: unknown; mode?: unknown; runId?: unknown; message?: unknown };
type RuntimeRevertRunResponse = { revertedRunIds?: unknown; count?: unknown };

/** T-20261210-86 运行中指导：服务端稳定的小写 wire mode。 */
export type RunInjectMode = 'queued' | 'new_run' | 'cancelling' | 'waiting_user_input';
/** 受理结果；accepted=false 时文字仍保留在输入框，由调用方按 mode 映射提示。 */
export interface InjectRunResult {
  accepted: boolean;
  mode: RunInjectMode;
  runId: string;
  message?: string;
}
type RuntimeUserInputResponse = {
  requestId?: unknown; runId?: unknown; sessionId?: unknown; kind?: unknown; question?: unknown;
  options?: unknown; allowFreeText?: unknown; status?: unknown; answerOptionId?: unknown; answerText?: unknown;
  resumeRequestId?: unknown; resumeRunId?: unknown; expiresAt?: unknown; answeredAt?: unknown;
  questions?: unknown; answers?: unknown;
};

/** T-20261210-88：请求详情在旧 UserInputRequest 之上携带已规范化的多题快照/回答。 */
export type UserInputRequestDetails = UserInputRequest & {
  questions?: UserInputQuestion[];
  answers?: UserInputAnswerItem[];
};
type RuntimeUserInputAnswerResponse = { requestId?: unknown; status?: unknown; resumeRequestId?: unknown };
type IssuedFileSession = { sessionId?: unknown };

/** T-154 摘要端点入参；limit 默认 50，includeSuperseded 默认 false。 */
export interface SessionRunSummaryOptions {
  limit?: number;
  after?: string;
  includeSuperseded?: boolean;
}

/**
 * T-154：会话 Run 摘要能力。作为可选数据源能力暴露，避免影响只实现旧接口的
 * 数据源；运行时缺失时由 Provider 回退到会话详情全量路径。
 */
export interface SessionRunSummarySource {
  listSessionRunSummaries?(sessionId: string, options?: SessionRunSummaryOptions): Promise<SessionRunSummaryPage>;
}

const SESSION_NOT_FOUND_CODES = new Set(['NOT_FOUND', 'RESOURCE_NOT_FOUND']);

/** D172：统一错误契约下识别“会话不存在”，供未落账空会话壳兜底使用。 */
function isSessionNotFoundError(cause: unknown): boolean {
  return isAppError(cause) && cause.status === 404 && SESSION_NOT_FOUND_CODES.has(cause.code);
}

const eventTypes = new Set<RuntimeEvent['eventType']>([
  'RUN_STARTED', 'INPUT_FILE', 'RUN_STATUS', 'LLM_RESPONSE', 'LLM_REASONING', 'LLM_STREAM_DELTA',
  // T-155/T-156：工具参数 live-only 增量必须放行 SSE；reducer 只进草稿、不进 replay。
  'TOOL_ARGS_DELTA',
  'CONTEXT_USAGE', 'LLM_RETRY', 'LLM_FAILED',
  'TOOL_STARTED', 'TOOL_PROGRESS', 'REPORT_CONTENT_DELTA', 'TOOL_RESULT', 'ARTIFACT_CREATED', 'DESKTOP_CONTROL', 'RUN_WAITING_USER_INPUT', 'RUN_COMPLETED', 'RUN_FAILED', 'RUN_CANCELLED',
  'RUN_SUPERSEDED',
]);

const cancelStatuses = new Set<CancelRunResult['status']>([
  'CANCELLING', 'QUEUED', 'CONNECTING', 'RUNNING', 'WAITING_USER_INPUT', 'COMPLETED', 'FAILED', 'CANCELLED', 'DISCONNECTED',
]);

const injectModes = new Set<RunInjectMode>(['queued', 'new_run', 'cancelling', 'waiting_user_input']);

function ensureRuntimeEvent(candidate: unknown, run: RunSummary): RuntimeEvent {
  if (!candidate || typeof candidate !== 'object') throw malformedResponse('收到的运行事件不是对象。');
  const event = candidate as RuntimeEvent;
  if (event.schemaVersion !== 'v1' || !event.eventId || !eventTypes.has(event.eventType) || !Number.isInteger(event.sequence) || event.sequence < 1) {
    throw malformedResponse('收到的运行事件不符合 Runtime Event v1 协议。');
  }
  // 会话级待答问题续跑时调用方可能不知道 agentId（Run 不在当前快照）；此时只校验
  // run/session/request 关联，仍接受服务端返回的真实 agentId，不再把事件误判为越权连接。
  if (event.runId !== run.runId || event.requestId !== run.requestId || event.sessionId !== run.sessionId
    || (run.agentId && event.agentId !== run.agentId)) {
    throw malformedResponse('收到的运行事件与当前连接关联信息不一致。');
  }
  if (event.eventType === 'TOOL_PROGRESS') ensureToolProgress(event);
  if (event.eventType === 'REPORT_CONTENT_DELTA') ensureReportContentDelta(event);
  return event;
}

/**
 * 会话跟随流事件校验：单连接只允许一个 Run，且必须属于请求的 sessionId。
 * 事件信封与 per-run 路径相同；`TOOL_PROGRESS`/`REPORT_CONTENT_DELTA` 复用受控校验。
 */
function ensureSessionFollowEvent(
  candidate: unknown,
  sessionId: string,
  expected: { runId?: string; requestId?: string; agentId?: string },
): RuntimeEvent {
  if (!candidate || typeof candidate !== 'object') throw malformedResponse('收到的会话跟随事件不是对象。');
  const event = candidate as RuntimeEvent;
  if (event.schemaVersion !== 'v1' || !event.eventId || !eventTypes.has(event.eventType)
    || !Number.isInteger(event.sequence) || event.sequence < 1) {
    throw malformedResponse('收到的会话跟随事件不符合 Runtime Event v1 协议。');
  }
  if (event.sessionId !== sessionId) throw malformedResponse('收到的会话跟随事件与当前会话不一致。');
  if (typeof event.runId !== 'string' || !event.runId.trim()
    || typeof event.requestId !== 'string' || !event.requestId.trim()
    || typeof event.agentId !== 'string' || !event.agentId.trim()) {
    throw malformedResponse('收到的会话跟随事件缺少稳定的 Run 关联字段。');
  }
  if (expected.runId && event.runId !== expected.runId) {
    throw malformedResponse('会话跟随流混入了其他 Run 的事件。');
  }
  if (expected.requestId && event.requestId !== expected.requestId) {
    throw malformedResponse('会话跟随流的事件关联信息不一致。');
  }
  if (expected.agentId && event.agentId !== expected.agentId) {
    throw malformedResponse('会话跟随流的事件关联信息不一致。');
  }
  if (event.eventType === 'TOOL_PROGRESS') ensureToolProgress(event);
  if (event.eventType === 'REPORT_CONTENT_DELTA') ensureReportContentDelta(event);
  return event;
}

function ensureReportContentDelta(event: RuntimeEvent): void {
  const payload = event.payload as Partial<ReportContentDeltaPayload>;
  const invalid = !payload
    || payload.schemaVersion !== 'report.content_delta.v1'
    || !stringValue(payload.toolInvocationId).trim()
    || !stringValue(payload.toolName).trim()
    || !['markdown', 'html', 'ppt'].includes(String(payload.outputType))
    || !Number.isInteger(payload.chunkIndex) || Number(payload.chunkIndex) < 1
    || typeof payload.content !== 'string' || !payload.content.trim() || payload.content.length > 4000;
  if (invalid) throw malformedResponse('收到的 Report 正文增量不符合受控 Live 协议。');
}

function ensureToolProgress(event: RuntimeEvent): void {
  const payload = event.payload as Partial<ToolProgressPayload>;
  const invalid = !payload
    || payload.runtimeEventId !== event.eventId
    || !stringValue(payload.toolInvocationId)
    || !stringValue(payload.toolName)
    || !stringValue(payload.stage)
    || !stringValue(payload.status)
    || !stringValue(payload.message)
    || !stringValue(payload.presentationKind)
    || !stringValue(payload.presentationSchemaVersion)
    || !payload.presentationData
    || typeof payload.presentationData !== 'object'
    || Array.isArray(payload.presentationData);
  if (invalid) throw malformedResponse('收到的工具过程事件缺少受控展示所需字段。');
}

function splitFrames(source: string): { frames: string[]; rest: string } {
  const normalized = source.replace(/\r\n/g, '\n');
  const frames = normalized.split('\n\n');
  return { frames: frames.slice(0, -1), rest: frames.at(-1) ?? '' };
}

function parseEventPayload(raw: string, run: RunSummary): RuntimeEvent {
  let candidate: unknown;
  try {
    candidate = JSON.parse(raw);
  } catch {
    throw malformedResponse('运行输出包含无法解析的事件。');
  }
  return ensureRuntimeEvent(candidate, run);
}

/**
 * SSE 帧解析：支持 `id:`、`event:`、多行 `data:` 与心跳注释。
 * 心跳/注释帧返回 undefined；空 id 按 SSE 规范视为清空游标，因此不回调。
 */
function parseFrame(frame: string): { id?: string; event?: string; data?: string } | undefined {
  const lines = frame.split('\n');
  if (lines.every((line) => !line || line.startsWith(':'))) return undefined;
  let id: string | undefined;
  let event: string | undefined;
  const data: string[] = [];
  for (const line of lines) {
    if (line.startsWith('id:')) {
      const value = line.slice(3).trim();
      id = value || undefined;
    }
    if (line.startsWith('event:')) event = line.slice(6).trim();
    if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
  }
  return { id, event, data: data.join('\n') || undefined };
}

function isTerminalRuntimeEvent(event: RuntimeEvent): boolean {
  return event.eventType === 'RUN_COMPLETED' || event.eventType === 'RUN_FAILED'
    || event.eventType === 'RUN_WAITING_USER_INPUT' || event.eventType === 'RUN_CANCELLED';
}

/** Runtime Event 目录由后端运行时拥有，不读取旧 ai_agent 表的 strategy/status 字段。 */
function mapRuntimeAgent(item: RuntimeAgentResponse): AgentSummary {
  return {
    agentId: String(item.agentId ?? ''),
    name: String(item.displayName ?? item.agentId ?? 'Runtime Agent'),
    description: typeof item.description === 'string' ? item.description : undefined,
    availability: item.available === true ? 'AVAILABLE' : 'UNAVAILABLE',
  };
}

function stringValue(value: unknown, fallback = ''): string { return typeof value === 'string' ? value : fallback; }
function numberValue(value: unknown, fallback = 0): number { return typeof value === 'number' && Number.isFinite(value) ? value : fallback; }
function dateValue(value: unknown): string | undefined { return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : undefined; }

/**
 * 会话头映射。摘要页的 brief 只带 `lastActiveAt` 等少数字段：
 * - `lastActiveAt` 与 `updatedAt` 等价回退；
 * - 缺失字段与缓存会话合并，不用默认值清零 title/runCount/pinned/archived。
 */
function mapSession(item: RuntimeSessionResponse, cached?: SessionSummary): SessionSummary {
  const sessionId = stringValue(item.sessionId);
  if (!sessionId) throw malformedResponse('历史会话缺少 sessionId。');
  const title = stringValue(item.title) || stringValue(item.latestQueryText) || cached?.title || '新建对话';
  const session: SessionSummary = {
    sessionId,
    title,
    updatedAt: dateValue(item.updatedAt) ?? dateValue(item.lastActiveAt) ?? cached?.updatedAt ?? new Date(0).toISOString(),
    runCount: typeof item.runCount === 'number' && Number.isFinite(item.runCount) ? item.runCount : cached?.runCount ?? 0,
    pinned: typeof item.pinned === 'boolean' ? item.pinned : cached?.pinned ?? false,
    archived: typeof item.archived === 'boolean' ? item.archived : cached?.archived ?? false,
  };
  const artifactCount = typeof item.artifactCount === 'number' && Number.isFinite(item.artifactCount)
    ? Math.max(0, Math.floor(item.artifactCount))
    : cached?.artifactCount;
  if (artifactCount !== undefined) session.artifactCount = artifactCount;
  if (typeof item.status === 'string') session.status = item.status;
  else if (cached?.status) session.status = cached.status;
  if (typeof item.latestSummaryText === 'string') session.latestSummaryText = item.latestSummaryText;
  else if (cached?.latestSummaryText) session.latestSummaryText = cached.latestSummaryText;
  if (typeof cached?.messageCount === 'number') session.messageCount = cached.messageCount;
  return session;
}

function mapHistoricalRun(item: RuntimeRunResponse): RunReplay {
  const runId = stringValue(item.runId); const sessionId = stringValue(item.sessionId);
  const requestId = stringValue(item.requestId); const agentId = stringValue(item.agentId);
  if (!runId || !sessionId || !requestId || !agentId) throw malformedResponse('历史 Run 缺少稳定关联字段。');
  const run: RunSummary = { runId, sessionId, requestId, agentId, task: stringValue(item.task),
    status: item.status === 'FAILED' ? 'FAILED' : item.status === 'COMPLETED' ? 'COMPLETED'
      : item.status === 'CANCELLED' ? 'CANCELLED'
        : item.status === 'WAITING_USER_INPUT' ? 'WAITING_USER_INPUT' : 'RUNNING',
    startedAt: dateValue(item.startedAt), finishedAt: dateValue(item.finishedAt), summary: stringValue(item.summary) || undefined,
    error: stringValue(item.errorMessage) ? { code: stringValue(item.errorCode) || undefined, message: stringValue(item.errorMessage) } : undefined,
    isHistorical: item.historical !== false, dataIncomplete: item.dataIncomplete === true };
  // 旧回放缺字段时保持 undefined（整块隐藏）；显式 null 表示后端确实没有实测值。
  if (item.contextUsage === null) run.contextUsage = null;
  else {
    const usage = sanitizeContextUsage(item.contextUsage);
    if (usage) run.contextUsage = usage;
  }
  if (item.tokenSummary === null) run.tokenSummary = null;
  else {
    const summary = sanitizeTokenSummary(item.tokenSummary);
    if (summary) run.tokenSummary = summary;
  }
  const candidates = Array.isArray(item.events) ? item.events : [];
  return { run, events: candidates.map((event) => ensureRuntimeEvent(event, run)) };
}

const runStatuses = new Set<RunStatus>([
  'QUEUED', 'CONNECTING', 'RUNNING', 'WAITING_USER_INPUT', 'COMPLETED', 'FAILED', 'CANCELLED', 'DISCONNECTED',
]);

/**
 * 未知 status 不抛错：用惰性终态兜底，并保留原值供文案显示“未知状态”。
 * 不用 RUNNING 兜底，避免未知状态触发 2s replay 轮询。
 */
function mapSummaryStatus(value: unknown): Pick<RunSummary, 'status' | 'statusRaw'> {
  if (typeof value === 'string' && runStatuses.has(value as RunStatus)) return { status: value as RunStatus };
  const raw = typeof value === 'string' ? value.trim() : '';
  return { status: 'COMPLETED', ...(raw ? { statusRaw: raw } : { statusRaw: 'UNKNOWN' }) };
}

/**
 * T-153 契约错误为嵌套 `error:{code,message}`；旧后端/旧回放仍可能给扁平
 * `errorCode/errorMessage`，这里嵌套优先、扁平兜底。`error: null` 不产生错误。
 */
function mapRunError(item: RuntimeRunResponse): RunSummary['error'] | undefined {
  const nested = item.error;
  if (nested && typeof nested === 'object') {
    const candidate = nested as { code?: unknown; message?: unknown };
    const message = stringValue(candidate.message);
    if (message) return { code: stringValue(candidate.code) || undefined, message };
  }
  const flatMessage = stringValue(item.errorMessage);
  if (flatMessage) return { code: stringValue(item.errorCode) || undefined, message: flatMessage };
  return undefined;
}

/** 摘要行只接受稳定关联字段；缺 runId/sessionId/requestId/agentId 的行整条丢弃。 */
function mapSessionRunSummary(item: RuntimeRunResponse): SessionRunSummary | undefined {
  if (!item || typeof item !== 'object') return undefined;
  const runId = stringValue(item.runId).trim();
  const sessionId = stringValue(item.sessionId).trim();
  const requestId = stringValue(item.requestId).trim();
  const agentId = stringValue(item.agentId).trim();
  if (!runId || !sessionId || !requestId || !agentId) return undefined;
  const error = mapRunError(item);
  const summary: SessionRunSummary = {
    runId,
    sessionId,
    requestId,
    agentId,
    task: stringValue(item.task),
    ...mapSummaryStatus(item.status),
  };
  const startedAt = dateValue(item.startedAt);
  if (startedAt) summary.startedAt = startedAt;
  const finishedAt = dateValue(item.finishedAt);
  if (finishedAt) summary.finishedAt = finishedAt;
  if (stringValue(item.summary)) summary.summary = stringValue(item.summary);
  if (error) summary.error = error;
  if (item.isSuperseded === true) summary.isSuperseded = true;
  const supersededByRunId = stringValue(item.supersededByRunId).trim();
  if (supersededByRunId) summary.supersededByRunId = supersededByRunId;
  return summary;
}

const userInputStatuses = new Set<UserInputStatus>(['PENDING', 'ANSWERED', 'EXPIRED', 'CANCELLED']);
const userInputKinds = new Set<UserInputRequest['kind']>(['QUESTION', 'PLAN_APPROVAL']);

function userInputText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  // 用户可见文本去掉控制字符并按契约限长；不参与任何 HTML 拼接。
  let cleaned = '';
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127)) cleaned += character;
  }
  const text = cleaned.trim();
  return text ? text.slice(0, max) : undefined;
}

function mapUserInputOptions(value: unknown): UserInputOption[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const options = value.flatMap((item): UserInputOption[] => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const candidate = item as { id?: unknown; label?: unknown; description?: unknown };
    const id = userInputText(candidate.id, 64);
    const label = userInputText(candidate.label, 80);
    if (!id || !label) return [];
    const description = userInputText(candidate.description, 200);
    return [description ? { id, label, description } : { id, label }];
  }).slice(0, 6);
  return options.length > 0 ? options : undefined;
}

/** 题目快照：id/question 必需；header/options/multiSelect/allowOther 按后端契约收敛。 */
function mapUserInputQuestion(value: unknown): UserInputQuestion | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const candidate = value as { id?: unknown; header?: unknown; question?: unknown; options?: unknown; multiSelect?: unknown; allowOther?: unknown };
  const id = userInputText(candidate.id, 64);
  const question = userInputText(candidate.question, 2000);
  if (!id || !question) return undefined;
  const header = userInputText(candidate.header, 20);
  return {
    id,
    ...(header ? { header } : {}),
    question,
    options: mapUserInputOptions(candidate.options) ?? [],
    multiSelect: candidate.multiSelect === true,
    allowOther: candidate.allowOther !== false,
  };
}

/** 后端保证 1–4 题；前端只消费规范化结果，缺 questions 时返回 undefined 以走旧单题。 */
function mapUserInputQuestions(value: unknown): UserInputQuestion[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const questions = value.slice(0, 4).flatMap((item) => {
    const question = mapUserInputQuestion(item);
    return question ? [question] : [];
  });
  return questions.length > 0 ? questions : undefined;
}

function mapUserInputAnswers(value: unknown): UserInputAnswerItem[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const answers = value.slice(0, 4).flatMap((item): UserInputAnswerItem[] => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const candidate = item as { questionId?: unknown; optionIds?: unknown; text?: unknown };
    const questionId = userInputText(candidate.questionId, 64);
    if (!questionId) return [];
    const optionIds = Array.isArray(candidate.optionIds)
      ? candidate.optionIds.slice(0, 6).flatMap((id): string[] => {
        const optionId = userInputText(id, 64);
        return optionId ? [optionId] : [];
      })
      : [];
    const text = userInputText(candidate.text, 10000);
    return [{
      questionId,
      ...(optionIds.length > 0 ? { optionIds } : {}),
      ...(text ? { text } : {}),
    }];
  });
  return answers.length > 0 ? answers : undefined;
}

/** 未知 kind 按普通问题降级；未知 status 的条目直接丢弃，避免把终态猜成可回答。 */
function mapUserInputRequest(item: RuntimeUserInputResponse): UserInputRequestDetails | undefined {
  if (!item || typeof item !== 'object') return undefined;
  const requestId = userInputText(item.requestId, 64);
  const runId = userInputText(item.runId, 64);
  const sessionId = userInputText(item.sessionId, 64);
  const status = typeof item.status === 'string' && userInputStatuses.has(item.status as UserInputStatus)
    ? item.status as UserInputStatus : undefined;
  if (!requestId || !runId || !sessionId || !status) return undefined;
  const rawKind = typeof item.kind === 'string' ? item.kind.trim() : '';
  const kind = (userInputKinds.has(rawKind as UserInputRequest['kind']) ? rawKind
    : rawKind || 'QUESTION') as UserInputRequest['kind'];
  const request: UserInputRequestDetails = {
    requestId,
    runId,
    sessionId,
    kind,
    question: userInputText(item.question, 2000) ?? '',
    allowFreeText: typeof item.allowFreeText === 'boolean' ? item.allowFreeText : true,
    status,
  };
  const options = mapUserInputOptions(item.options);
  if (options) request.options = options;
  const answerOptionId = userInputText(item.answerOptionId, 64);
  if (answerOptionId) request.answerOptionId = answerOptionId;
  const answerText = userInputText(item.answerText, 2000);
  if (answerText) request.answerText = answerText;
  const resumeRequestId = userInputText(item.resumeRequestId, 64);
  if (resumeRequestId) request.resumeRequestId = resumeRequestId;
  const resumeRunId = userInputText(item.resumeRunId, 64);
  if (resumeRunId) request.resumeRunId = resumeRunId;
  const expiresAt = dateValue(item.expiresAt);
  if (expiresAt) request.expiresAt = expiresAt;
  const answeredAt = dateValue(item.answeredAt);
  if (answeredAt) request.answeredAt = answeredAt;
  const questions = mapUserInputQuestions(item.questions);
  if (questions) request.questions = questions;
  const answers = mapUserInputAnswers(item.answers);
  if (answers) request.answers = answers;
  return request;
}

function networkFailure(message: string): AppError {
  return new AppError({ status: 0, code: 'NETWORK_ERROR', message, retryable: true, action: 'RETRY' });
}

/** 正式 Runtime Event v1 数据源：不读取数据库、文件存储或 Replay。 */
export class RuntimeEventApiDataSource implements RuntimeDataSource {
  private readonly streams = new Map<string, { response: Response; run: RunSummary }>();
  private readonly sessions = new Map<string, SessionSummary>();

  async listAgents(): Promise<AgentSummary[]> {
    const response = await apiFetch('/api/v1/runtime-events/agents', { headers: { Accept: 'application/json' } });
    const data = await readEnvelope<RuntimeAgentResponse[]>(response);
    if (!Array.isArray(data)) throw malformedResponse('Runtime Agent 目录返回了无效数据。');
    return data.map(mapRuntimeAgent).filter((agent) => Boolean(agent.agentId));
  }

  /** Run 请求只提交有序 fileId；后端负责重新校验文件归属与状态。 */
  async startRun(command: StartRunCommand): Promise<RunSummary> {
    // 步数预算由服务端唯一决定：仅在显式传入（测试/内部用途）时携带，正常发送不含 maxStep。
    const body: Record<string, unknown> = {
      aiAgentId: command.agentId,
      message: command.task,
      sessionId: command.sessionId,
      fileIds: command.fileIds ?? [],
    };
    if (command.maxStep !== undefined) body.maxStep = command.maxStep;
    // T-20261212-137：替代字段只在显式发起时写入；REVERT 不能走 /run。
    if (command.supersedesRunId) body.supersedesRunId = command.supersedesRunId;
    if (command.supersedeMode === 'EDIT' || command.supersedeMode === 'REGENERATE') {
      body.supersedeMode = command.supersedeMode;
    }
    const response = await apiFetch('/api/v1/runtime-events/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      // 失败分支是 JSON envelope；成功分支才是 SSE，不得把 SSE 交给 readEnvelope。
      await readEnvelope<never>(response);
    }
    if (!response.body) throw malformedResponse('运行输出连接不可读取，请重试。');
    const runId = response.headers.get('X-Run-Id');
    const requestId = response.headers.get('X-Request-Id');
    if (!runId || !requestId) {
      await response.body.cancel();
      throw malformedResponse('运行输出连接缺少 Run 关联信息。');
    }
    const run: RunSummary = {
      runId,
      requestId,
      sessionId: command.sessionId,
      agentId: command.agentId,
      task: command.task.trim(),
      status: 'CONNECTING',
      startedAt: new Date().toISOString(),
    };
    this.streams.set(runId, { response, run });
    const session = this.ensureSession(command.sessionId, command.task);
    this.sessions.set(command.sessionId, {
      ...session,
      runCount: session.runCount + 1,
      messageCount: (session.messageCount ?? 0) + 1,
      updatedAt: new Date().toISOString(),
    });
    return run;
  }

  /** 协作式停止：只请求停止，终态仍以 RUN_CANCELLED 事件/回放为准。 */
  async cancelRun(runId: string): Promise<CancelRunResult> {
    let response: Response;
    try {
      response = await apiFetch(`/api/v1/runtime-events/runs/${encodeURIComponent(runId)}/cancel`, {
        method: 'POST',
        headers: { Accept: 'application/json' },
      });
    } catch (cause) {
      if (isAppError(cause)) throw cause;
      throw new AppError({
        status: 0, code: 'NETWORK_ERROR', message: '网络不可用，停止请求未发送。',
        retryable: true, action: 'RETRY',
      });
    }
    const data = await readEnvelope<RuntimeCancelRunResponse>(response);
    if (data.runId !== runId || typeof data.accepted !== 'boolean'
      || typeof data.status !== 'string' || !cancelStatuses.has(data.status as CancelRunResult['status'])) {
      throw malformedResponse('停止请求返回了无效数据。');
    }
    return { runId, status: data.status as CancelRunResult['status'], accepted: data.accepted };
  }

  /**
   * T-20261212-137 回退到此：POST /runs/{runId}/revert。
   * 响应是权威边界，REVERT 不一定有实时事件；错误统一走 readEnvelope/AppError。
   */
  async revertRun(runId: string, reason?: string): Promise<RevertRunResult> {
    let response: Response;
    try {
      response = await apiFetch(`/api/v1/runtime-events/runs/${encodeURIComponent(runId)}/revert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(reason ? { reason } : {}),
      });
    } catch (cause) {
      if (isAppError(cause)) throw cause;
      throw networkFailure('网络不可用，回退请求未发送，当前对话未改变。');
    }
    const data = await readEnvelope<RuntimeRevertRunResponse>(response);
    if (!data || typeof data !== 'object' || !Array.isArray(data.revertedRunIds)
      || !Number.isInteger(data.count) || Number(data.count) < 0) {
      throw malformedResponse('回退结果缺少必要的 Run 标识或数量。');
    }
    const revertedRunIds = data.revertedRunIds.flatMap((value): string[] => {
      const id = typeof value === 'string' ? value.trim() : '';
      return id ? [id] : [];
    });
    return { revertedRunIds, count: Number(data.count) };
  }

  /**
   * T-20261210-86 运行中指导：只提交一条补充文本，不停止/重启 Run。
   * 200 无论 accepted 真假都走 code=0000；400/404 仍由 readEnvelope 抛统一 AppError。
   */
  async injectRun(runId: string, text: string): Promise<InjectRunResult> {
    let response: Response;
    try {
      response = await apiFetch(`/api/v1/runtime-events/runs/${encodeURIComponent(runId)}/inject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ text }),
      });
    } catch (cause) {
      if (isAppError(cause)) throw cause;
      throw networkFailure('网络不可用，指导未加入，文字已保留。');
    }
    const data = await readEnvelope<RuntimeInjectRunResponse>(response);
    if (!data || typeof data !== 'object' || data.runId !== runId
      || typeof data.accepted !== 'boolean'
      || typeof data.mode !== 'string' || !injectModes.has(data.mode as RunInjectMode)) {
      throw malformedResponse('加入指导返回了无效数据。');
    }
    const result: InjectRunResult = {
      accepted: data.accepted,
      mode: data.mode as RunInjectMode,
      runId,
    };
    if (typeof data.message === 'string' && data.message.trim()) result.message = data.message.trim();
    return result;
  }

  async subscribeRunEvents(
    runId: string,
    listener: (event: RuntimeEvent) => void,
    signal: AbortSignal,
    onCursor?: RunEventCursorHandler,
  ): Promise<void> {
    const connection = this.streams.get(runId);
    if (!connection) throw networkFailure('未找到待消费的运行输出连接。');
    try {
      await this.consumeEventStream(connection.response, connection.run, listener, signal, onCursor);
    } finally {
      if (this.streams.get(runId) === connection) this.streams.delete(runId);
    }
  }

  /**
   * T-18 续流：GET 带 Last-Event-ID 重新接入仍在执行的 Run。
   * 续流帧身份以调用方提供的 replay Run 为准；未提供时拒绝接入，避免消费无归属事件。
   */
  async attachRunEvents(
    runId: string,
    listener: (event: RuntimeEvent) => void,
    options: RunEventAttachOptions,
    onCursor?: RunEventCursorHandler,
  ): Promise<void> {
    if (!options.run) throw malformedResponse('续流连接缺少 Run 关联信息。');
    const headers: Record<string, string> = { Accept: 'text/event-stream' };
    if (options.lastEventId) headers['Last-Event-ID'] = options.lastEventId;
    const response = await apiFetch(`/api/v1/runtime-events/runs/${encodeURIComponent(runId)}/events`, { headers });
    if (!response.ok) {
      // SSE 建立前失败是 JSON envelope；不得把错误响应当作事件流消费。
      await readEnvelope<never>(response);
    }
    if (!response.body) throw networkFailure('运行输出续流连接不可读取。');
    await this.consumeEventStream(response, options.run, listener, options.signal, onCursor);
  }

  /**
   * 会话级跟随：GET /api/v1/runtime-events/sessions/{sessionId}/events。
   * 响应头 `X-Run-Id` 给出目标 Run；无活跃 Run 时服务端回放后正常关闭，不算断线。
   */
  async followSessionEvents(
    sessionId: string,
    listener: (event: RuntimeEvent) => void,
    options: SessionFollowOptions,
    onCursor?: RunEventCursorHandler,
  ): Promise<void> {
    const headers: Record<string, string> = { Accept: 'text/event-stream' };
    if (options.lastEventId) headers['Last-Event-ID'] = options.lastEventId;
    const response = await apiFetch(`/api/v1/runtime-events/sessions/${encodeURIComponent(sessionId)}/events`, {
      headers, signal: options.signal,
    });
    if (!response.ok) {
      // SSE 建立前失败是 JSON envelope；404 表示会话不可跟随，由调用方决定是否静默。
      await readEnvelope<never>(response);
    }
    if (!response.body) throw networkFailure('会话跟随连接不可读取。');
    const headerRunId = response.headers.get('X-Run-Id')?.trim() || undefined;
    if (headerRunId) options.onTarget?.(headerRunId);
    await this.consumeSessionFollowStream(response, sessionId, headerRunId, listener, options.signal, onCursor);
  }

  /** 会话跟随帧解析：复用 SSE 解析/心跳语义；正常 EOF 不当作断线（replay-only 会主动关闭）。 */
  private async consumeSessionFollowStream(
    response: Response,
    sessionId: string,
    headerRunId: string | undefined,
    listener: (event: RuntimeEvent) => void,
    signal: AbortSignal,
    onCursor?: RunEventCursorHandler,
  ): Promise<void> {
    const reader = response.body?.getReader();
    if (!reader) throw networkFailure('会话跟随响应不可读取。');
    const abort = () => { void reader.cancel(); };
    signal.addEventListener('abort', abort, { once: true });
    const expected: { runId?: string; requestId?: string; agentId?: string } = {};
    if (headerRunId) expected.runId = headerRunId;
    try {
      const decoder = new TextDecoder();
      let pending = '';
      const deliverFrame = (rawFrame: string) => {
        const frame = parseFrame(rawFrame);
        if (!frame || frame.event !== 'runtime-event' || !frame.data) return;
        let candidate: unknown;
        try {
          candidate = JSON.parse(frame.data);
        } catch {
          throw malformedResponse('会话跟随输出包含无法解析的事件。');
        }
        const event = ensureSessionFollowEvent(candidate, sessionId, expected);
        expected.runId ??= event.runId;
        expected.requestId ??= event.requestId;
        expected.agentId ??= event.agentId;
        onCursor?.(frame.id ?? event.eventId);
        listener(event);
      };
      while (!signal.aborted) {
        const part = await reader.read();
        if (part.done) break;
        const split = splitFrames(pending + decoder.decode(part.value, { stream: true }));
        pending = split.rest;
        split.frames.forEach(deliverFrame);
      }
      if (signal.aborted) return;
      const tail = splitFrames(pending + decoder.decode());
      tail.frames.forEach(deliverFrame);
      if (tail.rest.trim()) deliverFrame(tail.rest);
    } finally {
      signal.removeEventListener('abort', abort);
      reader.releaseLock();
    }
  }

  /** POST /run 与 GET 续流共用：解析 id/多行 data/心跳，终态前关闭按可重试错误上报。 */
  private async consumeEventStream(
    response: Response,
    run: RunSummary,
    listener: (event: RuntimeEvent) => void,
    signal: AbortSignal,
    onCursor?: RunEventCursorHandler,
  ): Promise<void> {
    const reader = response.body?.getReader();
    if (!reader) throw networkFailure('运行输出响应不可读取。');
    const abort = () => { void reader.cancel(); };
    signal.addEventListener('abort', abort, { once: true });
    let terminal = false;
    try {
      const decoder = new TextDecoder();
      let pending = '';
      const deliverFrame = (rawFrame: string) => {
        const frame = parseFrame(rawFrame);
        if (!frame || frame.event !== 'runtime-event' || !frame.data) return;
        const event = parseEventPayload(frame.data, run);
        terminal = isTerminalRuntimeEvent(event);
        // 游标优先取帧 `id:`；旧服务/测试帧没有 id 时回退事件 eventId。
        onCursor?.(frame.id ?? event.eventId);
        listener(event);
      };
      while (!signal.aborted) {
        const part = await reader.read();
        if (part.done) break;
        const split = splitFrames(pending + decoder.decode(part.value, { stream: true }));
        pending = split.rest;
        split.frames.forEach(deliverFrame);
      }
      const tail = splitFrames(pending + decoder.decode());
      tail.frames.forEach(deliverFrame);
      if (tail.rest.trim()) deliverFrame(tail.rest);
      if (!signal.aborted && !terminal) throw networkFailure('运行输出连接在收到终态前关闭。');
    } finally {
      signal.removeEventListener('abort', abort);
      reader.releaseLock();
    }
  }

  /** 历史会话由后端账本分页列出；默认首屏额外合并尚未落账的本地会话。 */
  async listSessions(options: ListSessionsOptions = {}): Promise<SessionPage> {
    const after = options.after;
    const q = options.q?.trim();
    const archived = options.archived === true;
    const query = new URLSearchParams({ limit: String(options.limit ?? 20) });
    if (after) query.set('after', after);
    if (q) query.set('q', q);
    // 后端默认 archived=false；显式 true 时才请求归档视图。
    if (archived) query.set('archived', 'true');
    const response = await apiFetch(`/api/v1/runtime-events/sessions?${query.toString()}`, { headers: { Accept: 'application/json' } });
    const data = await readEnvelope<RuntimeSessionPageResponse | RuntimeSessionResponse[]>(response);
    const items = Array.isArray(data) ? data : data.sessions;
    if (!Array.isArray(items)) throw malformedResponse('历史会话分页返回了无效数据。');
    const remote = items.map((item) => mapSession(item));
    const remoteIds = new Set(remote.map((session) => session.sessionId));
    remote.forEach((session) => this.sessions.set(session.sessionId, session));
    const nextCursor = !Array.isArray(data) && typeof data.nextCursor === 'string' ? data.nextCursor : undefined;
    const hasMore = !Array.isArray(data) && data.hasMore === true && Boolean(nextCursor);
    const capabilities = !Array.isArray(data) && data.capabilities && typeof data.capabilities === 'object'
      ? { sessionLifecycle: data.capabilities.sessionLifecycle === true }
      : undefined;
    if (after) return { sessions: remote, nextCursor, hasMore, ...(capabilities ? { capabilities } : {}) };
    // 搜索/归档视图不混入尚未落账的本地会话，避免结果与查询条件不一致。
    if (q || archived) return { sessions: remote, nextCursor, hasMore, ...(capabilities ? { capabilities } : {}) };
    // 新 Run 的 Session 可能尚在后端异步落账，首屏刷新不能因此丢掉当前窗口；
    // 直链打开的归档会话会进入本地缓存，但不得因此回到“最近”列表。
    const localOnly = [...this.sessions.values()].filter((session) =>
      !remoteIds.has(session.sessionId) && session.archived !== true);
    return {
      sessions: [...remote, ...localOnly].sort((a, b) =>
        Number(b.pinned === true) - Number(a.pinned === true) || b.updatedAt.localeCompare(a.updatedAt)),
      nextCursor,
      hasMore,
      ...(capabilities ? { capabilities } : {}),
    };
  }

  /** 改名/置顶/归档；后端 503 FEATURE_UNAVAILABLE 由 readEnvelope 转成 AppError。 */
  async updateSession(sessionId: string, patch: SessionUpdatePatch): Promise<SessionSummary> {
    const response = await apiFetch(`/api/v1/runtime-events/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(patch),
    });
    const session = mapSession(await readEnvelope<RuntimeSessionResponse>(response));
    if (session.sessionId !== sessionId) throw malformedResponse('会话更新结果与请求的 sessionId 不一致。');
    this.sessions.set(sessionId, session);
    return session;
  }

  /** 软删除会话；重复删除返回 deleted=false 的幂等结果。 */
  async deleteSession(sessionId: string): Promise<DeleteSessionResult> {
    const response = await apiFetch(`/api/v1/runtime-events/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
      headers: { Accept: 'application/json' },
    });
    const data = await readEnvelope<RuntimeDeleteSessionResponse>(response);
    if (data.sessionId !== sessionId || typeof data.deleted !== 'boolean') {
      throw malformedResponse('会话删除结果缺少必要字段。');
    }
    const result: DeleteSessionResult = {
      sessionId,
      deleted: data.deleted,
      runCount: numberValue(data.runCount),
      fileCount: numberValue(data.fileCount),
      artifactCount: numberValue(data.artifactCount),
    };
    this.sessions.delete(sessionId);
    return result;
  }

  /** 通过后端签发文件会话，允许用户先上传附件、再创建 Agent Run。 */
  async createSession(): Promise<SessionSummary> {
    const response = await apiFetch('/api/v1/conversation-files/sessions', { method: 'POST', headers: { Accept: 'application/json' } });
    const issued = await readEnvelope<IssuedFileSession>(response);
    const sessionId = stringValue(issued.sessionId);
    if (!sessionId) throw malformedResponse('文件会话签发结果无效。');
    const session = { sessionId, title: '新建对话', updatedAt: new Date().toISOString(), runCount: 0, messageCount: 0 };
    this.sessions.set(sessionId, session);
    return session;
  }

  /** 历史读取由后端统一投影；Replay 中的输入文件展示只包含安全元数据。 */
  async getConversation(sessionId: string, after?: string, limit = 20): Promise<ConversationSnapshot> {
    const pending = this.sessions.get(sessionId);
    const query = new URLSearchParams({ limit: String(limit) });
    if (after) query.set('after', after);
    const response = await apiFetch(`/api/v1/runtime-events/sessions/${encodeURIComponent(sessionId)}?${query.toString()}`, { headers: { Accept: 'application/json' } });
    try {
      const detail = await readEnvelope<RuntimeSessionHistoryResponse>(response);
      if (!detail?.session || !Array.isArray(detail.replays)) throw malformedResponse('历史会话详情缺少必要字段。');
      const session = mapSession(detail.session);
      if (session.sessionId !== sessionId) throw malformedResponse('历史会话详情与请求的 sessionId 不一致。');
      const replays = detail.replays.map(mapHistoricalRun);
      if (replays.some((replay) => replay.run.sessionId !== sessionId)) throw malformedResponse('历史会话包含了其他 Session 的 Run。');
      const nextCursor = typeof detail.nextCursor === 'string' ? detail.nextCursor : undefined;
      const hasMore = detail.hasMore === true && Boolean(nextCursor);
      this.sessions.set(sessionId, session);
      return { session, replays, nextCursor, hasMore };
    } catch (cause) {
      // D172：按统一 error envelope / error.code 识别会话不存在，不再裸看 HTTP 404；
      // 仅未落账空会话（文件凭据壳）在首页场景兜底为空快照，其余错误原样抛出。
      if (!after && pending && pending.runCount === 0 && isSessionNotFoundError(cause)) {
        return { session: pending, replays: [], hasMore: false };
      }
      throw cause;
    }
  }

  async listRuns(sessionId: string): Promise<RunSummary[]> {
    const conversation = await this.getConversation(sessionId);
    return conversation.replays.map((replay) => replay.run);
  }

  /**
   * T-154：会话 Run 摘要（不含 events）。后端未部署时由调用方回退到全量详情；
   * 这里只做契约映射，不把摘要伪装成已装事件。
   */
  async listSessionRunSummaries(sessionId: string, options: SessionRunSummaryOptions = {}): Promise<SessionRunSummaryPage> {
    const query = new URLSearchParams({ limit: String(options.limit ?? 50) });
    if (options.after) query.set('after', options.after);
    if (options.includeSuperseded) query.set('includeSuperseded', 'true');
    const response = await apiFetch(
      `/api/v1/runtime-events/sessions/${encodeURIComponent(sessionId)}/runs?${query.toString()}`,
      { headers: { Accept: 'application/json' } },
    );
    const detail = await readEnvelope<RuntimeSessionRunsResponse>(response);
    if (!detail || !Array.isArray(detail.runs)) throw malformedResponse('会话 Run 摘要缺少必要字段。');
    const runs = detail.runs.flatMap((item): SessionRunSummary[] => {
      const mapped = mapSessionRunSummary(item);
      return mapped && mapped.sessionId === sessionId ? [mapped] : [];
    });
    const page: SessionRunSummaryPage = {
      runs,
      hasMore: detail.hasMore === true && typeof detail.nextCursor === 'string',
    };
    if (detail.session) {
      // 摘要 brief 只有 lastActiveAt：与缓存合并，避免把 runCount/pinned/archived 降级清零。
      const session = mapSession(detail.session, this.sessions.get(sessionId));
      if (session.sessionId !== sessionId) throw malformedResponse('会话 Run 摘要与请求的 sessionId 不一致。');
      page.session = session;
      this.sessions.set(sessionId, session);
    }
    if (typeof detail.nextCursor === 'string') page.nextCursor = detail.nextCursor;
    return page;
  }

  async getRunReplay(runId: string): Promise<RunReplay> {
    const response = await apiFetch(`/api/v1/runtime-events/runs/${encodeURIComponent(runId)}`, { headers: { Accept: 'application/json' } });
    const replay = mapHistoricalRun(await readEnvelope<RuntimeRunResponse>(response));
    if (replay.run.runId !== runId) throw malformedResponse('历史 Run 详情与请求的 runId 不一致。');
    return replay;
  }

  async listDesktopControls(sessionId: string): Promise<DesktopControlPayload[]> {
    const response = await apiFetch(`/api/v1/runtime-events/sessions/${encodeURIComponent(sessionId)}/desktop-controls`,
      { headers: { Accept: 'application/json' } });
    return readEnvelope<DesktopControlPayload[]>(response);
  }

  async completeDesktopControl(sessionId: string, controlId: string): Promise<DesktopControlPayload> {
    const response = await apiFetch(`/api/v1/runtime-events/sessions/${encodeURIComponent(sessionId)}/desktop-controls/${encodeURIComponent(controlId)}/complete`, {
      method: 'POST', headers: { Accept: 'application/json' },
    });
    return readEnvelope<DesktopControlPayload>(response);
  }

  async resumeDesktopControl(sessionId: string, resumeRequestId: string, agentId: string): Promise<RunSummary> {
    const response = await apiFetch(`/api/v1/runtime-events/sessions/${encodeURIComponent(sessionId)}/desktop-controls/resume`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ resumeRequestId }),
    });
    if (!response.ok) {
      await readEnvelope<never>(response);
    }
    if (!response.body) throw malformedResponse('续跑连接不可读取，请重试。');
    const runId = response.headers.get('X-Run-Id');
    const requestId = response.headers.get('X-Request-Id');
    if (!runId || !requestId) {
      await response.body.cancel();
      throw malformedResponse('续跑连接缺少 Run 关联信息。');
    }
    const run: RunSummary = { runId, requestId, sessionId, agentId, task: '', status: 'CONNECTING',
      startedAt: new Date().toISOString() };
    this.streams.set(runId, { response, run });
    return run;
  }

  /** T-09 查询 Run 的问题；未知字段一律丢弃，跨 Run 条目不得进入当前 Run 的界面。 */
  async listUserInputs(runId: string): Promise<UserInputRequestDetails[]> {
    const response = await apiFetch(`/api/v1/runtime-events/runs/${encodeURIComponent(runId)}/user-inputs`,
      { headers: { Accept: 'application/json' } });
    const data = await readEnvelope<unknown>(response);
    if (!Array.isArray(data)) throw malformedResponse('问题列表返回了无效数据。');
    return data.flatMap((item): UserInputRequestDetails[] => {
      if (!item || typeof item !== 'object') return [];
      const request = mapUserInputRequest(item as RuntimeUserInputResponse);
      return request && request.runId === runId ? [request] : [];
    });
  }

  /**
   * T-116 会话级待答问题：补上首屏分页之外或等待事件被回放裁剪的 Run。
   * 只接受与请求 sessionId 严格一致的条目；未知字段沿用 mapUserInputRequest 白名单丢弃。
   */
  async listPendingUserInputs(sessionId: string): Promise<UserInputRequestDetails[]> {
    const response = await apiFetch(`/api/v1/runtime-events/sessions/${encodeURIComponent(sessionId)}/user-inputs`,
      { headers: { Accept: 'application/json' } });
    const data = await readEnvelope<unknown>(response);
    if (!Array.isArray(data)) throw malformedResponse('待回答问题列表返回了无效数据。');
    return data.flatMap((item): UserInputRequestDetails[] => {
      if (!item || typeof item !== 'object') return [];
      const request = mapUserInputRequest(item as RuntimeUserInputResponse);
      return request && request.sessionId === sessionId ? [request] : [];
    });
  }

  /** T-09 回答：幂等由服务端保证；缺少 resumeRequestId 按失败处理，不猜续跑参数。 */
  async answerUserInput(sessionId: string, requestId: string, answer: UserInputAnswerCommand): Promise<UserInputAnswerAck> {
    let response: Response;
    try {
      response = await apiFetch(`/api/v1/runtime-events/sessions/${encodeURIComponent(sessionId)}/user-inputs/${encodeURIComponent(requestId)}/answer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        // 多题走 answers；旧单题继续用 optionId+text（后端两者都兼容，歧义时以 answers 优先）。
        body: JSON.stringify(answer.answers
          ? { answers: answer.answers }
          : { optionId: answer.optionId ?? null, text: answer.text ?? null }),
      });
    } catch (cause) {
      if (isAppError(cause)) throw cause;
      throw networkFailure('网络连接中断，回答没有提交成功。请检查网络后重试。');
    }
    const data = await readEnvelope<RuntimeUserInputAnswerResponse>(response);
    const resumeRequestId = stringValue(data?.resumeRequestId).trim();
    if (data?.requestId !== requestId || data?.status !== 'ANSWERED') {
      throw malformedResponse('回答结果与请求的问题不一致。');
    }
    if (!resumeRequestId) throw malformedResponse('回答已提交，但服务端未返回续跑标识。');
    return { requestId, status: 'ANSWERED', resumeRequestId };
  }

  /** T-09 续跑：沿用桌面接管模式，返回新 Run 后由 Provider 订阅事件。 */
  async resumeUserInput(sessionId: string, resumeRequestId: string, agentId?: string): Promise<RunSummary> {
    let response: Response;
    try {
      response = await apiFetch(`/api/v1/runtime-events/sessions/${encodeURIComponent(sessionId)}/user-inputs/resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify({ resumeRequestId, agentId: agentId ?? null }),
      });
    } catch (cause) {
      if (isAppError(cause)) throw cause;
      throw networkFailure('网络连接中断，回答已保存但运行未能继续。请重试。');
    }
    if (!response.ok) {
      await readEnvelope<never>(response);
    }
    if (!response.body) throw malformedResponse('续跑连接不可读取，请重试。');
    const runId = response.headers.get('X-Run-Id');
    const requestId = response.headers.get('X-Request-Id');
    if (!runId || !requestId) {
      await response.body.cancel();
      throw malformedResponse('续跑连接缺少 Run 关联信息。');
    }
    const run: RunSummary = {
      runId,
      requestId,
      sessionId,
      agentId: agentId ?? '',
      task: '',
      status: 'CONNECTING',
      startedAt: new Date().toISOString(),
    };
    this.streams.set(runId, { response, run });
    return run;
  }

  private ensureSession(sessionId: string, task = '新建对话'): SessionSummary {
    const current = this.sessions.get(sessionId);
    const next = {
      sessionId,
      title: current?.runCount ? current.title : task.slice(0, 22),
      updatedAt: new Date().toISOString(),
      runCount: current?.runCount ?? 0,
      messageCount: current?.messageCount ?? 0,
      pinned: current?.pinned ?? false,
      archived: current?.archived ?? false,
    };
    this.sessions.set(sessionId, next);
    return next;
  }
}
