import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearConversationExpansionScope, readRunProcessOpen, readToolGroupOpen, resetConversationExpansionStoreForTests,
  writeRunProcessOpen, writeToolGroupOpen,
} from './conversationExpansionStore';

beforeEach(() => {
  window.localStorage.clear();
  resetConversationExpansionStoreForTests();
});

describe('T-20261216-249 会话展开态内存 keyed store', () => {
  it('默认无记录（不自动展开历史 Run）；显式写入按 scope/session/run/group 隔离', () => {
    expect(readRunProcessOpen('scope-a', 's-1', 'r-1')).toBeUndefined();
    expect(readToolGroupOpen('scope-a', 's-1', 'r-1', 'op-a')).toBeUndefined();

    writeRunProcessOpen('scope-a', 's-1', 'r-1', true);
    writeToolGroupOpen('scope-a', 's-1', 'r-1', 'op-a', true);
    expect(readRunProcessOpen('scope-a', 's-1', 'r-1')).toBe(true);
    expect(readToolGroupOpen('scope-a', 's-1', 'r-1', 'op-a')).toBe(true);
    // 视图作用域、会话、Run、操作组任一维度不同都不串。
    expect(readRunProcessOpen('scope-b', 's-1', 'r-1')).toBeUndefined();
    expect(readRunProcessOpen('scope-a', 's-2', 'r-1')).toBeUndefined();
    expect(readRunProcessOpen('scope-a', 's-1', 'r-2')).toBeUndefined();
    expect(readToolGroupOpen('scope-a', 's-1', 'r-1', 'op-b')).toBeUndefined();
    expect(readToolGroupOpen('scope-b', 's-1', 'r-1', 'op-a')).toBeUndefined();
    expect(readToolGroupOpen('scope-a', 's-2', 'r-1', 'op-a')).toBeUndefined();
    expect(readToolGroupOpen('scope-a', 's-1', 'r-2', 'op-a')).toBeUndefined();
  });

  it('显式关闭也保留；仅内存，不写入 localStorage', () => {
    writeRunProcessOpen('scope-a', 's-1', 'r-1', true);
    writeRunProcessOpen('scope-a', 's-1', 'r-1', false);
    writeToolGroupOpen('scope-a', 's-1', 'r-1', 'op-a', true);
    writeToolGroupOpen('scope-a', 's-1', 'r-1', 'op-a', false);
    expect(readRunProcessOpen('scope-a', 's-1', 'r-1')).toBe(false);
    expect(readToolGroupOpen('scope-a', 's-1', 'r-1', 'op-a')).toBe(false);
    expect(window.localStorage.length).toBe(0);
  });

  it('清理单个视图作用域不影响其他作用域；空键不写入', () => {
    writeRunProcessOpen('', 's-1', 'r-1', true);
    writeRunProcessOpen('scope-a', '', 'r-1', true);
    writeRunProcessOpen('scope-a', 's-1', '', true);
    writeToolGroupOpen('scope-a', 's-1', 'r-1', '', true);
    expect(readRunProcessOpen('', 's-1', 'r-1')).toBeUndefined();
    expect(readRunProcessOpen('scope-a', 's-1', '')).toBeUndefined();
    expect(readToolGroupOpen('scope-a', 's-1', 'r-1', '')).toBeUndefined();

    writeRunProcessOpen('scope-a', 's-1', 'r-1', true);
    writeToolGroupOpen('scope-a', 's-1', 'r-1', 'op-a', true);
    writeRunProcessOpen('scope-b', 's-1', 'r-1', true);
    clearConversationExpansionScope('scope-a');
    expect(readRunProcessOpen('scope-a', 's-1', 'r-1')).toBeUndefined();
    expect(readToolGroupOpen('scope-a', 's-1', 'r-1', 'op-a')).toBeUndefined();
    expect(readRunProcessOpen('scope-b', 's-1', 'r-1')).toBe(true);
  });

  it('测试 reset 清空全部显式状态', () => {
    writeRunProcessOpen('scope-a', 's-1', 'r-1', true);
    writeToolGroupOpen('scope-a', 's-1', 'r-1', 'op-a', true);
    resetConversationExpansionStoreForTests();
    expect(readRunProcessOpen('scope-a', 's-1', 'r-1')).toBeUndefined();
    expect(readToolGroupOpen('scope-a', 's-1', 'r-1', 'op-a')).toBeUndefined();
  });
});
