/** T-02 冻结契约：所有 HTTP 失败统一为 AppError，保留状态、业务码、可重试性、动作与 traceId。 */

export type AppErrorAction = 'LOGIN' | 'RETRY' | 'BACK' | 'FIX_INPUT' | 'CONTACT_SUPPORT' | 'REFRESH';

/** 409 RUN_IN_PROGRESS 的已有活跃 Run 身份；只允许 api-envelope 白名单填充这两个字段。 */
export interface AppErrorDetails {
  activeRunId?: string;
  activeSessionId?: string;
}

/** 并发冲突的安全文案；后端 message 只作兜底，界面固定使用该句。 */
export const RUN_IN_PROGRESS_MESSAGE = '当前会话已有运行中的任务，请等待完成或先停止';

export interface AppErrorInput {
  status: number;
  code: string;
  message: string;
  retryable?: boolean;
  action?: AppErrorAction;
  traceId?: string;
  details?: AppErrorDetails;
}

const ACTIONS = new Set<AppErrorAction>(['LOGIN', 'RETRY', 'BACK', 'FIX_INPUT', 'CONTACT_SUPPORT', 'REFRESH']);

export class AppError extends Error {
  readonly status: number;
  /** error.code；缺省回退 HTTP_<status>。AUTH_FAILED 必须原样保留。 */
  readonly code: string;
  readonly retryable: boolean;
  readonly action?: AppErrorAction;
  readonly traceId?: string;
  readonly details?: AppErrorDetails;

  constructor(input: AppErrorInput) {
    super(input.message);
    this.name = 'AppError';
    this.status = input.status;
    this.code = input.code;
    this.retryable = input.retryable ?? false;
    this.action = input.action;
    this.traceId = input.traceId;
    this.details = input.details;
  }
}

/**
 * 只有 409 且带活跃 Run 身份才是“已有任务在跑”的并发冲突。
 * 普通 409 没有 details，仍按既有 CONFLICT/REFRESH 处理。
 */
export function runInProgressDetails(error: unknown): AppErrorDetails | undefined {
  if (!isAppError(error) || error.status !== 409 || !error.details) return undefined;
  if (!error.details.activeRunId && !error.details.activeSessionId) return undefined;
  return error.details;
}

/** 打开已有活跃 Run 的唯一 URL 约定；缺少会话身份时无法定位，返回 undefined。 */
export function activeRunPath(details: AppErrorDetails | undefined): string | undefined {
  const sessionId = details?.activeSessionId;
  if (!sessionId) return undefined;
  const params = new URLSearchParams();
  if (details?.activeRunId) params.set('run', details.activeRunId);
  params.set('panel', 'process');
  return `/c/${encodeURIComponent(sessionId)}?${params.toString()}`;
}

export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError;
}

/** 非 AppError（如编程错误）也收敛为可展示的 AppError，避免页面拿到裸字符串。 */
export function toAppError(cause: unknown): AppError {
  if (isAppError(cause)) return cause;
  return new AppError({
    status: 0,
    code: 'INTERNAL',
    // 非契约错误可能带内部实现信息，不向界面透出原文。
    message: '请求失败，请稍后重试。',
    retryable: false,
    action: 'CONTACT_SUPPORT',
  });
}

/** 上游返回了无法解析的数据；可立即重试。 */
export function malformedResponse(message = '服务返回的数据无法解析，请重试。'): AppError {
  return new AppError({
    status: 502,
    code: 'UPSTREAM_UNAVAILABLE',
    message,
    retryable: true,
    action: 'RETRY',
  });
}

export function normalizeAction(value: unknown): AppErrorAction | undefined {
  return typeof value === 'string' && ACTIONS.has(value as AppErrorAction) ? value as AppErrorAction : undefined;
}

const MESSAGE_BY_CODE: Record<string, string> = {
  VALIDATION_FAILED: '请求参数有误，请检查后重试',
  AUTH_REQUIRED: '请先登录',
  AUTH_EXPIRED: '登录已过期，请重新登录',
  AUTH_FAILED: '登录名或密码错误',
  FORBIDDEN: '你没有访问此资源的权限',
  NOT_FOUND: '内容不存在或已被删除',
  METHOD_NOT_ALLOWED: '当前操作不被支持',
  CONFLICT: '数据状态已变化，请刷新后查看',
  RUN_NOT_CANCELLABLE: '该运行已结束，无法停止',
  FILE_TOO_LARGE: '文件超过大小限制',
  UNSUPPORTED_MEDIA_TYPE: '不支持的内容类型',
  RATE_LIMITED: '请求过于频繁，请稍后重试',
  UPSTREAM_UNAVAILABLE: '服务暂时不可用，请重试',
  FEATURE_UNAVAILABLE: '当前功能未开放',
  INTERNAL: '服务出现异常，请联系支持',
};

const ACTION_BY_CODE: Record<string, AppErrorAction> = {
  VALIDATION_FAILED: 'FIX_INPUT',
  AUTH_REQUIRED: 'LOGIN',
  AUTH_EXPIRED: 'LOGIN',
  AUTH_FAILED: 'FIX_INPUT',
  FORBIDDEN: 'BACK',
  NOT_FOUND: 'BACK',
  METHOD_NOT_ALLOWED: 'BACK',
  CONFLICT: 'REFRESH',
  RUN_NOT_CANCELLABLE: 'BACK',
  FILE_TOO_LARGE: 'FIX_INPUT',
  UNSUPPORTED_MEDIA_TYPE: 'FIX_INPUT',
  RATE_LIMITED: 'RETRY',
  UPSTREAM_UNAVAILABLE: 'RETRY',
  FEATURE_UNAVAILABLE: 'BACK',
  INTERNAL: 'CONTACT_SUPPORT',
};

