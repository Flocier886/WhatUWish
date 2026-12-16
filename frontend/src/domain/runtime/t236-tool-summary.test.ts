import { describe, expect, it } from 'vitest';
import type { RuntimeOperation } from './runtime-operation';
import { mcpParameterSummary, toolFailureReason, toolRowSummary } from './run-timeline';

function op(patch: Partial<RuntimeOperation> = {}): RuntimeOperation {
  return {
    operationId: 'op-236', toolName: 'workspace_edit', state: 'SUCCEEDED', lifecycleStartMissing: false,
    updatedAt: '2026-12-15T00:00:01Z', stages: [], artifactIds: [], isRich: false, ...patch,
  };
}

const DIFF = ['--- a/notes.md', '+++ b/notes.md', '@@ -1,2 +1,2 @@', ' keep', '-old', '+new'].join('\n');

describe('T-20261215-236 工具行摘要纯投影', () => {
  it('Edit/Write 行：真实 diff 统计/新建行数/未变化/无 diff 不伪造', () => {
    const edit = toolRowSummary(op({
      argumentsSummary: '编辑 notes.md',
      toolResult: JSON.stringify({ path: 'outputs/notes.md', changeType: 'modified', files: [{ path: 'notes.md', diff: DIFF }] }),
      observation: 'OBSERVATION_IGNORED_DIFF',
    }));
    expect(edit).toMatchObject({ family: 'file-write', actionLabel: '编辑文件', detail: 'notes.md · +1 −1' });

    const created = toolRowSummary(op({
      toolName: 'workspace_write', argumentsSummary: '写入 plan.md',
      toolResult: JSON.stringify({ path: 'outputs/plan.md', bytes: 42, changeType: 'created', contentSummary: { lines: 4 } }),
    }));
    expect(created.actionLabel).toBe('写入文件');
    expect(created.detail).toBe('plan.md · 新建 4 行');

    const unchanged = toolRowSummary(op({
      toolName: 'workspace_write',
      toolResult: JSON.stringify({ path: 'plan.md', changeType: 'unchanged' }),
    }));
    expect(unchanged.detail).toBe('plan.md · 内容未变化');

    const noDiff = toolRowSummary(op({
      toolResult: JSON.stringify({ path: 'notes.md', changeType: 'modified', charsBefore: 10, charsAfter: 12 }),
      observation: 'OBSERVATION_FAKE_STATS +9 −9',
    }));
    expect(noDiff.detail).toBe('notes.md');
    expect(noDiff.detail).not.toMatch(/[+−]\d/u);
    expect(JSON.stringify(noDiff)).not.toContain('OBSERVATION');
  });

  it('Edit 可由 presentation.data 提供 diff，统计仍只来自真实结果', () => {
    const summary = toolRowSummary(op({
      toolResult: null,
      presentation: { kind: 'workspace.edit.v1', schemaVersion: '1', data: { path: 'auth.ts', diff: DIFF } },
      observation: 'OBSERVATION_ONLY',
    }));
    expect(summary.detail).toBe('auth.ts · +1 −1');
  });

  it('Read/List 行：真实行数、起始行、条目数；没有 lineCount 时按正文行数（忽略末尾换行）', () => {
    const read = toolRowSummary(op({
      toolName: 'workspace_read',
      toolResult: JSON.stringify({ path: 'outputs/book.md', content: 'a\nb\nc\n' }),
    }));
    expect(read).toMatchObject({ actionLabel: '读取文件', detail: 'book.md · 3 行' });

    const ranged = toolRowSummary(op({
      toolName: 'workspace_read',
      toolResult: JSON.stringify({ path: 'outputs/book.md', startLine: 5, lineCount: 10 }),
    }));
    expect(ranged.detail).toBe('book.md · 从第 5 行 · 10 行');

    const list = toolRowSummary(op({
      toolName: 'workspace_list',
      toolResult: JSON.stringify({ path: 'outputs', entries: ['a.md', 'b.md'] }),
    }));
    expect(list.detail).toBe('2 项');
    expect(list.detail).not.toContain('outputs/');
  });

  it('Search/Web/Deep 行：查询 + 真实命中数和零命中文案', () => {
    const grep = toolRowSummary(op({
      toolName: 'workspace_grep', argumentsSummary: '{"pattern":"deadline"}',
      toolResult: JSON.stringify({ matches: [{ path: 'a.md', line: 1, text: 'x' }, { path: 'b.md', line: 2, text: 'y' }] }),
    }));
    expect(grep.detail).toBe('deadline · 2 处');

    const empty = toolRowSummary(op({
      toolName: 'workspace_grep', argumentsSummary: '{"pattern":"missing"}',
      toolResult: JSON.stringify({ matches: [] }),
    }));
    expect(empty.detail).toBe('missing · 未找到匹配');

    const glob = toolRowSummary(op({
      toolName: 'workspace_glob', argumentsSummary: '{"pattern":"**/*.md"}',
      toolResult: JSON.stringify({ files: ['a.md', 'b.md'] }),
    }));
    expect(glob.detail).toBe('**/*.md · 2 个');

    const web = toolRowSummary(op({
      toolName: 'web_search', argumentsSummary: '{"query":"课程反馈"}',
      toolResult: JSON.stringify({ results: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] }),
    }));
    expect(web.detail).toBe('课程反馈 · 3 个来源');

    const deep = toolRowSummary(op({
      toolName: 'deep_search_tool', argumentsSummary: '{"query":"价格"}',
      toolResult: JSON.stringify({ sources: [{ title: 'A' }, { title: 'B' }] }),
    }));
    expect(deep.detail).toBe('价格 · 2 个来源');
  });

  it('MCP 行：server · tool + 安全参数摘要 + 结果，不显示 token/raw JSON/完整工具名', () => {
    const mcp = toolRowSummary(op({
      toolName: 'mcp__github__search_issues', resultSummary: 'MCP 工具完成',
      argumentsSummary: JSON.stringify({ query: '登录失败', token: 'SECRET_TOKEN', password: 'PW', headers: { Authorization: 'Bearer X' } }),
      toolResult: JSON.stringify({ raw: 'SECRET_RAW' }),
    }));
    expect(mcp).toMatchObject({ family: 'mcp', actionLabel: '调用 MCP 工具' });
    expect(mcp.detail).toBe('github · search_issues · 查询：登录失败 · MCP 工具完成');
    for (const secret of ['SECRET_TOKEN', 'PW', 'Bearer X', 'SECRET_RAW', 'mcp__github__search_issues']) {
      expect(mcp.detail).not.toContain(secret);
    }

    const unknownOnly = toolRowSummary(op({
      toolName: 'mcp__github__search_issues', resultSummary: 'MCP 工具完成',
      argumentsSummary: '{"headers":{"Authorization":"Bearer SECRET"},"args":[1]}',
    }));
    expect(unknownOnly.detail).toBe('github · search_issues · MCP 工具完成');
    expect(unknownOnly.detail).not.toContain('{');
  });

  it('失败/部分成功行：追加清洗后的单行原因（去 URL/栈/内部路径），不显示 body/observation', () => {
    const failed = toolRowSummary(op({
      toolName: 'workspace_read', state: 'FAILED',
      argumentsSummary: '{"path":"outputs/secret.txt"}',
      errorMessage: '没有权限读取 /home/agent/workspace/secret.txt https://internal.example/x?token=1',
      toolResult: JSON.stringify({ path: 'outputs/secret.txt', content: 'SECRET_BODY' }),
      observation: 'SECRET_OBS',
    }));
    expect(failed.detail).toContain('secret.txt');
    expect(failed.detail).toContain('没有权限读取 secret.txt');
    expect(failed.failureReason).toBe('没有权限读取 secret.txt');
    expect(failed.detail).not.toMatch(/https?:|internal\.example|token=|\/home\/|SECRET_BODY|SECRET_OBS/);

    const stack = toolRowSummary(op({
      toolName: 'workspace_edit', state: 'FAILED', argumentsSummary: '{"path":"outputs/notes.md"}',
      errorMessage: 'java.lang.IllegalStateException: boom\n\tat x.y(Z.java:1)', errorCode: 'permission_denied',
    }));
    expect(stack.failureReason).toBe('permission_denied');
    expect(stack.detail).not.toContain('java.lang');

    const partial = toolRowSummary(op({
      toolName: 'workspace_read', state: 'PARTIAL_SUCCESS', toolResult: JSON.stringify({ path: 'book.md', lineCount: 1 }),
    }));
    expect(partial.failureReason).toBe('部分完成');
    expect(partial.detail).toBe('book.md · 部分完成');

    const cancelled = toolRowSummary(op({
      state: 'FAILED', toolName: 'workspace_read', errorCode: 'RUN_CANCELLED', errorMessage: '运行已由用户停止',
    }));
    expect(cancelled.failureReason).toBe('已停止');

    const succeeded = toolRowSummary(op({ toolResult: JSON.stringify({ path: 'notes.md', addedLines: 1, removedLines: 0 }) }));
    expect(succeeded.failureReason).toBeUndefined();
  });

  it('toolFailureReason 只读 errorMessage/errorCode：不猜、不编造', () => {
    expect(toolFailureReason(op({ state: 'RUNNING' }))).toBeUndefined();
    expect(toolFailureReason(op({ state: 'FAILED', errorCode: 'E_TIMEOUT' }))).toBe('E_TIMEOUT');
    expect(toolFailureReason(op({ state: 'FAILED', errorCode: 'access_denied', errorMessage: '无权限访问' }))).toBe('无权限访问');
    expect(toolFailureReason(op({ state: 'PARTIAL_SUCCESS', errorMessage: '' }))).toBe('部分完成');
  });

  it('mcpParameterSummary 安全字段/敏感键/原始 JSON/长度上限', () => {
    expect(mcpParameterSummary(op({
      toolName: 'mcp__x__y',
      argumentsSummary: JSON.stringify({ query: '查找 bug', pattern: '**/*.ts', path: '/home/a/private/file.md' }),
    }))).toBe('查询：查找 bug · 模式：**/*.ts · 文件：file.md');
    expect(mcpParameterSummary(op({
      argumentsSummary: '{"auth":"Bearer a","token":"b","api_key":"c","secret":"d","password":"e"}',
    }))).toBeUndefined();
    expect(mcpParameterSummary(op({ argumentsSummary: '{"url":"https://secret","nested":{"x":1}}' }))).toBeUndefined();
    expect(mcpParameterSummary(op({ argumentsSummary: 'query=登录失败, path=/home/u/report.md' }))).toBe('查询：登录失败 · 文件：report.md');
    expect(mcpParameterSummary(op({ argumentsSummary: 'query=登录失败, token=SECRET' }))).toBe('查询：登录失败');
    expect(mcpParameterSummary(op({ argumentsSummary: '{"query":"' + '长'.repeat(100) + '"}' }))!.length).toBeLessThanOrEqual(60);
    expect(mcpParameterSummary(op({ argumentsSummary: '[{"x":1}]' }))).toBeUndefined();
    expect(mcpParameterSummary(op({ argumentsSummary: '' }))).toBeUndefined();
  });
});
