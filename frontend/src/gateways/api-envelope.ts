import {
  AppError, defaultActionFor, defaultMessageFor, defaultRetryableFor, normalizeAction, resolveErrorCode,
  type AppErrorDetails,
} from './app-error';

/**
 * 只用于 JSON envelope 接口。二进制（preview/download/导出）成功响应不得经过这里；
 * 二进制接口失败时若后端返回 JSON envelope，可只对失败分支复用本函数。
 */
interface EnvelopeError {
  code?: unknown;
  message?: unknown;
  retryable?: unknown;
  action?: unknown;
  traceId?: unknown;
  details?: unknown;
}

interface Envelope<T> {
  code?: unknown;
  info?: unknown;
  data?: T;
  error?: EnvelopeError;
}

function firstNonEmpty(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

/**
 * details 只白名单读取两个 string 字段；数组、数字、对象值和其他键全部丢弃。
 * 两个字段都无效时不保留 details，避免把空对象扩散到 UI 状态。
 */
function readErrorDetails(value: unknown): AppErrorDetails | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const candidate = value as { activeRunId?: unknown; activeSessionId?: unknown };
  const activeRunId = firstNonEmpty(candidate.activeRunId);
  const activeSessionId = firstNonEmpty(candidate.activeSessionId);
  if (!activeRunId && !activeSessionId) return undefined;
  return {
    ...(activeRunId ? { activeRunId } : {}),
    ...(activeSessionId ? { activeSessionId } : {}),
  };
}

function responseHeader(response: Response, name: string): string | undefined {
  const headers = (response as { headers?: Headers }).headers;
  if (!headers || typeof headers.get !== 'function') return undefined;
  return headers.get(name) ?? undefined;
}

/** 成功返回 data；失败优先用 error，缺失时用 info/状态码兜底，统一抛 AppError。 */
export async function readEnvelope<T>(response: Response): Promise<T> {
  if (response.ok && response.status === 204) return undefined as T;
  const json = (response as { json?: () => Promise<unknown> }).json;
  const body = typeof json === 'function'
    ? await json.call(response).catch(() => undefined) as Envelope<T> | undefined
    : undefined;

  if (response.ok && body?.code === '0000') return body.data as T;

  const raw = body?.error;
  const status = response.status;
  const code = resolveErrorCode(raw?.code, body?.code, status);
  const message = firstNonEmpty(raw?.message, body?.info) ?? defaultMessageFor(code, status);
  const action = normalizeAction(raw?.action) ?? defaultActionFor(code, status);
  const retryable = typeof raw?.retryable === 'boolean' ? raw.retryable : defaultRetryableFor(code, status);
  const traceId = firstNonEmpty(raw?.traceId, responseHeader(response, 'X-Trace-Id'));
  const details = readErrorDetails(raw?.details);

  throw new AppError({ status, code, message, retryable, action, traceId, details });
}
