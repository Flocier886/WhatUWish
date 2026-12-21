import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RuntimeOperation } from '@/domain/runtime/runtime-operation';
import { clearToolDetailCacheForTests } from '@/features/runtime-workspace/tool-detail/tool-detail-model';
import { ToolInlineDetail } from './ToolInlineDetail';

const NO_DIFF_COPY = '这次没有生成逐行 diff，仅显示变更摘要。';
const LEGACY_COPY = '这条记录来自旧版回放，只有摘要；不会用模型观察内容补全。';
const PERMISSION_NEXT_STEP = '下一步：确认当前工作区授权，或换一个可访问的文件后重试。';

function op(patch: Partial<RuntimeOperation> = {}): RuntimeOperation {
  return {
    operationId: 'op-236', toolName: 'workspace_edit', state: 'SUCCEEDED', lifecycleStartMissing: false,
    updatedAt: '2026-12-15T00:00:01Z', stages: [], artifactIds: [], isRich: false, ...patch,
  };
}

const DIFF = [
  '--- a/notes.md', '+++ b/notes.md', '@@ -1,2 +1,2 @@', ' keep', '-旧行', '+新行',
].join('\n');
const OBSERVATION = '@@ -1 +1 @@\n-观察旧行\n+观察伪造行';

function renderInline(operation: RuntimeOperation, props: Partial<Parameters<typeof ToolInlineDetail>[0]> = {}) {
  const onOpenInspector = vi.fn();
  const onRequestClose = vi.fn();
  const result = render(<ToolInlineDetail operation={operation} actionLabel="编辑文件" runId="run-236"
    id="tool-inline-detail-op-236" onOpenInspector={onOpenInspector} onRequestClose={onRequestClose} {...props} />);
  return { ...result, onOpenInspector, onRequestClose };
}

beforeEach(() => {
  clearToolDetailCacheForTests();
  window.localStorage.clear();
});

