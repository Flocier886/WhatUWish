import { describe, expect, it } from 'vitest';
import type { ToolArgsDraft } from '@/domain/runtime/types';
import { buildToolArgsDraftModel, sanitizeToolArgsDisplay, TOOL_ARGS_DISPLAY_LIMIT } from './tool-args-draft-model';

function draft(patch: Partial<ToolArgsDraft> = {}): ToolArgsDraft {
  return {
    runId: 'run-1',
    llmInvocationId: 'llm-1',
    toolCallId: 'call-1',
    toolName: 'workspace_write',
    argsText: '{"path":"outputs/report.md"',
    lastChunkIndex: 1,
    truncated: false,
    parse: 'partial',
    ...patch,
  };
}

describe('tool args draft model（T-156）', () => {
  it('部分参数显示“准备调用/参数中”，不显示成功', () => {
    const model = buildToolArgsDraftModel(draft());
    expect(model.title).toBe('准备调用 workspace_write');
    expect(model.statusLabel).toBe('参数中');
    expect(model.invalid).toBe(false);
    expect(model.displayText).toBe('{"path":"outputs/report.md"');
    expect(model.preview).toContain('outputs/report.md');
  });

  it('结构闭合但语法错误显示“参数不完整或格式错误”', () => {
    const model = buildToolArgsDraftModel(draft({ argsText: '{"path":}', parse: 'invalid' }));
    expect(model.invalid).toBe(true);
    expect(model.statusLabel).toBe('参数不完整或格式错误');
  });

  it('显示层二次脱敏 storageKey/storageRef、Bearer、sk-/pk- 与敏感键值', () => {
    const text = JSON.stringify({
      storageKey: 'private-key', storageRef: '/private/ref',
      authorization: 'Bearer secret-token-123', apiKey: 'sk-abcdef123456',
      path: 'outputs/report.md',
    });
    const cleaned = sanitizeToolArgsDisplay(text);
    expect(cleaned).not.toContain('private-key');
    expect(cleaned).not.toContain('/private/ref');
    expect(cleaned).not.toContain('secret-token-123');
    expect(cleaned).not.toContain('sk-abcdef123456');
    expect(cleaned).not.toContain('storageKey');
    expect(cleaned).not.toContain('storageRef');
    expect(cleaned).toContain('outputs/report.md');
    expect(cleaned).toContain('[已隐藏]');
  });

  it('单行预览折叠换行；超长文本二次截断并标记', () => {
    const model = buildToolArgsDraftModel(draft({ argsText: `{\n"path":\n"${'文'.repeat(TOOL_ARGS_DISPLAY_LIMIT + 100)}"` }));
    expect(model.preview).not.toContain('\n');
    expect(model.truncated).toBe(true);
    expect(Array.from(model.displayText)).toHaveLength(TOOL_ARGS_DISPLAY_LIMIT);
  });

  it('reducer 已标记截断时模型保持 truncated', () => {
    expect(buildToolArgsDraftModel(draft({ truncated: true })).truncated).toBe(true);
  });
});
