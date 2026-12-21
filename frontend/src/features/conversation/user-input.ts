import type {
  RunSummary, RunWaitingUserInputPayload, RuntimeEvent, UserInputOption, UserInputRequest, UserInputStatus,
} from '@/domain/runtime/types';
import type { UserInputAnswerItem, UserInputQuestion } from '@/gateways/RuntimeDataSource';
import { isAppError, RUN_IN_PROGRESS_MESSAGE, runInProgressDetails, toAppError } from '@/gateways/app-error';

/** Provider 保存的查询状态：ERROR 时界面只能重试，不能把等待 Run 当作完成。 */
export interface UserInputQueryState {
  state: 'LOADING' | 'READY' | 'ERROR';
  error?: unknown;
}

/** 对话/输入区共享的只读投影；回答表单状态由 Dock 自身持有。 */
export interface UserInputSnapshot {
  requestId: string;
  runId: string;
  sessionId: string;
  kind: string;
  question: string;
  options: UserInputOption[];
  allowFreeText: boolean;
  /** T-88：后端多题快照；缺失表示旧单题响应，Dock 继续走原单题布局。 */
  questions?: UserInputQuestion[];
  /** 多题回答（已回答后供逐题摘要）；旧单题仍用 answerOptionId/answerText。 */
  answers?: UserInputAnswerItem[];
  expiresAt?: string;
  status: UserInputStatus;
  answerOptionId?: string;
  answerText?: string;
  resumeRequestId?: string;
  resumeRunId?: string;
  loadState: 'IDLE' | 'LOADING' | 'READY' | 'ERROR';
  loadError?: unknown;
  answerError?: unknown;
  submitting: boolean;
}

/** 用户可见文本去控制字符；保留换行与制表符，避免 no-control-regex 绕过。 */
function stripControlCharacters(value: string): string {
  let result = '';
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127)) result += character;
  }
  return result;
}

function cleanText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = stripControlCharacters(value).trim();
  return text ? text.slice(0, max) : undefined;
}

function sanitizeOptions(value: unknown): UserInputOption[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): UserInputOption[] => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const candidate = item as { id?: unknown; label?: unknown; description?: unknown };
    const id = cleanText(candidate.id, 64);
    const label = cleanText(candidate.label, 80);
    if (!id || !label) return [];
    const description = cleanText(candidate.description, 200);
    return [description ? { id, label, description } : { id, label }];
  }).slice(0, 6);
}

const USER_INPUT_STATUSES: readonly UserInputStatus[] = ['PENDING', 'ANSWERED', 'EXPIRED', 'CANCELLED'];

function sanitizeStatus(value: unknown): UserInputStatus | undefined {
  return typeof value === 'string' && (USER_INPUT_STATUSES as readonly string[]).includes(value)
    ? value as UserInputStatus : undefined;
}

function sanitizeQuestions(value: unknown): UserInputQuestion[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const questions = value.slice(0, 4).flatMap((item): UserInputQuestion[] => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const candidate = item as {
      id?: unknown; header?: unknown; question?: unknown; options?: unknown; multiSelect?: unknown; allowOther?: unknown;
    };
    const id = cleanText(candidate.id, 64);
    const question = cleanText(candidate.question, 2000);
    if (!id || !question) return [];
    const header = cleanText(candidate.header, 20);
    return [{
      id,
      ...(header ? { header } : {}),
      question,
      options: sanitizeOptions(candidate.options),
      multiSelect: candidate.multiSelect === true,
      allowOther: candidate.allowOther !== false,
    }];
  });
  return questions.length > 0 ? questions : undefined;
}