describe('T-20261215-236 方向 A：工具行内联详情', () => {
  it('Edit 只从 toolResult/presentation 读取真实 unified diff，不读 observation，可复制与折叠 hunk', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const { container } = renderInline(op({
      operationId: 'op-edit', toolResult: JSON.stringify({
        path: 'outputs/notes.md', files: [{ path: 'outputs/notes.md', diff: DIFF }], addedLines: 1, removedLines: 1,
      }),
      observation: OBSERVATION,
    }));
    const detail = screen.getByTestId('tool-inline-detail-op-edit');
    expect(detail).toHaveTextContent('notes.md');
    expect(detail).toHaveTextContent('+1');
    expect(detail).toHaveTextContent('−1');
    const scroll = within(detail).getByRole('region', { name: 'diff 片段内容' });
    expect(scroll).toHaveTextContent('新行');
    expect(detail).not.toHaveTextContent('观察伪造行');
    expect(container).not.toHaveTextContent('观察旧行');

    await user.click(within(detail).getByRole('button', { name: '复制 diff' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining('+新行')));
    expect(within(detail).getByRole('button', { name: '复制 diff' })).toHaveTextContent('已复制');

    const hunk = within(detail).getByRole('button', { name: /收起 diff 第 1 段/ });
    expect(hunk).toHaveAttribute('aria-expanded', 'true');
    await user.click(hunk);
    expect(hunk).toHaveAttribute('aria-expanded', 'false');
    expect(scroll).not.toHaveTextContent('新行');
  });

  it('无 toolResult 时可由 presentation.data 提供真实 diff；仍忽略 observation', () => {
    const { container } = renderInline(op({
      operationId: 'op-presentation', toolResult: null,
      presentation: { kind: 'workspace.edit.v1', schemaVersion: '1', data: { path: 'auth.ts', diff: DIFF } },
      observation: 'OBSERVATION_ONLY_SECRET',
    }));
    expect(screen.getByTestId('tool-inline-detail-op-presentation')).toHaveTextContent('新行');
    expect(container).not.toHaveTextContent('OBSERVATION_ONLY_SECRET');
    expect(container).not.toHaveTextContent('观察伪造行');
  });

  it('无 diff 时不伪造 diff：只显示诚实摘要与统计', () => {
    const { container } = renderInline(op({
      operationId: 'op-nodiff',
      toolResult: JSON.stringify({ path: 'notes.md', changeType: 'modified', addedLines: 3, removedLines: 1 }),
      observation: 'FAKE_FROM_OBSERVATION',
    }));
    const detail = screen.getByTestId('tool-inline-detail-op-nodiff');
    expect(detail).toHaveTextContent(NO_DIFF_COPY);
    expect(detail).toHaveTextContent('工具结果没有包含 diff 字段。');
    expect(detail).toHaveTextContent('notes.md');
    expect(detail).toHaveTextContent('+3');
    expect(detail).toHaveTextContent('−1');
    expect(container.querySelector('[data-testid="tool-inline-diff-op-nodiff"]')).toBeNull();
    expect(container).not.toHaveTextContent('FAKE_FROM_OBSERVATION');
  });

  it('Write 新建文件无 diff：显示新建行数/字节摘要，不画假行', () => {
    renderInline(op({
      operationId: 'op-created', toolName: 'workspace_write',
      toolResult: JSON.stringify({
        path: 'outputs/plan.md', bytes: 42, changeType: 'created',
        contentSummary: { lines: 4, bytes: 42, chars: 40 }, registered: true,
      }),
    }));
    const detail = screen.getByTestId('tool-inline-detail-op-created');
    expect(detail).toHaveTextContent('plan.md');
    expect(detail).toHaveTextContent('新建文件');
    expect(detail).toHaveTextContent('4 行');
    expect(detail).toHaveTextContent('42 字节');
    expect(detail).toHaveTextContent(NO_DIFF_COPY);
    expect(document.querySelector('[data-testid="tool-inline-diff-op-created"]')).toBeNull();
  });

  it('Write unchanged：显示内容未变化，不生成 fake diff', () => {
    renderInline(op({
      operationId: 'op-unchanged', toolName: 'workspace_write',
      toolResult: JSON.stringify({ path: 'plan.md', changeType: 'unchanged' }),
    }));
    const detail = screen.getByTestId('tool-inline-detail-op-unchanged');
    expect(detail).toHaveTextContent('内容未变化');
    expect(detail).toHaveTextContent('这次写入与已有文件相同，没有生成 diff。');
    expect(document.querySelector('[data-testid="tool-inline-diff-op-unchanged"]')).toBeNull();
  });

  it('P2-2：历史终态 Run 中 RUNNING 且无结果：显示未完成文案，不显示旧版回放', () => {
    const { container } = renderInline(op({
      operationId: 'op-hist-running', state: 'RUNNING', toolResult: null, observation: 'HIST_RUNNING_SECRET',
    }), { historical: true });
    const detail = screen.getByTestId('tool-inline-detail-op-hist-running');
    expect(detail).toHaveTextContent('运行结束前这个工具还没有返回结果。');
    expect(detail).not.toHaveTextContent(LEGACY_COPY);
    expect(detail).not.toHaveTextContent('运行中…完成后显示结果。');
    expect(container).not.toHaveTextContent('HIST_RUNNING_SECRET');
  });

  it('P2-2：实时 RUNNING 且无结果仍显示运行中文案', () => {
    renderInline(op({
      operationId: 'op-live-running', state: 'RUNNING', toolResult: null,
    }));
    const detail = screen.getByTestId('tool-inline-detail-op-live-running');
    expect(detail).toHaveTextContent('运行中…完成后显示结果。');
    expect(detail).not.toHaveTextContent('运行结束前这个工具还没有返回结果。');
    expect(detail).not.toHaveTextContent(LEGACY_COPY);
  });

  it('旧 replay 无 toolResult：显示诚实旧回放文案，不拿 observation 补全', () => {
    const { container } = renderInline(op({
      operationId: 'op-legacy', toolResult: null, observation: 'LEGACY_OBSERVATION_SECRET',
    }), { historical: true });
    expect(screen.getByTestId('tool-inline-detail-op-legacy')).toHaveTextContent('无详细结果');
    expect(screen.getByTestId('tool-inline-detail-op-legacy')).toHaveTextContent(LEGACY_COPY);
    expect(container).not.toHaveTextContent('LEGACY_OBSERVATION_SECRET');
  });

  it('Read 内联限制前 8 行，保留续读/截断提示；unchanged 不重复展示正文', () => {
    const content = Array.from({ length: 10 }, (_, index) => `LINE_${index + 1}`).join('\n');
    const { unmount } = renderInline(op({
      operationId: 'op-read', toolName: 'workspace_read',
      toolResult: JSON.stringify({
        path: 'outputs/book.md', startLine: 5, lineCount: 10, content: `${content}\n`,
        truncated: true, nextLine: 15,
      }),
    }));
    const detail = screen.getByTestId('tool-inline-detail-op-read');
    const preview = within(detail).getByRole('region', { name: '读取预览' });
    expect(preview).toHaveAttribute('tabindex', '0');
    expect(preview).toHaveTextContent('LINE_1');
    expect(preview).toHaveTextContent('LINE_8');
    expect(preview).not.toHaveTextContent('LINE_9');
    expect(preview).not.toHaveTextContent('LINE_10');
    expect(detail).toHaveTextContent('读取行数');
    expect(detail).toHaveTextContent('10 行');
    expect(detail).toHaveTextContent('仅显示前 8 行；完整读取结果在检查器中查看。');
    expect(detail).toHaveTextContent('结果已截断；续读从第 15 行开始。');
    unmount();

    const unchanged = renderInline(op({
      operationId: 'op-read-unchanged', toolName: 'workspace_read',
      toolResult: JSON.stringify({ path: 'book.md', unchanged: true, content: 'SECRET_UNCHANGED_BODY' }),
    }));
    const unchangedDetail = screen.getByTestId('tool-inline-detail-op-read-unchanged');
    expect(unchangedDetail).toHaveTextContent('文件与上次同范围读取时相同。');
    expect(unchangedDetail).toHaveTextContent('不重复展示正文。');
    expect(unchangedDetail).not.toHaveTextContent('SECRET_UNCHANGED_BODY');
    expect(document.querySelector('[data-testid="tool-inline-read-op-read-unchanged"]')).toBeNull();
    unchanged.unmount();
  });

  it('Search 内联只显示前 3 条真实命中与剩余提示；零命中不伪造', () => {
    const matches = Array.from({ length: 5 }, (_, index) => ({
      path: `outputs/file-${index + 1}.md`, line: index + 1, text: `HIT_${index + 1}`,
    }));
    const { unmount } = renderInline(op({
      operationId: 'op-search', toolName: 'workspace_grep',
      argumentsSummary: '{"pattern":"deadline"}',
      toolResult: JSON.stringify({ path: 'outputs', pattern: 'deadline', matches, truncated: false, skippedFiles: 2 }),
    }));
    const detail = screen.getByTestId('tool-inline-detail-op-search');
    expect(detail).toHaveTextContent('deadline');
    expect(detail).toHaveTextContent('5 处');
    for (const visible of ['HIT_1', 'HIT_2', 'HIT_3']) expect(detail).toHaveTextContent(visible);
    for (const hidden of ['HIT_4', 'HIT_5']) expect(detail).not.toHaveTextContent(hidden);
    expect(detail).toHaveTextContent('仅显示前 3 处；全部 5 处命中在检查器中查看。');
    expect(detail).toHaveTextContent('跳过 2 个二进制/超限文件。');
    unmount();

    renderInline(op({
      operationId: 'op-search-empty', toolName: 'workspace_grep',
      toolResult: JSON.stringify({ path: 'outputs', pattern: 'none', matches: [], truncated: false }),
    }));
    const empty = screen.getByTestId('tool-inline-detail-op-search-empty');
    expect(empty).toHaveTextContent('未找到匹配');
    expect(empty).not.toHaveTextContent('0 处');
    expect(document.querySelector('[data-testid="tool-inline-search-op-search-empty"]')).toBeNull();
  });

  it('Glob 只显示前 3 个文件；Web 搜索命中只渲染安全外链', () => {
    const { unmount } = renderInline(op({
      operationId: 'op-glob', toolName: 'workspace_glob',
      argumentsSummary: '{"pattern":"**/*.md"}',
      toolResult: JSON.stringify({
        path: 'outputs', pattern: '**/*.md', files: ['a.md', 'b.md', 'c.md', 'd.md'], truncated: true,
      }),
    }));
    const glob = screen.getByTestId('tool-inline-detail-op-glob');
    expect(glob).toHaveTextContent('a.md');
    expect(glob).toHaveTextContent('b.md');
    expect(glob).toHaveTextContent('c.md');
    expect(glob).not.toHaveTextContent('d.md');
    expect(glob).toHaveTextContent('仅显示前 3 个文件；完整列表在检查器中查看。');
    expect(glob).toHaveTextContent('结果已截断，命中可能不完整。');
    unmount();

    renderInline(op({
      operationId: 'op-web', toolName: 'web_search',
      argumentsSummary: '{"query":"课程反馈"}',
      toolResult: JSON.stringify({
        query: '课程反馈',
        matches: [
          { title: '结果一', url: 'https://www.example.com/a', snippet: '摘要一' },
          { title: '结果二', url: 'https://docs.example.org/b', snippet: '摘要二' },
          { title: '结果三', url: 'https://third.example.net/c', snippet: '摘要三' },
          { title: '结果四', url: 'https://fourth.example.edu/d', snippet: '摘要四' },
        ],
      }),
    }));
    const web = screen.getByTestId('tool-inline-detail-op-web');
    expect(web).toHaveTextContent('结果一');
    expect(web).not.toHaveTextContent('结果四');
    expect(web).toHaveTextContent('仅显示前 3 处；全部 4 处命中在检查器中查看。');
    const link = within(web).getByRole('link', { name: '在新窗口打开 example.com' });
    expect(link).toHaveAttribute('href', 'https://www.example.com/a');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('MCP 行内显示 server · tool 与安全参数/结果摘要；敏感参数与原始 JSON 不外泄', async () => {
    const user = userEvent.setup();
    const { container, onOpenInspector } = renderInline(op({
      operationId: 'op-mcp', toolName: 'mcp__github__search_issues', resultSummary: 'MCP 工具完成',
      argumentsSummary: JSON.stringify({
        query: '登录失败', token: 'SECRET_TOKEN_VALUE', password: 'SECRET_PASSWORD',
        path: '/home/agent/private/secret.txt',
      }),
      toolResult: JSON.stringify({ raw: 'SECRET_TOOL_RESULT_BODY', Authorization: 'Bearer SECRET' }),
      observation: 'SECRET_OBSERVATION',
    }), { actionLabel: '调用 MCP 工具' });
    const detail = screen.getByTestId('tool-inline-detail-op-mcp');
    expect(detail).toHaveTextContent('服务');
    expect(detail).toHaveTextContent('github');
    expect(detail).toHaveTextContent('工具');
    expect(detail).toHaveTextContent('search_issues');
    expect(detail).toHaveTextContent('查询：登录失败');
    expect(detail).toHaveTextContent('文件：secret.txt');
    expect(detail).toHaveTextContent('MCP 工具完成');
    expect(detail).toHaveTextContent('完整参数与原始结果在检查器中查看。');
    expect(detail).not.toHaveTextContent('/home/agent/private');
    for (const secret of ['SECRET_TOKEN_VALUE', 'SECRET_PASSWORD', 'SECRET_TOOL_RESULT_BODY', 'Bearer SECRET', 'SECRET_OBSERVATION']) {
      expect(detail).not.toHaveTextContent(secret);
    }
    expect(container.querySelector('details')).toBeNull();
    await user.click(within(detail).getByRole('button', { name: '在检查器中查看完整详情' }));
    expect(onOpenInspector).toHaveBeenCalledWith({ kind: 'operation', runId: 'run-236', operationId: 'op-mcp' });
  });

  it('MCP 无法安全解析参数时不回退原始 JSON', () => {
    renderInline(op({
      operationId: 'op-mcp-raw', toolName: 'mcp__files__list',
      argumentsSummary: '{"headers":{"Authorization":"Bearer TOPSECRET"},"args":[1,2]}',
      toolResult: JSON.stringify({ items: ['raw'] }),
    }), { actionLabel: '调用 MCP 工具' });
    const detail = screen.getByTestId('tool-inline-detail-op-mcp-raw');
    expect(detail).not.toHaveTextContent('TOPSECRET');
    expect(detail).not.toHaveTextContent('Authorization');
    expect(detail).not.toHaveTextContent('{"');
    expect(detail).not.toHaveTextContent('raw');
  });

  it('FAILED：role=alert 给清洗原因+下一步；无权限不透出任何正文或 observation', () => {
    const { container } = renderInline(op({
      operationId: 'op-failed-perm', toolName: 'workspace_read', state: 'FAILED',
      errorCode: 'permission_denied', errorMessage: '没有权限读取 /home/agent/workspace/secret.txt',
      toolResult: JSON.stringify({ path: 'secret.txt', content: 'SECRET_FILE_BODY' }),
      observation: 'SECRET_OBSERVATION', argumentsSummary: '{"path":"secret.txt"}',
    }), { actionLabel: '读取文件' });
    const detail = screen.getByTestId('tool-inline-detail-op-failed-perm');
    const alert = within(detail).getByRole('alert');
    expect(alert).toHaveTextContent('为什么失败');
    expect(alert).toHaveTextContent('没有权限读取');
    expect(alert).toHaveTextContent(PERMISSION_NEXT_STEP);
    expect(detail).not.toHaveTextContent('SECRET_FILE_BODY');
    expect(detail).not.toHaveTextContent('SECRET_OBSERVATION');
    expect(container).not.toHaveTextContent('/home/agent');
    expect(detail.querySelector('pre')).toBeNull();
  });

  it('FAILED 栈/URL 不进入详情；下一行走通用下一步', () => {
    const { container } = renderInline(op({
      operationId: 'op-failed-stack', toolName: 'workspace_edit', state: 'FAILED',
      errorCode: 'E_FAIL', errorMessage: 'java.lang.IllegalStateException: boom\n\tat x.y(Z.java:1)\nhttps://internal.example/x?token=1',
    }));
    const detail = screen.getByTestId('tool-inline-detail-op-failed-stack');
    const alert = within(detail).getByRole('alert');
    expect(alert).toHaveTextContent('为什么失败');
    expect(alert).toHaveTextContent('下一步：根据上面的原因修正后重试；也可关闭详情继续处理未完成部分。');
    expect(container).not.toHaveTextContent('java.lang');
    expect(container).not.toHaveTextContent('at x.y');
    expect(container).not.toHaveTextContent('internal.example');
    expect(container).not.toHaveTextContent('token=1');
  });

  it('PARTIAL_SUCCESS：警示 role=status 在结果上方，保留成功内容；取消态保留已收但非失败', () => {
    const { unmount } = renderInline(op({
      operationId: 'op-partial', toolName: 'workspace_read', state: 'PARTIAL_SUCCESS',
      errorMessage: '部分内容受限',
      toolResult: JSON.stringify({ path: 'book.md', startLine: 1, content: '部分可读正文', lineCount: 1 }),
      observation: 'PARTIAL_OBSERVATION',
    }));
    const partial = screen.getByTestId('tool-inline-detail-op-partial');
    expect(within(partial).getByRole('status')).toHaveTextContent('工具部分完成；已成功的内容保留，未完成项见下方说明。');
    expect(partial).toHaveTextContent('部分可读正文');
    expect(partial).not.toHaveTextContent('PARTIAL_OBSERVATION');
    expect(within(partial).queryByRole('alert')).toBeNull();
    unmount();

    renderInline(op({
      operationId: 'op-cancelled', toolName: 'workspace_read', state: 'FAILED',
      errorCode: 'RUN_CANCELLED', errorMessage: '运行已由用户停止',
      toolResult: JSON.stringify({ path: 'book.md', startLine: 1, content: '已收到结果', lineCount: 1 }),
    }));
    const cancelled = screen.getByTestId('tool-inline-detail-op-cancelled');
    expect(cancelled).toHaveTextContent('已停止');
    expect(cancelled).toHaveTextContent('运行已停止，已收到结果已保留。');
    expect(cancelled).toHaveTextContent('已收到结果');
    expect(within(cancelled).queryByRole('alert')).toBeNull();
  });

  it('RUNNING（含断线重连）：role=status 不伪造结果；Esc 关闭回调用', () => {
    const { onRequestClose } = renderInline(op({
      operationId: 'op-running', toolName: 'web_search', state: 'RUNNING',
      argumentsSummary: '{"query":"价格"}', toolResult: null,
    }), { actionLabel: '搜索网页', reconnecting: true });
    const running = screen.getByTestId('tool-inline-detail-op-running');
    expect(within(running).getByRole('status')).toHaveTextContent('运行中…完成后显示结果。');
    expect(running).toHaveTextContent('连接中断，正在重连…结果到达后会更新。');
    expect(running).not.toHaveTextContent('找到');
    fireEvent.keyDown(running, { key: 'Escape' });
    expect(onRequestClose).toHaveBeenCalledTimes(1);
  });
});
