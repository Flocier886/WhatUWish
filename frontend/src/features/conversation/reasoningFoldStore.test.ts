import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  REASONING_FOLD_MAX_ENTRIES, REASONING_FOLD_STORAGE_KEY, readReasoningFold,
  resetReasoningFoldStoreForTests, writeReasoningFold,
} from './reasoningFoldStore';

beforeEach(() => {
  window.localStorage.clear();
  resetReasoningFoldStoreForTests();
});

describe('T-20261215-236 深度思考折叠持久化（reasoning-fold:v1）', () => {
  it('只写 Record<llmInvocationId, open|closed> 到固定 key，不存思考正文', () => {
    writeReasoningFold('llm-1', 'closed');
    writeReasoningFold('llm-2', 'open');
    const raw = window.localStorage.getItem(REASONING_FOLD_STORAGE_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw!)).toEqual({ 'llm-1': 'closed', 'llm-2': 'open' });
    expect(raw).not.toContain('SECRET_REASONING_BODY');
    expect(readReasoningFold('llm-1')).toBe('closed');
    expect(readReasoningFold('llm-2')).toBe('open');
    expect(readReasoningFold('missing')).toBeUndefined();
  });

  it('清空内存回退后仍从 localStorage 读回（模拟 reload）', () => {
    writeReasoningFold('llm-reload', 'open');
    resetReasoningFoldStoreForTests();
    expect(readReasoningFold('llm-reload')).toBe('open');
  });

  it('损坏 JSON、非对象与非法值静默容错，只保留 open|closed', () => {
    window.localStorage.setItem(REASONING_FOLD_STORAGE_KEY, '{not json');
    expect(readReasoningFold('llm-a')).toBeUndefined();
    expect(() => writeReasoningFold('llm-a', 'closed')).not.toThrow();
    expect(readReasoningFold('llm-a')).toBe('closed');

    window.localStorage.setItem(REASONING_FOLD_STORAGE_KEY, JSON.stringify({
      a: 'open', b: 'closed', c: 'evil', d: 123, e: null, f: ['open'],
    }));
    expect(readReasoningFold('a')).toBe('open');
    expect(readReasoningFold('b')).toBe('closed');
    expect(readReasoningFold('c')).toBeUndefined();
    expect(readReasoningFold('d')).toBeUndefined();
    expect(readReasoningFold('e')).toBeUndefined();
    expect(readReasoningFold('f')).toBeUndefined();

    window.localStorage.setItem(REASONING_FOLD_STORAGE_KEY, '[]');
    expect(readReasoningFold('a')).toBeUndefined();
  });

  it('上限 500 条：超限淘汰最旧，重复写入刷新新旧顺序', () => {
    for (let index = 0; index < REASONING_FOLD_MAX_ENTRIES + 5; index += 1) {
      writeReasoningFold(`llm-${index}`, index % 2 === 0 ? 'open' : 'closed');
    }
    const stored = JSON.parse(window.localStorage.getItem(REASONING_FOLD_STORAGE_KEY)!) as Record<string, string>;
    const keys = Object.keys(stored);
    expect(keys).toHaveLength(REASONING_FOLD_MAX_ENTRIES);
    expect(keys).not.toContain('llm-0');
    expect(keys).not.toContain('llm-4');
    expect(keys).toContain('llm-5');
    expect(keys).toContain(`llm-${REASONING_FOLD_MAX_ENTRIES + 4}`);

    // 重写一个已存在 key 会刷新到最新，后续超限时不被最先淘汰。
    writeReasoningFold('llm-5', 'open');
    writeReasoningFold('llm-newest', 'closed');
    const refreshed = JSON.parse(window.localStorage.getItem(REASONING_FOLD_STORAGE_KEY)!) as Record<string, string>;
    expect(Object.keys(refreshed)).toHaveLength(REASONING_FOLD_MAX_ENTRIES);
    expect(Object.keys(refreshed)).toContain('llm-5');
    expect(Object.keys(refreshed)).not.toContain('llm-6');
    expect(refreshed['llm-5']).toBe('open');
    expect(refreshed['llm-newest']).toBe('closed');
  });

  it('localStorage 不可用/写失败：不抛错，回退内存态供本会话使用', () => {
    const getSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    try {
      expect(() => writeReasoningFold('llm-quota', 'open')).not.toThrow();
      expect(readReasoningFold('llm-quota')).toBe('open');
      expect(() => writeReasoningFold('llm-quota', 'closed')).not.toThrow();
      expect(readReasoningFold('llm-quota')).toBe('closed');
    } finally {
      getSpy.mockRestore();
      setSpy.mockRestore();
    }
    // 存储恢复后，之前写入失败的选择仍不越权覆盖空存储；后续写入正常落盘。
    writeReasoningFold('llm-after', 'open');
    expect(readReasoningFold('llm-after')).toBe('open');
  });

  it('空 id 与非法值写入被忽略', () => {
    writeReasoningFold('', 'open');
    writeReasoningFold('llm-x', 'bad' as never);
    expect(window.localStorage.getItem(REASONING_FOLD_STORAGE_KEY)).toBeNull();
    expect(readReasoningFold('')).toBeUndefined();
  });
});