function sanitizeAnswers(value: unknown): UserInputAnswerItem[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const answers = value.slice(0, 4).flatMap((item): UserInputAnswerItem[] => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const candidate = item as { questionId?: unknown; optionIds?: unknown; text?: unknown };
    const questionId = cleanText(candidate.questionId, 64);
    if (!questionId) return [];
    const optionIds = Array.isArray(candidate.optionIds)
      ? candidate.optionIds.slice(0, 6).flatMap((id): string[] => {
        const optionId = cleanText(id, 64);
        return optionId ? [optionId] : [];
      })
      : [];
    const text = cleanText(candidate.text, 10000);
    return [{
      questionId,
      ...(optionIds.length > 0 ? { optionIds } : {}),
      ...(text ? { text } : {}),
    }];
  });
  return answers.length > 0 ? answers : undefined;
}

/** 终态问题状态优先于 PENDING，避免本地已回答被陈旧查询或回放事件覆盖回等待。 */
export function preferUserInputStatus(...states: Array<UserInputStatus | undefined>): UserInputStatus | undefined {
  for (const state of states) if (state && state !== 'PENDING') return state;
  return states.find((state): state is UserInputStatus => Boolean(state));
}

function firstAnswerOptionId(answers?: UserInputAnswerItem[]): string | undefined {
  return answers?.find((answer) => answer.optionIds?.length)?.optionIds?.[0];
}

function firstAnswerText(answers?: UserInputAnswerItem[]): string | undefined {
  return answers?.map((answer) => answer.text?.trim()).find((text): text is string => Boolean(text));
}

interface WaitingEventInput {
  requestId: string;
  kind?: string;
  question?: string;
  options: UserInputOption[];
  allowFreeText: boolean;
  /** 等待事件（实时或回放）可携带的多题快照；查询结果只做缺失补齐。 */
  questions?: UserInputQuestion[];
  answers?: UserInputAnswerItem[];
  expiresAt?: string;
  requestStatus?: UserInputStatus;
  answeredAt?: string;
  resumeRequestId?: string;
  resumeRunId?: string;
}

/** 只有带非空 requestId 的等待事件才是 HITL；无 requestId 仍由桌面接管卡片处理。 */
export function readWaitingUserInputEvent(event: RuntimeEvent): WaitingEventInput | undefined {
  if (event.eventType !== 'RUN_WAITING_USER_INPUT') return undefined;
  const payload = event.payload as Partial<RunWaitingUserInputPayload>;
  const requestId = cleanText(payload?.requestId, 64);
  if (!requestId) return undefined;
  const kind = cleanText(payload.kind, 32);
  const question = cleanText(payload.question, 2000);
  const expiresAt = typeof payload.expiresAt === 'string' && Number.isFinite(Date.parse(payload.expiresAt))
    ? payload.expiresAt : undefined;
  const answeredAt = typeof payload.answeredAt === 'string' && Number.isFinite(Date.parse(payload.answeredAt))
    ? payload.answeredAt : undefined;
  const questions = sanitizeQuestions(payload.questions);
  const answers = sanitizeAnswers(payload.answers);
  return {
    requestId,
    kind,
    question,
    options: sanitizeOptions(payload.options),
    // 契约缺省为 true；只有明确 false 才隐藏自由文本。
    allowFreeText: payload.allowFreeText !== false,
    expiresAt,
    requestStatus: sanitizeStatus(payload.requestStatus),
    answeredAt,
    resumeRequestId: cleanText(payload.resumeRequestId, 64),
    resumeRunId: cleanText(payload.resumeRunId, 64),
    ...(questions ? { questions } : {}),
    ...(answers ? { answers } : {}),
  };
}

