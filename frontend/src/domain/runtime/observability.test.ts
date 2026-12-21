import { describe, expect, it } from 'vitest';
import {
  cacheStatusCopy, latestContextUsage, llmRetryCopy, sanitizeContextUsage,
  sanitizeLlmFailed, sanitizeLlmRetry, sanitizeTokenSummary,
} from './observability';
import type { RuntimeEvent } from './types';

function usageEvent(sequence: number, payload: Record<string, unknown>): RuntimeEvent {
  return {
    schemaVersion: 'v1', eventId: `e-${sequence}`, sequence, eventType: 'CONTEXT_USAGE',
    occurredAt: '2026-12-12T00:00:00Z', sessionId: 's', runId: 'r', requestId: 'q', agentId: 'a',
    payload,
  } as RuntimeEvent;
}

describe('S2b observability sanitizers', () => {
  it('保留实测 used/promptTokens 与显式 null maxTokens，不从 0 伪造窗口', () => {
    expect(sanitizeContextUsage({
      promptTokens: 6400, completionTokens: 200, maxTokens: null, used: 6400,
      source: 'measured', cacheStatus: 'NOT_SUPPORTED',
    })).toEqual({
      promptTokens: 6400, completionTokens: 200, maxTokens: null, used: 6400,
      source: 'measured', cacheStatus: 'NOT_SUPPORTED',
    });
    expect(sanitizeContextUsage({ promptTokens: 6400, maxTokens: 0 })?.maxTokens).toBeNull();
  });

  it('旧事件缺 used 时回退实测 promptTokens；缺字段保持 null', () => {
    expect(sanitizeContextUsage({ promptTokens: 1200 })).toMatchObject({
      promptTokens: 1200, used: 1200, completionTokens: null, maxTokens: null, cacheStatus: null,
    });
  });

  it('tokenSummary 缺字段保持 null，整个对象缺失为 undefined', () => {
    expect(sanitizeTokenSummary(undefined)).toBeUndefined();
    expect(sanitizeTokenSummary(null)).toBeNull();
    expect(sanitizeTokenSummary({ promptTokens: 10, cachedPromptTokens: null, invocationCount: 2 })).toEqual({
      promptTokens: 10, completionTokens: null, totalTokens: null, cachedPromptTokens: null,
      invocationCount: 2, failedInvocationCount: null,
    });
  });

  it('重试只在合法 attempt/delay 时保留数值', () => {
    expect(sanitizeLlmRetry({ attempt: 2, maxAttempts: 3, delayMs: 1500, errorCode: 'RATE_LIMITED', model: 'm' }))
      .toEqual({ attempt: 2, maxAttempts: 3, delayMs: 1500, errorCode: 'RATE_LIMITED', model: 'm' });
    expect(sanitizeLlmRetry({ attempt: 0, maxAttempts: -1, delayMs: -5 }))
      .toEqual({ attempt: null, maxAttempts: null, delayMs: null, errorCode: null, model: null });
  });

  it('失败步骤只接受受控状态与数值', () => {
    expect(sanitizeLlmFailed({
      llmInvocationId: 'llm-1', stepNo: 2, model: 'm', scene: 'react_tool_ask',
      status: 'FAILED', errorCode: 'UPSTREAM_TIMEOUT', errorMessage: '超时', latencyMs: 1200,
    })).toEqual({
      llmInvocationId: 'llm-1', stepNo: 2, model: 'm', scene: 'react_tool_ask',
      status: 'FAILED', errorCode: 'UPSTREAM_TIMEOUT', errorMessage: '超时', latencyMs: 1200,
    });
    expect(sanitizeLlmFailed({ status: 'SUCCEEDED' })?.status).toBeNull();
  });

  it('latestContextUsage 按 sequence 取最后一次实测', () => {
    const events = [usageEvent(3, { used: 300, maxTokens: 1000 }), usageEvent(2, { used: 200, maxTokens: 1000 })];
    expect(latestContextUsage(events)).toMatchObject({ used: 300, maxTokens: 1000 });
  });

  it('T-178 R1：REPORTED 有计数（含 0）显示 tokens；无计数显示等待汇总', () => {
    const reported = { promptTokens: 100, completionTokens: null, maxTokens: 1000, used: 100, source: 'measured', cacheStatus: 'REPORTED' } as const;
    expect(cacheStatusCopy(reported, 0)).toBe('缓存：0 tokens');
    expect(cacheStatusCopy(reported, 1280)).toBe('缓存：1,280 tokens');
    expect(cacheStatusCopy(reported, null)).toBe('缓存：等待汇总');
    expect(cacheStatusCopy(reported)).toBe('缓存：等待汇总');
    expect(cacheStatusCopy(reported, null)).not.toBe('缓存：已上报');
    // 运行结束时仍无计数：不再常驻等待汇总。
    expect(cacheStatusCopy(reported, null, true)).toBeNull();
    expect(cacheStatusCopy(reported, 0, true)).toBe('缓存：0 tokens');
  });

  it('NOT_SUPPORTED 明确写网关未提供；备用模型重试写切换中', () => {
    expect(cacheStatusCopy({ promptTokens: 1, completionTokens: null, maxTokens: 100, used: 1, source: 'measured', cacheStatus: 'NOT_SUPPORTED' }))
      .toBe('缓存：网关未提供');
    expect(llmRetryCopy({ attempt: 2, maxAttempts: 3, delayMs: 1500, errorCode: null, model: null }))
      .toBe('第 2/3 次重试 · 等待 1.5s');
    expect(llmRetryCopy({ attempt: 1, maxAttempts: null, delayMs: 0, errorCode: null, model: null }))
      .toBe('切换备用模型中');
  });
});
