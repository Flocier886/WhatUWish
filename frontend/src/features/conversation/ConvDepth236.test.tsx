import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInitialState, runtimeReducer } from '@/domain/runtime/event-reducer';
import { projectRuntimeOperations } from '@/domain/runtime/runtime-operation';
import type { RuntimeEvent } from '@/domain/runtime/types';
import { historySuccessReplay } from '@/mocks/runtime-fixtures';
import { clearToolDetailCacheForTests } from '@/features/runtime-workspace/tool-detail/tool-detail-model';
import { ConversationStream } from './ConversationStream';
import { resetToolInlineStoreForTests } from './toolInlineStore';
import { resetReasoningFoldStoreForTests } from './reasoningFoldStore';
import { resetConversationExpansionStoreForTests } from './conversationExpansionStore';

const baseRun = historySuccessReplay.run;
const DIFF = [
  '--- a/notes.md', '+++ b/notes.md', '@@ -1,2 +1,2 @@', ' keep', '-旧行', '+新行',
].join('\n');

const ev = <T extends RuntimeEvent['payload']>(sequence: number, eventType: RuntimeEvent['eventType'], payload: T): RuntimeEvent => ({
  schemaVersion: 'v1', eventId: `evt-236-${sequence}`, sequence, eventType,
  occurredAt: `2026-12-15T00:00:${String(sequence).padStart(2, '0')}Z`,
  sessionId: baseRun.sessionId, runId: baseRun.runId, requestId: baseRun.requestId, agentId: baseRun.agentId, payload,
});

const completedRun = { ...baseRun, status: 'COMPLETED' as const, summary: '完成。', task: '检查项目' };

function stateFor(events: RuntimeEvent[], run = completedRun) {
  return runtimeReducer(createInitialState(run.sessionId), { type: 'REPLAY_LOADED', run, events });
}

function renderStream(events: RuntimeEvent[], props: Record<string, unknown> = {}, run = completedRun) {
  const state = stateFor(events, run);
  const operationsByRunId = {
    [run.runId]: projectRuntimeOperations(state.eventsByRunId[run.runId] ?? [], state.artifactsById),
  };
  const view = render(<ConversationStream state={state} operationsByRunId={operationsByRunId} {...props} />);
  return { ...view, state, operationsByRunId };
}

beforeEach(() => {
  clearToolDetailCacheForTests();
  window.localStorage.clear();
  resetToolInlineStoreForTests();
  resetReasoningFoldStoreForTests();
  resetConversationExpansionStoreForTests();
});