function overlayRequest(base: WaitingEventInput, request: UserInputRequest): WaitingEventInput {
  // 多题字段由网关在 UserInputRequestDetails 上补齐；旧单题响应没有这两个字段。
  const details = request as UserInputRequest & {
    questions?: UserInputQuestion[];
    answers?: UserInputAnswerItem[];
  };
  const questions = details.questions?.length ? details.questions : base.questions;
  const answers = details.answers?.length ? details.answers : base.answers;
  return {
    ...base,
    requestId: request.requestId,
    kind: request.kind ?? base.kind,
    question: request.question || base.question,
    options: request.options ?? base.options,
    allowFreeText: request.allowFreeText,
    ...(questions?.length ? { questions } : {}),
    ...(answers?.length ? { answers } : {}),
    expiresAt: request.expiresAt ?? base.expiresAt,
    requestStatus: preferUserInputStatus(request.status, base.requestStatus),
    answeredAt: request.answeredAt ?? base.answeredAt,
    resumeRequestId: request.resumeRequestId ?? base.resumeRequestId,
    resumeRunId: request.resumeRunId ?? base.resumeRunId,
  };
}

export function deriveRunUserInput(
  run: RunSummary,
  events: RuntimeEvent[],
  requestsByRequestId: Record<string, UserInputRequest>,
  queryByRunId: Record<string, UserInputQueryState | undefined>,
  answerErrorsByRequestId: Record<string, unknown>,
  answeringRequestIds: ReadonlySet<string>,
): UserInputSnapshot | undefined {
  const waitingEvent = [...events].reverse().find((item) => item.eventType === 'RUN_WAITING_USER_INPUT');
  if (!waitingEvent) return undefined;
  const base = readWaitingUserInputEvent(waitingEvent);
  if (!base) return undefined;
  const request = requestsByRequestId[base.requestId];
  const merged = request ? overlayRequest(base, request) : base;
  const query = queryByRunId[run.runId];
  const status: UserInputStatus = merged.requestStatus
    ?? (merged.answers?.length ? 'ANSWERED' : 'PENDING');
  const expiredLocally = status === 'PENDING' && merged.expiresAt !== undefined
    && Date.parse(merged.expiresAt) <= Date.now();
  const effectiveStatus: UserInputStatus = run.status === 'CANCELLED' && status === 'PENDING'
    ? 'CANCELLED'
    : expiredLocally ? 'EXPIRED' : status;

  return {
    requestId: merged.requestId,
    runId: run.runId,
    sessionId: run.sessionId,
    kind: merged.kind ?? 'QUESTION',
    question: merged.question ?? '',
    options: merged.options,
    allowFreeText: merged.allowFreeText,
    ...(merged.questions ? { questions: merged.questions } : {}),
    ...(merged.answers ? { answers: merged.answers } : {}),
    expiresAt: merged.expiresAt,
    status: effectiveStatus,
    answerOptionId: request?.answerOptionId ?? firstAnswerOptionId(merged.answers),
    answerText: request?.answerText ?? firstAnswerText(merged.answers),
    resumeRequestId: request?.resumeRequestId ?? merged.resumeRequestId,
    resumeRunId: request?.resumeRunId ?? merged.resumeRunId,
    loadState: query?.state ?? (request ? 'READY' : 'IDLE'),
    loadError: query?.error,
    answerError: answerErrorsByRequestId[merged.requestId],
    submitting: answeringRequestIds.has(merged.requestId),
  };
}

/** 会话级待答问题自带 runId/sessionId，可直接构建 Dock 投影，不依赖 Run/事件是否在首屏快照中。 */
function deriveRequestUserInput(
  request: UserInputRequest,
  answerErrorsByRequestId: Record<string, unknown>,
  answeringRequestIds: ReadonlySet<string>,
): UserInputSnapshot {
  const details = request as UserInputRequest & {
    questions?: UserInputQuestion[];
    answers?: UserInputAnswerItem[];
  };
  const expiredLocally = request.status === 'PENDING' && request.expiresAt !== undefined
    && Date.parse(request.expiresAt) <= Date.now();
  return {
    requestId: request.requestId,
    runId: request.runId,
    sessionId: request.sessionId,
    kind: request.kind ?? 'QUESTION',
    question: request.question,
    options: request.options ?? [],
    allowFreeText: request.allowFreeText,
    ...(details.questions?.length ? { questions: details.questions } : {}),
    ...(details.answers?.length ? { answers: details.answers } : {}),
    ...(request.expiresAt ? { expiresAt: request.expiresAt } : {}),
    status: expiredLocally ? 'EXPIRED' : request.status,
    answerOptionId: request.answerOptionId,
    answerText: request.answerText,
    resumeRequestId: request.resumeRequestId,
    resumeRunId: request.resumeRunId,
    // 会话级查询返回的就是服务端当前状态，无需再等 Run 级查询。
    loadState: 'READY',
    answerError: answerErrorsByRequestId[request.requestId],
    submitting: answeringRequestIds.has(request.requestId),
  };
}

