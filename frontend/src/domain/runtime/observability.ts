import type {
  CacheStatus,
  ContextUsage,
  LlmFailedPayload,
  LlmRetryPayload,
  RunTokenSummary,
  RuntimeEvent,
} from './types';

/**
 * S2b：可观测性事件/回放 DTO 的受控收敛。
 * 只接受有限、非负数字；缺失保持 null，不用 0 冒充实测，不在前端估算 token。
 */

const cacheStatuses = new Set<CacheStatus>(['REPORTED', 'NOT_SUPPORTED', 'UNKNOWN']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonNegativeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function positiveNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function nonNegativeInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

function positiveInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : null;
}

function shortText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text ? text.slice(0, max) : null;
}

/** 事件 payload 与回放 contextUsage 共用同一口径；结构无效时返回 undefined。 */
export function sanitizeContextUsage(value: unknown): ContextUsage | undefined {
  if (!isRecord(value)) return undefined;
  const promptTokens = nonNegativeNumber(value.promptTokens);
  const cache = typeof value.cacheStatus === 'string' && cacheStatuses.has(value.cacheStatus as CacheStatus)
    ? value.cacheStatus as CacheStatus
    : null;
  return {
    promptTokens,
    completionTokens: nonNegativeNumber(value.completionTokens),
    // 未配置窗口时后端固定 null；0/负数同样视为未配置，不据此画百分比。
    maxTokens: positiveNumber(value.maxTokens),
    // 旧事件只有 promptTokens：used 回退到实测输入 token，不额外估算。
    used: nonNegativeNumber(value.used) ?? promptTokens,
    source: shortText(value.source, 32),
    cacheStatus: cache,
  };
}

/** 回放 tokenSummary：缺字段保持 null，整个对象缺失返回 undefined。 */
export function sanitizeTokenSummary(value: unknown): RunTokenSummary | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  return {
    promptTokens: nonNegativeNumber(value.promptTokens),
    completionTokens: nonNegativeNumber(value.completionTokens),
    totalTokens: nonNegativeNumber(value.totalTokens),
    cachedPromptTokens: nonNegativeNumber(value.cachedPromptTokens),
    invocationCount: nonNegativeInteger(value.invocationCount),
    failedInvocationCount: nonNegativeInteger(value.failedInvocationCount),
  };
}

export function sanitizeLlmRetry(value: unknown): LlmRetryPayload | undefined {
  if (!isRecord(value)) return undefined;
  return {
    attempt: positiveInteger(value.attempt),
    maxAttempts: positiveInteger(value.maxAttempts),
    delayMs: nonNegativeInteger(value.delayMs),
    errorCode: shortText(value.errorCode, 128),
    model: shortText(value.model, 128),
  };
}

export function sanitizeLlmFailed(value: unknown): LlmFailedPayload | undefined {
  if (!isRecord(value)) return undefined;
  return {
    llmInvocationId: shortText(value.llmInvocationId, 128),
    stepNo: nonNegativeInteger(value.stepNo),
    model: shortText(value.model, 128),
    scene: shortText(value.scene, 64),
    status: value.status === 'FAILED' || value.status === 'CANCELLED' ? value.status : null,
    errorCode: shortText(value.errorCode, 128),
    errorMessage: shortText(value.errorMessage, 2000),
    latencyMs: nonNegativeNumber(value.latencyMs),
  };
}

/** reducer 存事件后调用：按 sequence 取最后一次带实测字段的 CONTEXT_USAGE。 */
export function latestContextUsage(events: RuntimeEvent[]): ContextUsage | undefined {
  let latest: ContextUsage | undefined;
  [...events]
    .sort((left, right) => left.sequence - right.sequence)
    .forEach((event) => {
      if (event.eventType !== 'CONTEXT_USAGE') return;
      const usage = sanitizeContextUsage(event.payload);
      if (usage) latest = usage;
    });
  return latest;
}

/** tokenSummary 全字段为 null 时整块隐藏。 */
export function hasTokenSummary(summary: RunTokenSummary | null | undefined): summary is RunTokenSummary {
  if (!summary) return false;
  return summary.promptTokens !== null || summary.completionTokens !== null
    || summary.totalTokens !== null || summary.cachedPromptTokens !== null
    || summary.invocationCount !== null || summary.failedInvocationCount !== null;
}

/** 上下文实际占用：used 优先，旧事件缺 used 时回退实测 promptTokens。 */
export function contextUsedTokens(usage: ContextUsage | null | undefined): number | null {
  if (!usage) return null;
  return usage.used ?? usage.promptTokens;
}

/** 紧凑 token 数（12.3k / 1.2M）；只用于可见概要，精确值保留在 title/aria-label。 */
export function formatTokenCount(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return '—';
  if (value >= 1_000_000) {
    const scaled = value / 1_000_000;
    return `${scaled >= 10 ? scaled.toFixed(0) : scaled.toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (value >= 1000) {
    const scaled = value / 1000;
    return `${scaled >= 100 ? scaled.toFixed(0) : scaled.toFixed(1).replace(/\.0$/, '')}k`;
  }
  return String(Math.round(value));
}

/** 精确 token 数：标题与详情里使用，方便核对后端实测值。 */
export function formatExactTokenCount(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return '—';
  return Math.round(value).toLocaleString('en-US');
}

export function formatLatencyMs(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return '—';
  if (value < 1000) return `${Math.round(value)} ms`;
  return `${(value / 1000).toFixed(1).replace(/\.0$/, '')} s`;
}

function formatDelaySeconds(delayMs: number | null): string | null {
  if (delayMs === null || !Number.isFinite(delayMs) || delayMs < 0) return null;
  const seconds = delayMs / 1000;
  return `${seconds.toFixed(1).replace(/\.0$/, '')}s`;
}

/**
 * 重试文案：备用模型回调为 attempt=1、delayMs=0，显示“切换备用模型中”；
 * 普通重试显示“第 N/M 次重试 · 等待 Xs”。不使用颜色表达状态。
 */
export function llmRetryCopy(retry: LlmRetryPayload): string {
  const attempt = retry.attempt;
  const delay = formatDelaySeconds(retry.delayMs);
  if ((attempt === null || attempt <= 1) && retry.delayMs === 0) return '切换备用模型中';
  if (attempt !== null && retry.maxAttempts !== null) {
    return `第 ${attempt}/${retry.maxAttempts} 次重试${delay ? ` · 等待 ${delay}` : ''}`;
  }
  if (attempt !== null) return `第 ${attempt} 次重试${delay ? ` · 等待 ${delay}` : ''}`;
  return `正在重试模型调用${delay ? ` · 等待 ${delay}` : ''}`;
}

/** 缓存状态文案：NOT_SUPPORTED 明确写“网关未提供”，不得显示 0%。 */
export function cacheStatusCopy(
  usage: ContextUsage | null | undefined,
  cachedPromptTokens?: number | null,
  settled = false,
): string | null {
  if (!usage || !usage.cacheStatus) return null;
  if (usage.cacheStatus === 'NOT_SUPPORTED') return '缓存：网关未提供';
  if (usage.cacheStatus === 'REPORTED') {
    // R1：已上报但计数尚未汇总时不写“已上报”冒充有数字；0 是有效计数。
    if (cachedPromptTokens !== null && cachedPromptTokens !== undefined) {
      return `缓存：${formatExactTokenCount(cachedPromptTokens)} tokens`;
    }
    // 运行已结束仍无缓存计数：不再常驻“等待汇总”，直接省略该行。
    return settled ? null : '缓存：等待汇总';
  }
  return '缓存：状态未知';
}