describe('T-20261215-236 方向 A：主对话工具行与检查器入口', () => {
  it('行摘要显示真实 Edit/Write/Read/Search/MCP/失败/部分完成信息，不夹带 raw JSON 或 observation', async () => {
    const events: RuntimeEvent[] = [
      ev(1, 'RUN_STARTED', { status: 'RUNNING', task: completedRun.task }),
      ev(2, 'TOOL_STARTED', { toolInvocationId: 'op-edit', toolName: 'workspace_edit', status: 'RUNNING', stepNo: 1, argumentsSummary: '{"path":"outputs/notes.md"}' }),
      ev(3, 'TOOL_RESULT', {
        toolInvocationId: 'op-edit', toolName: 'workspace_edit', status: 'SUCCEEDED', stepNo: 1,
        argumentsSummary: '{"path":"outputs/notes.md"}', resultSummary: '编辑 notes.md（1 处）',
        toolResult: JSON.stringify({ path: 'outputs/notes.md', changeType: 'modified', files: [{ path: 'notes.md', diff: DIFF }], addedLines: 1, removedLines: 1 }),
        observation: 'OBSERVATION_SECRET',
      }),
      ev(4, 'TOOL_STARTED', { toolInvocationId: 'op-write', toolName: 'workspace_write', status: 'RUNNING', stepNo: 2, argumentsSummary: '{"path":"outputs/plan.md"}' }),
      ev(5, 'TOOL_RESULT', {
        toolInvocationId: 'op-write', toolName: 'workspace_write', status: 'SUCCEEDED', stepNo: 2,
        argumentsSummary: '{"path":"outputs/plan.md"}',
        toolResult: JSON.stringify({ path: 'outputs/plan.md', bytes: 42, changeType: 'created', contentSummary: { lines: 4 }, registered: true }),
        observation: 'OBSERVATION_SECRET',
      }),
      ev(6, 'TOOL_STARTED', { toolInvocationId: 'op-read', toolName: 'workspace_read', status: 'RUNNING', stepNo: 3, argumentsSummary: '{"path":"outputs/book.md"}' }),
      ev(7, 'TOOL_RESULT', {
        toolInvocationId: 'op-read', toolName: 'workspace_read', status: 'SUCCEEDED', stepNo: 3,
        argumentsSummary: '{"path":"outputs/book.md"}',
        toolResult: JSON.stringify({ path: 'outputs/book.md', lineCount: 10 }),
        observation: 'OBSERVATION_SECRET',
      }),
      ev(8, 'TOOL_STARTED', { toolInvocationId: 'op-search', toolName: 'workspace_grep', status: 'RUNNING', stepNo: 4, argumentsSummary: '{"pattern":"deadline"}' }),
      ev(9, 'TOOL_RESULT', {
        toolInvocationId: 'op-search', toolName: 'workspace_grep', status: 'SUCCEEDED', stepNo: 4,
        argumentsSummary: '{"pattern":"deadline"}',
        toolResult: JSON.stringify({ pattern: 'deadline', matches: [{ path: 'a.md', line: 1, text: 'x' }, { path: 'b.md', line: 2, text: 'y' }] }),
        observation: 'OBSERVATION_SECRET',
      }),
      ev(10, 'TOOL_STARTED', { toolInvocationId: 'op-mcp', toolName: 'mcp__github__search_issues', status: 'RUNNING', stepNo: 5, argumentsSummary: '{"query":"登录失败","token":"ROW_SECRET_TOKEN"}' }),
      ev(11, 'TOOL_RESULT', {
        toolInvocationId: 'op-mcp', toolName: 'mcp__github__search_issues', status: 'SUCCEEDED', stepNo: 5,
        argumentsSummary: '{"query":"登录失败","token":"ROW_SECRET_TOKEN"}', resultSummary: 'MCP 工具完成',
        toolResult: JSON.stringify({ raw: 'RAW_TOOL_RESULT_ONLY' }), observation: 'OBSERVATION_SECRET',
      }),
      ev(12, 'TOOL_STARTED', { toolInvocationId: 'op-failed', toolName: 'workspace_edit', status: 'RUNNING', stepNo: 6, argumentsSummary: '{"path":"outputs/notes.md"}' }),
      ev(13, 'TOOL_RESULT', {
        toolInvocationId: 'op-failed', toolName: 'workspace_edit', status: 'FAILED', stepNo: 6,
        argumentsSummary: '{"path":"outputs/notes.md"}',
        errorCode: 'permission_denied', errorMessage: '无权限访问 https://internal.example/secret?token=ROW_URL_TOKEN',
        toolResult: JSON.stringify({ path: 'notes.md', content: 'RAW_FAILED_CONTENT' }),
        observation: 'OBSERVATION_SECRET',
      }),
      ev(14, 'TOOL_STARTED', { toolInvocationId: 'op-partial', toolName: 'workspace_read', status: 'RUNNING', stepNo: 7, argumentsSummary: '{"path":"outputs/book.md"}' }),
      ev(15, 'TOOL_RESULT', {
        toolInvocationId: 'op-partial', toolName: 'workspace_read', status: 'PARTIAL_SUCCESS', stepNo: 7,
        argumentsSummary: '{"path":"outputs/book.md"}', errorMessage: '部分内容受限',
        toolResult: JSON.stringify({ path: 'outputs/book.md', startLine: 1, content: '部分正文', lineCount: 1 }),
        observation: 'OBSERVATION_SECRET',
      }),
      ev(16, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成。' }),
    ];
    renderStream(events);
    // 方向 C：7 个单工具批次默认组头折叠；单工具组体保留隐藏挂载，文本断言按 tool-step 直接读取。
    expect(screen.getAllByTestId('batch-head')).toHaveLength(7);
    const editRow = screen.getByTestId('tool-step-op-edit');
    expect(editRow).toHaveTextContent('编辑文件');
    expect(editRow).toHaveTextContent('notes.md');
    expect(editRow).toHaveTextContent('+1 −1');
    const writeRow = screen.getByTestId('tool-step-op-write');
    expect(writeRow).toHaveTextContent('写入文件');
    expect(writeRow).toHaveTextContent('plan.md');
    expect(writeRow).toHaveTextContent('新建 4 行');
    const readRow = screen.getByTestId('tool-step-op-read');
    expect(readRow).toHaveTextContent('book.md');
    expect(readRow).toHaveTextContent('10 行');
    const searchRow = screen.getByTestId('tool-step-op-search');
    expect(searchRow).toHaveTextContent('deadline');
    expect(searchRow).toHaveTextContent('2 处');
    const mcpRow = screen.getByTestId('tool-step-op-mcp');
    expect(mcpRow).toHaveTextContent('github · search_issues');
    expect(mcpRow).toHaveTextContent('查询：登录失败');
    expect(mcpRow).toHaveTextContent('MCP 工具完成');
    expect(mcpRow).not.toHaveTextContent('ROW_SECRET_TOKEN');
    expect(mcpRow).not.toHaveTextContent('RAW_TOOL_RESULT_ONLY');
    expect(mcpRow).not.toHaveTextContent('{"');
    const failedRow = screen.getByTestId('tool-step-op-failed');
    expect(failedRow).toHaveTextContent('notes.md');
    expect(failedRow).toHaveTextContent('无权限访问');
    expect(failedRow).not.toHaveTextContent('internal.example');
    expect(failedRow).not.toHaveTextContent('ROW_URL_TOKEN');
    expect(failedRow).not.toHaveTextContent('RAW_FAILED_CONTENT');
    const partialRow = screen.getByTestId('tool-step-op-partial');
    expect(partialRow).toHaveTextContent('book.md');
    expect(partialRow).toHaveTextContent('部分内容受限');

    const bodyText = document.body.textContent ?? '';
    for (const forbidden of [
      'OBSERVATION_SECRET', 'RAW_TOOL_RESULT_ONLY', 'RAW_FAILED_CONTENT', 'ROW_SECRET_TOKEN',
      'ROW_URL_TOKEN', 'internal.example', '{"files"', 'outputs/',
    ]) {
      expect(bodyText).not.toContain(forbidden);
    }
  });

  it('行点击展开内联；键盘顺序 row → 行尾次级按钮 → 内联滚动区；Esc 关闭并回焦点到行；行尾按钮打开唯一检查器', async () => {
    const content = Array.from({ length: 10 }, (_, index) => `LINE_${index + 1}`).join('\n');
    const events: RuntimeEvent[] = [
      ev(1, 'RUN_STARTED', { status: 'RUNNING', task: completedRun.task }),
      ev(2, 'TOOL_STARTED', { toolInvocationId: 'op-read-nav', toolName: 'workspace_read', status: 'RUNNING', stepNo: 1, argumentsSummary: '{"path":"outputs/book.md"}' }),
      ev(3, 'TOOL_RESULT', {
        toolInvocationId: 'op-read-nav', toolName: 'workspace_read', status: 'SUCCEEDED', stepNo: 1,
        argumentsSummary: '{"path":"outputs/book.md"}',
        toolResult: JSON.stringify({ path: 'outputs/book.md', startLine: 1, lineCount: 10, content: `${content}\n` }),
        observation: '',
      }),
      ev(4, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成。' }),
    ];
    const onWorkspaceSelect = vi.fn();
    const user = userEvent.setup();
    renderStream(events, { onWorkspaceSelect });
    await user.click(screen.getByRole('button', { name: /展开运行过程/ }));
    await user.click(screen.getByTestId('batch-head'));
    const row = screen.getByTestId('tool-step-op-read-nav');
    const inspect = screen.getByTestId('tool-inspect-op-read-nav');
    expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(row).not.toHaveAttribute('aria-controls');
    expect(inspect.tagName).toBe('BUTTON');
    expect(inspect).toHaveAttribute('aria-label', '在检查器中查看读取文件详情');

    // 行按钮展开内联，不调用检查器。
    await user.click(row);
    expect(onWorkspaceSelect).not.toHaveBeenCalled();
    expect(row).toHaveAttribute('aria-expanded', 'true');
    const detailId = row.getAttribute('aria-controls');
    expect(detailId).toBe('tool-inline-detail-op-read-nav');
    const detail = document.getElementById(detailId!);
    expect(detail).not.toBeNull();
    expect(detail).toHaveAttribute('role', 'region');
    expect(detail).toHaveAccessibleName('读取文件详情');

    // 键盘顺序：row → sibling secondary button → inline read scroll region。
    row.focus();
    await user.tab();
    expect(inspect).toHaveFocus();
    await user.tab();
    const preview = within(detail!).getByRole('region', { name: '读取预览' });
    expect(preview).toHaveFocus();

    // Esc 在内联滚动区上关闭内联并回焦点到行按钮。
    await user.keyboard('{Escape}');
    expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(row).not.toHaveAttribute('aria-controls');
    expect(document.getElementById('tool-inline-detail-op-read-nav')).toBeNull();
    expect(row).toHaveFocus();

    // 行本身聚焦时 Esc 也可收起并保持焦点。
    await user.keyboard('{Enter}');
    expect(row).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Escape}');
    expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(row).toHaveFocus();

    // 行尾独立按钮打开唯一检查器 target；内联页脚按钮也打开同一 target。
    inspect.focus();
    await user.keyboard('{Enter}');
    expect(onWorkspaceSelect).toHaveBeenCalledTimes(1);
    expect(onWorkspaceSelect).toHaveBeenCalledWith({ kind: 'operation', runId: baseRun.runId, operationId: 'op-read-nav' });
    await user.click(row);
    await user.click(within(screen.getByTestId('tool-inline-detail-op-read-nav')).getByRole('button', { name: '在检查器中查看完整详情' }));
    expect(onWorkspaceSelect).toHaveBeenCalledTimes(2);
    expect(onWorkspaceSelect).toHaveBeenLastCalledWith({ kind: 'operation', runId: baseRun.runId, operationId: 'op-read-nav' });
  });

  it('虚拟化卸载/重挂后 keyed store 保留行内展开态，其他 operation 不受影响', async () => {
    const events: RuntimeEvent[] = [
      ev(1, 'RUN_STARTED', { status: 'RUNNING', task: completedRun.task }),
      ev(2, 'TOOL_STARTED', { toolInvocationId: 'op-v1', toolName: 'workspace_read', status: 'RUNNING', stepNo: 1, argumentsSummary: '{"path":"outputs/a.md"}' }),
      ev(3, 'TOOL_RESULT', {
        toolInvocationId: 'op-v1', toolName: 'workspace_read', status: 'SUCCEEDED', stepNo: 1,
        argumentsSummary: '{"path":"outputs/a.md"}', toolResult: JSON.stringify({ path: 'outputs/a.md', content: 'A', lineCount: 1 }),
        observation: '',
      }),
      ev(4, 'TOOL_STARTED', { toolInvocationId: 'op-v2', toolName: 'workspace_read', status: 'RUNNING', stepNo: 2, argumentsSummary: '{"path":"outputs/b.md"}' }),
      ev(5, 'TOOL_RESULT', {
        toolInvocationId: 'op-v2', toolName: 'workspace_read', status: 'SUCCEEDED', stepNo: 2,
        argumentsSummary: '{"path":"outputs/b.md"}', toolResult: JSON.stringify({ path: 'outputs/b.md', content: 'B', lineCount: 1 }),
        observation: '',
      }),
      ev(6, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成。' }),
    ];
    const user = userEvent.setup();
    const first = renderStream(events);
    // 两个单工具批次终态默认展开过程区、组折叠；先展开第 1 组。
    expect(screen.getByRole('button', { name: /收起运行过程/ })).toBeInTheDocument();
    await user.click(screen.getAllByTestId('batch-head')[0]!);
    await user.click(screen.getByTestId('tool-step-op-v1'));
    expect(screen.getByTestId('tool-inline-detail-op-v1')).toBeInTheDocument();
    expect(screen.queryByTestId('tool-inline-detail-op-v2')).not.toBeInTheDocument();
    first.unmount();

    // 模拟整段会话流卸载重挂：toolInlineStore 仍按 operationId 保留行内展开态；
    // Run 过程属于当前会话视图的内存作用域，重挂后重新展开第 1 组即可看到 v1 仍展开。
    renderStream(events);
    await user.click(screen.getAllByTestId('batch-head')[0]!);
    expect(screen.getByTestId('tool-step-op-v1')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('tool-inline-detail-op-v1')).toBeInTheDocument();
    expect(screen.getByTestId('tool-step-op-v2')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('tool-inline-detail-op-v2')).not.toBeInTheDocument();
  });

  it('旧回放 toolResult=null：展开行内只显示诚实旧回放说明，不拿 observation 补全', async () => {
    const events: RuntimeEvent[] = [
      ev(1, 'RUN_STARTED', { status: 'RUNNING', task: completedRun.task }),
      ev(2, 'TOOL_STARTED', { toolInvocationId: 'op-legacy-replay', toolName: 'workspace_edit', status: 'RUNNING', stepNo: 1, argumentsSummary: '{"path":"outputs/notes.md"}' }),
      ev(3, 'TOOL_RESULT', {
        toolInvocationId: 'op-legacy-replay', toolName: 'workspace_edit', status: 'SUCCEEDED', stepNo: 1,
        argumentsSummary: '{"path":"outputs/notes.md"}', resultSummary: '编辑完成',
        toolResult: null, observation: 'LEGACY_OBSERVATION_SECRET_DIFF',
      }),
      ev(4, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成。' }),
    ];
    const user = userEvent.setup();
    renderStream(events, {}, { ...completedRun, isHistorical: true });
    await user.click(screen.getByRole('button', { name: /展开运行过程/ }));
    await user.click(screen.getByTestId('tool-step-op-legacy-replay'));
    const detail = screen.getByTestId('tool-inline-detail-op-legacy-replay');
    expect(detail).toHaveTextContent('无详细结果');
    expect(detail).toHaveTextContent('这条记录来自旧版回放，只有摘要；不会用模型观察内容补全。');
    expect(document.body.textContent).not.toContain('LEGACY_OBSERVATION_SECRET_DIFF');
    expect(document.querySelector('[data-testid="tool-inline-diff-op-legacy-replay"]')).toBeNull();
  });

  it('失败行展开停在角色 alert（原因+下一步），不展示受限正文；部分完成先显示警示', async () => {
    const events: RuntimeEvent[] = [
      ev(1, 'RUN_STARTED', { status: 'RUNNING', task: completedRun.task }),
      ev(2, 'TOOL_STARTED', { toolInvocationId: 'op-fail-perm', toolName: 'workspace_read', status: 'RUNNING', stepNo: 1, argumentsSummary: '{"path":"outputs/secret.txt"}' }),
      ev(3, 'TOOL_RESULT', {
        toolInvocationId: 'op-fail-perm', toolName: 'workspace_read', status: 'FAILED', stepNo: 1,
        argumentsSummary: '{"path":"outputs/secret.txt"}', errorCode: 'permission_denied', errorMessage: '没有权限读取这个文件。',
        toolResult: JSON.stringify({ path: 'secret.txt', content: 'NO_PERMISSION_BODY' }), observation: 'NO_PERMISSION_OBSERVATION',
      }),
      ev(4, 'TOOL_STARTED', { toolInvocationId: 'op-partial-2', toolName: 'workspace_read', status: 'RUNNING', stepNo: 2, argumentsSummary: '{"path":"outputs/book.md"}' }),
      ev(5, 'TOOL_RESULT', {
        toolInvocationId: 'op-partial-2', toolName: 'workspace_read', status: 'PARTIAL_SUCCESS', stepNo: 2,
        argumentsSummary: '{"path":"outputs/book.md"}',
        toolResult: JSON.stringify({ path: 'outputs/book.md', startLine: 1, content: '可用正文', lineCount: 1 }),
        observation: 'PARTIAL_OBSERVATION',
      }),
      ev(6, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成。' }),
    ];
    const user = userEvent.setup();
    renderStream(events);
    // 方向 C：两个 stepNo 各自成组，终态默认折叠；逐组展开后验证内联详情可访问角色。
    const heads = screen.getAllByTestId('batch-head');
    expect(heads).toHaveLength(2);
    await user.click(heads[0]!);
    await user.click(screen.getByTestId('tool-step-op-fail-perm'));
    const failedDetail = screen.getByTestId('tool-inline-detail-op-fail-perm');
    expect(within(failedDetail).getByRole('alert')).toHaveTextContent('没有权限读取这个文件。');
    expect(failedDetail).toHaveTextContent('下一步：确认当前工作区授权，或换一个可访问的文件后重试。');
    expect(document.body.textContent).not.toContain('NO_PERMISSION_BODY');
    expect(document.body.textContent).not.toContain('NO_PERMISSION_OBSERVATION');
    expect(failedDetail.querySelector('pre')).toBeNull();

    await user.click(heads[1]!);
    await user.click(screen.getByTestId('tool-step-op-partial-2'));
    const partialDetail = screen.getByTestId('tool-inline-detail-op-partial-2');
    const blocks = within(partialDetail).getAllByRole('status');
    expect(blocks[0]).toHaveTextContent('工具部分完成；已成功的内容保留，未完成项见下方说明。');
    expect(partialDetail).toHaveTextContent('可用正文');
    expect(partialDetail).not.toHaveTextContent('PARTIAL_OBSERVATION');
  });

  it('展开内联详情时 Esc 不会误关外层检查器，关闭后焦点回到触发按钮', async () => {
    const events: RuntimeEvent[] = [
      ev(1, 'RUN_STARTED', { status: 'RUNNING', task: completedRun.task }),
      ev(2, 'TOOL_STARTED', { toolInvocationId: 'op-esc', toolName: 'workspace_read', status: 'RUNNING', stepNo: 1, argumentsSummary: '{"path":"outputs/a.md"}' }),
      ev(3, 'TOOL_RESULT', {
        toolInvocationId: 'op-esc', toolName: 'workspace_read', status: 'SUCCEEDED', stepNo: 1,
        argumentsSummary: '{"path":"outputs/a.md"}', toolResult: JSON.stringify({ path: 'outputs/a.md', content: 'A', lineCount: 1 }),
        observation: '',
      }),
      ev(4, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成。' }),
    ];
    const user = userEvent.setup();
    renderStream(events);
    await user.click(screen.getByRole('button', { name: /展开运行过程/ }));
    const row = screen.getByTestId('tool-step-op-esc');
    const inspect = screen.getByTestId('tool-inspect-op-esc');
    await user.click(row);
    row.focus();
    fireEvent.keyDown(row, { key: 'Escape' });
    expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(row).toHaveFocus();
    // 行尾按钮仍是独立兄弟节点，不嵌套在行按钮内。
    expect(row.contains(inspect)).toBe(false);
    expect(inspect.parentElement).toBe(row.parentElement);
  });
});