/**
 * T-116：等待事件可能被首屏分页/回放裁剪，或 Run 不在当前快照。
 * 传入 sessionId 时，用会话级 PENDING 请求补全投影：
 * - Run 在快照但缺少等待事件：按 runId 关联；
 * - Run 不在快照：仍按 request 自带 runId 生成投影，由 Dock 直接用 request 身份回答。
 */
export function deriveSessionUserInputs(
  runIds: string[],
  runsById: Record<string, RunSummary>,
  eventsByRunId: Record<string, RuntimeEvent[]>,
  requestsByRequestId: Record<string, UserInputRequest>,
  queryByRunId: Record<string, UserInputQueryState | undefined>,
  answerErrorsByRequestId: Record<string, unknown>,
  answeringRequestIds: ReadonlySet<string>,
  sessionId?: string,
): Record<string, UserInputSnapshot> {
  const snapshots: Record<string, UserInputSnapshot> = {};
  const pendingByRunId = new Map<string, UserInputRequest>();
  if (sessionId) {
    Object.values(requestsByRequestId).forEach((request) => {
      if (request.sessionId === sessionId && request.status === 'PENDING') pendingByRunId.set(request.runId, request);
    });
  }
  runIds.forEach((runId) => {
    const run = runsById[runId];
    if (!run) return;
    let snapshot = deriveRunUserInput(run, eventsByRunId[runId] ?? [], requestsByRequestId,
      queryByRunId, answerErrorsByRequestId, answeringRequestIds);
    if (!snapshot) {
      const pending = pendingByRunId.get(runId);
      // 只补服务端仍判定为等待中的 Run；其它状态不把旧问题重新弹成可回答表单。
      if (pending && (run.status === 'WAITING_USER_INPUT' || run.status === 'RUNNING')) {
        snapshot = deriveRequestUserInput(pending, answerErrorsByRequestId, answeringRequestIds);
      }
    }
    if (snapshot) snapshots[runId] = snapshot;
  });
  if (sessionId) {
    const knownRunIds = new Set(runIds);
    pendingByRunId.forEach((request) => {
      if (knownRunIds.has(request.runId) || snapshots[request.runId]) return;
      snapshots[request.runId] = deriveRequestUserInput(request, answerErrorsByRequestId, answeringRequestIds);
    });
  }
  return snapshots;
}

/** 输入区 Dock 只服务于当前等待中的 Run；已回答/已停止由对话标记接管。 */
export function selectActiveUserInput(
  runIds: string[],
  runsById: Record<string, RunSummary>,
  snapshots: Record<string, UserInputSnapshot>,
  sessionId?: string,
): UserInputSnapshot | undefined {
  for (let index = runIds.length - 1; index >= 0; index -= 1) {
    const runId = runIds[index];
    const snapshot = snapshots[runId];
    const run = runsById[runId];
    if (!snapshot || !run || run.status !== 'WAITING_USER_INPUT') continue;
    // 只有真正仍待答或已过期的问题进入 Dock；已回答快照即使详情查询失败也不重新弹出表单。
    if (snapshot.status === 'PENDING' || snapshot.status === 'EXPIRED') {
      return snapshot;
    }
  }
  // Run 不在当前快照/缓存：仍展示会话级待答 Dock；不伪造 Run，回答与续跑只用 request 自带身份。
  if (sessionId) {
    const known = new Set(runIds);
    const orphan = Object.values(snapshots).filter((snapshot) =>
      snapshot.sessionId === sessionId && !known.has(snapshot.runId) && !runsById[snapshot.runId]
      && (snapshot.status === 'PENDING' || snapshot.status === 'EXPIRED'));
    return orphan.at(-1);
  }
  return undefined;
}

