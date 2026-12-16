import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RuntimeOperation } from '@/domain/runtime/runtime-operation';
import { buildToolDetailModel, buildToolFailureCopy, clearToolDetailCacheForTests, sanitizeFailureMessage } from './tool-detail-model';
import { ToolDetailPanel } from './ToolDetailPanel';

function op(patch: Partial<RuntimeOperation> = {}): RuntimeOperation {
  return {
    operationId: 'detail-236', toolName: 'workspace_read', state: 'SUCCEEDED', lifecycleStartMissing: false,
    updatedAt: '2026-12-15T00:00:01Z', stages: [], artifactIds: [], isRich: false,
    observation: 'OBSERVATION_SECRET', ...patch,
  };
}

function draw(operation: RuntimeOperation, historical = false) {
  return render(<ToolDetailPanel operation={operation} runId="run-236" historical={historical} onClose={vi.fn()} />);
}

const DIFF_2_HUNKS = [
  '--- a/notes.md', '+++ b/notes.md',
  '@@ -1,2 +1,2 @@', ' keep', '-old', '+new',
  '@@ -10,2 +10,2 @@', ' tail', '-before', '+after',
].join('\n');

beforeEach(() => clearToolDetailCacheForTests());

describe('T-20261215-236 检查器完整视图', () => {
  it('workspace_write 归入编辑家族：真实字段、新建摘要与不伪造 diff', () => {
    const model = buildToolDetailModel(op({
      toolName: 'workspace_write',
      toolResult: JSON.stringify({
        path: 'outputs/plan.md', bytes: 42, changeType: 'created', registered: true,
        contentSummary: { lines: 4, bytes: 42, chars: 40 }, next: '已登记到产物',
      }),
    }));
    expect(model.family).toBe('edit');
    expect(model.edit).toMatchObject({
      path: 'outputs/plan.md', bytes: 42, changeType: 'created', registered: true,
      contentSummary: { lines: 4, bytes: 42, chars: 40 },
    });

    draw(op({
      operationId: 'detail-write-created', toolName: 'workspace_write',
      toolResult: JSON.stringify({
        path: 'outputs/plan.md', bytes: 42, changeType: 'created', registered: true,
        contentSummary: { lines: 4 },
      }),
    }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('写入结果');
    expect(dialog).toHaveTextContent('新建文件');
    expect(dialog).toHaveTextContent('写入行数');
    expect(dialog).toHaveTextContent('4 行');
    expect(dialog).toHaveTextContent('大小');
    expect(dialog).toHaveTextContent('42 B');
    expect(dialog).toHaveTextContent('登记状态');
    expect(dialog).toHaveTextContent('已登记');
    expect(dialog).toHaveTextContent('这次没有生成逐行 diff，仅显示变更摘要。');
    expect(dialog).not.toHaveTextContent('新建 4 行');
    expect(dialog).not.toHaveTextContent('before');
  });

  it('workspace_write unchanged：只显示内容未变化，不伪造 diff', () => {
    draw(op({
      operationId: 'detail-write-unchanged', toolName: 'workspace_write',
      toolResult: JSON.stringify({ path: 'outputs/plan.md', changeType: 'unchanged' }),
    }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('内容未变化');
    expect(dialog).toHaveTextContent('这次写入与已有文件相同，没有生成 diff。');
    expect(dialog).not.toHaveTextContent('这次没有生成逐行 diff，仅显示变更摘要。');
  });

  it('workspace_edit 完整 diff：显示全部 hunk + 截断提示；presentation 可作为来源，observation 不参与', () => {
    const { unmount } = draw(op({
      operationId: 'detail-edit-full', toolName: 'workspace_edit',
      toolResult: JSON.stringify({
        path: 'outputs/notes.md', files: [{ path: 'notes.md', diff: DIFF_2_HUNKS }],
        addedLines: 2, removedLines: 2, diffTruncated: true,
      }),
      observation: 'OBSERVATION_IGNORED_DIFF',
    }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('编辑结果');
    expect(dialog).toHaveTextContent('+2 −2');
    expect(dialog).toHaveTextContent('new');
    expect(dialog).toHaveTextContent('after');
    expect(dialog).toHaveTextContent('diff 可能被截断，仅显示已收到部分；完整文件请下载或在文件库查看。');
    expect(dialog).not.toHaveTextContent('OBSERVATION_IGNORED_DIFF');
    unmount();

    draw(op({
      operationId: 'detail-edit-presentation', toolName: 'workspace_edit', toolResult: null,
      presentation: { kind: 'workspace.edit.v1', schemaVersion: '1', data: { path: 'notes.md', diff: DIFF_2_HUNKS } },
    }));
    expect(screen.getByRole('dialog')).toHaveTextContent('after');
  });

  it('Read 检查器显示完整正文（不截 8 行），读取行数忽略末尾换行', () => {
    const content = Array.from({ length: 12 }, (_, index) => `FULL_${index + 1}`).join('\n');
    draw(op({
      operationId: 'detail-read-full', toolName: 'workspace_read',
      toolResult: JSON.stringify({ path: 'outputs/book.md', startLine: 1, content: `${content}\n` }),
    }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('12 行');
    expect(dialog).not.toHaveTextContent('13 行');
    const reader = within(dialog).getByRole('region', { name: '读取内容' });
    expect(reader).toHaveAttribute('tabindex', '0');
    expect(reader).toHaveTextContent('FULL_1');
    expect(reader).toHaveTextContent('FULL_8');
    expect(reader).toHaveTextContent('FULL_12');
  });

  it('Search 检查器显示全部命中；未找到显示“未找到匹配”', () => {
    const matches = Array.from({ length: 5 }, (_, index) => ({
      path: `outputs/f-${index + 1}.md`, line: index + 1, text: `ALL_HIT_${index + 1}`,
    }));
    const { unmount } = draw(op({
      operationId: 'detail-search-all', toolName: 'workspace_grep',
      resultSummary: '找到 5 处',
      toolResult: JSON.stringify({ path: 'outputs', pattern: 'deadline', matches }),
    }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('命中 5 处');
    for (let index = 1; index <= 5; index += 1) expect(dialog).toHaveTextContent(`ALL_HIT_${index}`);
    unmount();

    draw(op({
      operationId: 'detail-search-empty', toolName: 'workspace_grep',
      toolResult: JSON.stringify({ path: 'outputs', pattern: 'none', matches: [] }),
    }));
    expect(screen.getByRole('dialog')).toHaveTextContent('未找到匹配');
  });

  it('MCP 检查器：server/tool + 安全参数 + 结果 + 原始 JSON 折叠 details；敏感参数不进参数摘要', () => {
    draw(op({
      operationId: 'detail-mcp', toolName: 'mcp__github__search_issues',
      argumentsSummary: JSON.stringify({ query: '登录失败', token: 'SECRET_MCP_TOKEN', headers: { Authorization: 'Bearer X' } }),
      resultSummary: 'MCP 工具完成',
      toolResult: JSON.stringify({ raw: 'SECRET_RAW_RESULT', ok: true }),
    }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('github');
    expect(dialog).toHaveTextContent('search_issues');
    expect(dialog).toHaveTextContent('查询：登录失败');
    expect(dialog).toHaveTextContent('MCP 工具完成');
    expect(dialog).not.toHaveTextContent('SECRET_MCP_TOKEN');
    expect(dialog).not.toHaveTextContent('Authorization');
    const details = dialog.querySelector('details');
    expect(details).not.toBeNull();
    expect(details).toHaveTextContent('原始 JSON');
    expect(details).toHaveTextContent('SECRET_RAW_RESULT');
  });

  it('失败/无权限：唯一 alert 显示原因+权限下一步，不展示正文、栈、URL、observation', () => {
    draw(op({
      operationId: 'detail-fail-perm', toolName: 'workspace_read', state: 'FAILED',
      errorCode: 'permission_denied',
      errorMessage: '没有权限读取 https://internal.example/x?token=1 这个文件',
      toolResult: JSON.stringify({ path: 'secret.txt', content: 'SECRET_FAILED_CONTENT' }),
      observation: 'SECRET_FAILED_OBSERVATION',
      argumentsSummary: '{"path":"outputs/secret.txt"}',
    }));
    const dialog = screen.getByRole('dialog');
    const alerts = within(dialog).getAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveTextContent('为什么失败');
    expect(alerts[0]).toHaveTextContent('没有权限读取');
    expect(alerts[0]).toHaveTextContent('下一步：确认当前工作区授权，或换一个可访问的文件后重试。');
    expect(dialog).not.toHaveTextContent('internal.example');
    expect(dialog).not.toHaveTextContent('token=1');
    expect(dialog).not.toHaveTextContent('SECRET_FAILED_CONTENT');
    expect(dialog).not.toHaveTextContent('SECRET_FAILED_OBSERVATION');
    expect(dialog).not.toHaveTextContent('secret.txt');
  });

  it('buildToolFailureCopy：栈/长文本清洗、传输类与默认文案口径', () => {
    expect(sanitizeFailureMessage('java.lang.IllegalStateException: boom\n\tat a.b(C.java:1)')).toBeUndefined();
    expect(sanitizeFailureMessage('https://internal.example/secret 失败原因')).toBe('失败原因');
    expect(sanitizeFailureMessage('长'.repeat(300))!.length).toBeLessThanOrEqual(160);
    expect(buildToolFailureCopy(op({
      state: 'FAILED', errorCode: 'material_transport_error', errorMessage: '材料服务不可用',
    }))).toEqual({
      message: '工具服务不可用或处理超时。',
      nextStep: '下一步：确认 Python 工具服务已启动、网络可达后重试；也可关闭详情继续处理未完成部分。',
    });
    expect(buildToolFailureCopy(op({ state: 'FAILED', errorMessage: '' })).message).toBe('工具没有完成。');
  });

  it('部分成功：警示 role=status 位于结果上方，保留已成功内容', () => {
    draw(op({
      operationId: 'detail-partial', toolName: 'workspace_read', state: 'PARTIAL_SUCCESS',
      errorMessage: '部分内容受限',
      toolResult: JSON.stringify({ path: 'outputs/book.md', startLine: 1, content: '可用正文', lineCount: 1 }),
    }));
    const dialog = screen.getByRole('dialog');
    const warnings = within(dialog).getAllByRole('status');
    expect(warnings[0]).toHaveTextContent('工具部分完成；已成功的内容保留，未完成项见下方说明。');
    expect(dialog).toHaveTextContent('可用正文');
    expect(dialog).not.toHaveTextContent('OBSERVATION_SECRET');
  });
});