export function defaultMessageFor(code: string, status: number): string {
  return MESSAGE_BY_CODE[code] ?? defaultMessageForStatus(status);
}

function defaultMessageForStatus(status: number): string {
  if (status === 400) return '请求参数有误，请检查后重试';
  if (status === 401) return '请先登录';
  if (status === 403) return '你没有访问此资源的权限';
  if (status === 404) return '内容不存在或已被删除';
  if (status === 405) return '当前操作不被支持';
  if (status === 409) return '数据状态已变化，请刷新后查看';
  if (status === 413) return '文件超过大小限制';
  if (status === 415) return '不支持的内容类型';
  if (status === 429) return '请求过于频繁，请稍后重试';
  if (status >= 500) return '服务暂时不可用，请重试';
  return '请求失败，请稍后重试';
}

export function defaultActionFor(code: string, status: number): AppErrorAction | undefined {
  if (ACTION_BY_CODE[code]) return ACTION_BY_CODE[code];
  if (status === 400 || status === 413 || status === 415) return 'FIX_INPUT';
  if (status === 401) return 'LOGIN';
  if (status === 403 || status === 404 || status === 405) return 'BACK';
  if (status === 409) return 'REFRESH';
  if (status === 429 || status === 502 || status === 503 || status === 504) return 'RETRY';
  if (status >= 500) return 'CONTACT_SUPPORT';
  return undefined;
}

export function defaultRetryableFor(code: string, status: number): boolean {
  if (code === 'RATE_LIMITED' || code === 'UPSTREAM_UNAVAILABLE') return true;
  return status === 429 || status === 502 || status === 503 || status === 504;
}

/** 旧后端只给顶层业务码时，把认证相关码归一到契约码；其余缺省回退 HTTP_<status>。 */
const LEGACY_CODE_ALIASES: Record<string, string> = {
  UNAUTHENTICATED: 'AUTH_REQUIRED',
  TOKEN_MISSING: 'AUTH_REQUIRED',
  TOKEN_INVALID: 'AUTH_REQUIRED',
  TOKEN_EXPIRED: 'AUTH_EXPIRED',
  SESSION_EXPIRED: 'AUTH_EXPIRED',
  SESSION_REVOKED: 'AUTH_EXPIRED',
  REFRESH_TOKEN_MISSING: 'AUTH_EXPIRED',
  REFRESH_TOKEN_INVALID: 'AUTH_EXPIRED',
  REFRESH_TOKEN_EXPIRED: 'AUTH_EXPIRED',
  REFRESH_TOKEN_REVOKED: 'AUTH_EXPIRED',
  LOGIN_FAILED: 'AUTH_FAILED',
};

/**
 * T-20261212-137：替代/回退的具体业务码放在 envelope 顶层 legacy code，
 * error.code 只是 CONFLICT/VALIDATION_FAILED。前端必须保留具体码才能给
 * “已替代/非尾部/未终态/缺内容”四种不同恢复路径。
 */
const SUPERSEDE_LEGACY_CODES = new Set([
  'RUN_ALREADY_SUPERSEDED', 'SUPERSEDE_NOT_TAIL', 'SUPERSEDE_RUN_NOT_TERMINAL', 'SUPERSEDE_MESSAGE_REQUIRED',
]);

/**
 * C4：文件库打包 413 的 error.code 统一为 FILE_TOO_LARGE，单文件/总量区分只在上层
 * legacy code 里（FILE_ARCHIVE_FILE_TOO_LARGE / FILE_ARCHIVE_TOO_LARGE）；保留它才能给准确文案。
 */
const ARCHIVE_LEGACY_CODES = new Set([
  'FILE_ARCHIVE_FILE_TOO_LARGE', 'FILE_ARCHIVE_TOO_LARGE',
]);

const FILE_SESSION_LEGACY_CODE = 'FILE_SESSION_FORBIDDEN';

export function resolveErrorCode(rawCode: unknown, legacyCode: unknown, status: number): string {
  const legacy = typeof legacyCode === 'string' ? legacyCode.trim() : '';
  const raw = typeof rawCode === 'string' ? rawCode.trim() : '';
  if (legacy && (SUPERSEDE_LEGACY_CODES.has(legacy) || ARCHIVE_LEGACY_CODES.has(legacy))) return legacy;
  // T-404 R5：后端 403 失效文件会话顶层 code=FILE_SESSION_FORBIDDEN，但 error.code 是通用 FORBIDDEN。
  // 只在 error.code 缺失或仅为通用 FORBIDDEN 时保留该具体业务码；更具体的 error.code（如 NOT_FOUND）仍优先。
  if (legacy === FILE_SESSION_LEGACY_CODE && (!raw || raw === 'FORBIDDEN')) return legacy;
  if (raw) return raw;
  if (legacy) {
    if (LEGACY_CODE_ALIASES[legacy]) return LEGACY_CODE_ALIASES[legacy];
    if (MESSAGE_BY_CODE[legacy]) return legacy;
  }
  return `HTTP_${status}`;
}