export type UserInputRequestDetails = UserInputRequest & {
  questions?: UserInputQuestion[];
  answers?: UserInputAnswerItem[];
};

/**
 * 同一 requestId 的服务端响应与本地状态合并：
 * - 本地终态（ANSWERED/CANCELLED/EXPIRED）不被陈旧 PENDING 结果覆盖；
 * - 服务端终态覆盖本地 PENDING，但保留本地已有的续跑字段/回答摘要；
 * - 缺失的多题题干只补不清空。
 */
export function mergeUserInputRequest(
  existing: UserInputRequestDetails | undefined,
  incoming: UserInputRequestDetails,
): UserInputRequestDetails {
  if (!existing) return incoming;
  const existingTerminal = existing.status !== 'PENDING';
  const incomingPending = incoming.status === 'PENDING';
  const base = existingTerminal && incomingPending ? existing : incoming;
  const fallback = base === existing ? incoming : existing;
  const questions = base.questions?.length ? base.questions : fallback.questions;
  const answers = base.answers?.length ? base.answers : fallback.answers;
  return {
    ...fallback,
    ...base,
    ...(questions?.length ? { questions } : {}),
    ...(answers?.length ? { answers } : {}),
    ...(!base.resumeRequestId && fallback.resumeRequestId ? { resumeRequestId: fallback.resumeRequestId } : {}),
    ...(!base.resumeRunId && fallback.resumeRunId ? { resumeRunId: fallback.resumeRunId } : {}),
    ...(!base.answeredAt && fallback.answeredAt ? { answeredAt: fallback.answeredAt } : {}),
    ...(!base.answerOptionId && fallback.answerOptionId ? { answerOptionId: fallback.answerOptionId } : {}),
    ...(!base.answerText && fallback.answerText ? { answerText: fallback.answerText } : {}),
  };
}

function clipLabel(value: string, max = 40): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

/** 多题回答按题目顺序逐题摘要；旧单题仍返回原选项/文本摘要。 */
export function answeredSummary(snapshot: Pick<UserInputSnapshot,
  'answerOptionId' | 'answerText' | 'options' | 'questions' | 'answers'>): string {
  if (snapshot.questions?.length && snapshot.answers?.length) {
    return snapshot.questions.map((question, index) => {
      const answer = snapshot.answers!.find((item) => item.questionId === question.id);
      const labels = (answer?.optionIds ?? []).map((optionId) =>
        question.options.find((option) => option.id === optionId)?.label ?? optionId);
      const text = answer?.text?.trim();
      const value = [...labels, text].filter(Boolean).join('、') || '未作答';
      return `${index + 1}. ${question.header || clipLabel(question.question)}：${value}`;
    }).join('；');
  }
  if (snapshot.answerOptionId) {
    const option = snapshot.options.find((item) => item.id === snapshot.answerOptionId);
    if (option) return option.label;
  }
  const text = snapshot.answerText?.trim();
  if (!text) return '已提交回答';
  return text.length > 80 ? `${text.slice(0, 80)}…` : text;
}

function formatClock(value: number): string {
  return new Date(value).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

/** 到期说明：过期后给出具体时间，未过期给出剩余时长。 */
export function describeExpiry(expiresAt?: string, now = Date.now()): string | undefined {
  if (!expiresAt) return undefined;
  const target = Date.parse(expiresAt);
  if (!Number.isFinite(target)) return undefined;
  if (target <= now) return `已于 ${formatClock(target)} 过期`;
  const remaining = target - now;
  const minutes = Math.max(1, Math.ceil(remaining / 60_000));
  if (minutes < 60) return `还剩 ${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `还剩 ${hours} 小时 ${rest} 分钟` : `还剩 ${hours} 小时`;
}

export type AnswerErrorKind = 'CONFLICT' | 'NOT_FOUND' | 'NETWORK' | 'OTHER';

export interface AnswerErrorPresentation {
  kind: AnswerErrorKind;
  message: string;
  /** 409/404 后问题状态不再可信：锁定输入，提供刷新状态与停止。 */
  locked: boolean;
  retryable: boolean;
}

/** 不自动重试；把 AppError 转成任务规定的文案与下一步。 */
export function presentAnswerError(error: unknown): AnswerErrorPresentation {
  if (isAppError(error)) {
    // 并发会话门不是“问题已结束”：不锁定输入，等待已有 Run 结束后可重试。
    if (runInProgressDetails(error)) {
      return { kind: 'CONFLICT', message: RUN_IN_PROGRESS_MESSAGE, locked: false, retryable: true };
    }
    if (error.status === 409) {
      return {
        kind: 'CONFLICT',
        message: '该问题已结束，可能已在其他页面回答。请刷新后查看当前状态。',
        locked: true,
        retryable: false,
      };
    }
    if (error.status === 404) {
      return {
        kind: 'NOT_FOUND',
        message: '问题已失效或会话已更新：问题不存在或已被删除。它可能属于其他账号，或已经被清理。',
        locked: true,
        retryable: false,
      };
    }
    if (error.status === 0 || error.code === 'NETWORK_ERROR') {
      return {
        kind: 'NETWORK',
        message: '网络连接中断，回答没有提交成功。请检查网络后重试。',
        locked: false,
        retryable: true,
      };
    }
    return { kind: 'OTHER', message: error.message, locked: false, retryable: error.retryable };
  }
  const fallback = toAppError(error);
  return { kind: 'OTHER', message: fallback.message, locked: false, retryable: false };
}

/**
 * 续跑失败时回答已经保存，不能再复用“回答没有提交成功”的文案。
 * 网络/续跑错误由网关给出真实说明；409 说明问题已不可续跑，需要以服务端状态为准。
 */
export function presentResumeError(error: unknown): string {
  const appError = isAppError(error) ? error : toAppError(error);
  if (runInProgressDetails(appError)) {
    return '回答已保存，但当前会话已有运行中的任务；请等待完成或停止后重试继续。';
  }
  if (appError.status === 404) return '问题已失效或会话已更新，无法继续。已刷新运行状态。';
  if (appError.status === 409) return '该问题已结束，无法继续。已刷新运行状态。';
  return appError.message.trim() || '回答已保存，但运行未能继续。请重试。';
}

/** T-88：多题草稿按 questionId 保存，并记住当前步；旧单题仍只存 optionId/text。 */
export interface UserInputDraftAnswer {
  questionId: string;
  optionIds?: string[];
  text?: string;
}

export interface UserInputDraft {
  optionId?: string;
  text?: string;
  currentIndex?: number;
  /** 多题最远可回看步：未访问题号禁用，刷新后仍保留已访范围。 */
  maxVisited?: number;
  answers?: UserInputDraftAnswer[];
}

function draftKey(requestId: string): string {
  return `whatuwish:hitl-draft:${requestId}`;
}

function readDraftAnswers(value: unknown): UserInputDraftAnswer[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const answers = value.slice(0, 4).flatMap((item): UserInputDraftAnswer[] => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const candidate = item as { questionId?: unknown; optionIds?: unknown; text?: unknown };
    if (typeof candidate.questionId !== 'string' || !candidate.questionId.trim()) return [];
    const optionIds = Array.isArray(candidate.optionIds)
      ? candidate.optionIds.filter((id): id is string => typeof id === 'string' && Boolean(id.trim())).slice(0, 6)
      : undefined;
    return [{
      questionId: candidate.questionId,
      ...(optionIds?.length ? { optionIds } : {}),
      ...(typeof candidate.text === 'string' ? { text: candidate.text } : {}),
    }];
  });
  return answers.length > 0 ? answers : undefined;
}

export function readUserInputDraft(requestId: string): UserInputDraft {
  try {
    const raw = window.localStorage.getItem(draftKey(requestId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as {
      optionId?: unknown; text?: unknown; currentIndex?: unknown; maxVisited?: unknown; answers?: unknown;
    };
    const answers = readDraftAnswers(parsed.answers);
    return {
      optionId: typeof parsed.optionId === 'string' ? parsed.optionId : undefined,
      text: typeof parsed.text === 'string' ? parsed.text : undefined,
      ...(typeof parsed.currentIndex === 'number' && Number.isInteger(parsed.currentIndex) && parsed.currentIndex >= 0
        ? { currentIndex: parsed.currentIndex } : {}),
      ...(typeof parsed.maxVisited === 'number' && Number.isInteger(parsed.maxVisited) && parsed.maxVisited >= 0
        ? { maxVisited: parsed.maxVisited } : {}),
      ...(answers ? { answers } : {}),
    };
  } catch {
    return {};
  }
}

export function writeUserInputDraft(requestId: string, draft: UserInputDraft): void {
  try {
    const hasAnswers = draft.answers?.some((answer) =>
      (answer.optionIds?.length ?? 0) > 0 || Boolean(answer.text?.trim()));
    const hasStep = (typeof draft.currentIndex === 'number' && draft.currentIndex > 0)
      || (typeof draft.maxVisited === 'number' && draft.maxVisited > 0);
    if (!draft.optionId && !draft.text && !hasAnswers && !hasStep) {
      window.localStorage.removeItem(draftKey(requestId));
    } else {
      window.localStorage.setItem(draftKey(requestId), JSON.stringify(draft));
    }
  } catch {
    // 本地存储不可用时只影响刷新恢复，不阻塞回答。
  }
}

export function clearUserInputDraft(requestId: string): void {
  try { window.localStorage.removeItem(draftKey(requestId)); } catch { /* 同上。 */ }
}

export const USER_INPUT_DOCK_FOCUS_EVENT = 'whatuwish:focus-user-input-dock';

/** 暂停标记 / 检查器只移动焦点或展开 Dock，不提交回答。 */
export function requestUserInputDockFocus(): void {
  window.dispatchEvent(new CustomEvent(USER_INPUT_DOCK_FOCUS_EVENT));
}

export const COMPOSER_FOCUS_EVENT = 'whatuwish:focus-composer-input';

// Dock 与普通输入框在提交成功时可能同帧替换：事件 + 短时 token 双保险，避免焦点落到 body。
let composerFocusRequestedAt = 0;

/**
 * T-20261214-203：只派发焦点事件，不写一次性 token。
 * 跨路由进入时 TaskComposer 尚未挂载，token 会在 StrictMode 双挂载中被提前消费；
 * ChatPage 在 READY 后调用本函数，由已挂载的 TaskComposer 监听并稳定交付焦点。
 */
export function dispatchComposerFocusEvent(): void {
  try { window.dispatchEvent(new CustomEvent(COMPOSER_FOCUS_EVENT)); } catch { /* 非浏览器环境忽略。 */ }
}

/** Dock 回答成功/停止后请求把焦点还给普通输入框；TaskComposer 挂载时也会消费该请求。 */
export function requestComposerFocus(): void {
  composerFocusRequestedAt = Date.now();
  try { window.dispatchEvent(new CustomEvent(COMPOSER_FOCUS_EVENT)); } catch { /* 非浏览器环境忽略。 */ }
}

export function consumeComposerFocusRequest(maxAgeMs = 5_000): boolean {
  if (!composerFocusRequestedAt) return false;
  const fresh = Date.now() - composerFocusRequestedAt <= maxAgeMs;
  composerFocusRequestedAt = 0;
  return fresh;
}
