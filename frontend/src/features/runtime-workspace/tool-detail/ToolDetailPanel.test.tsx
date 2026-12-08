import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { RuntimeOperation } from '@/domain/runtime/runtime-operation';
import type { ArtifactReference } from '@/domain/runtime/types';
import { ToolDetailPanel } from './ToolDetailPanel';

function op(patch: Partial<RuntimeOperation> = {}): RuntimeOperation {
  return {
    operationId: 'tool-detail', toolName: 'workspace_read', state: 'SUCCEEDED', lifecycleStartMissing: false,
    updatedAt: '2026-12-08T00:00:01Z', argumentsSummary: '读取 outputs/report.md', resultSummary: '读取 3 行',
    observation: 'OBSERVATION_SECRET', stages: [], artifactIds: [], isRich: false, ...patch,
  };
}

function draw(operation: RuntimeOperation, onClose = vi.fn(), historical = false) {
  return render(<ToolDetailPanel operation={operation} runId="run-1" historical={historical} onClose={onClose} />);
}

describe('ToolDetailPanel（B 按需检查器）', () => {
  it('read：文件身份、起点、行数和正文；不显示 observation', () => {
    draw(op({ toolResult: JSON.stringify({ path: 'outputs/report.md', startLine: 1, content: '1 | # 标题\n2 | 第一行' }) }));
    const dialog = screen.getByRole('dialog', { name: '读取文件详情' });
    expect(dialog).toHaveTextContent('outputs/report.md');
    expect(dialog).toHaveTextContent('第 1 行');
    expect(dialog).toHaveTextContent('2 行');
    expect(dialog).toHaveTextContent('# 标题');
    expect(dialog).not.toHaveTextContent('OBSERVATION_SECRET');
  });

  it('read unchanged 时不显示“正文预览不可用”', () => {
    draw(op({ toolResult: JSON.stringify({ path: 'outputs/report.md', startLine: 1, lineCount: 120, unchanged: true,
      message: '文件与上次同范围读取时相同，请使用本轮先前的 workspace_read 结果' }) }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('与上次同范围读取相同');
    expect(dialog).toHaveTextContent('本轮先前的 workspace_read');
    expect(dialog).not.toHaveTextContent('正文预览不可用');
  });

  it('edit：真实 {path,charsBefore,charsAfter,replacements,registered} + 原始结果', () => {
    const raw = JSON.stringify({ path: 'outputs/report.md', charsBefore: 120, charsAfter: 130, replacements: 2, registered: false });
    draw(op({ toolName: 'workspace_edit', argumentsSummary: '编辑 outputs/report.md', toolResult: raw }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('outputs/report.md');
    expect(dialog).toHaveTextContent('2 次');
    expect(dialog).toHaveTextContent('120 → 130');
    expect(dialog).toHaveTextContent('未登记');
    expect(dialog).toHaveTextContent('原始结果');
    expect(dialog).toHaveTextContent(raw);
  });

  it('search：grep 命中/截断/跳过；glob 文件列表与 truncated', () => {
    const { unmount } = draw(op({
      toolName: 'workspace_grep',
      toolResult: JSON.stringify({ path: 'outputs', pattern: 'deadline', matches: [{ path: 'a.md', line: 7, text: 'deadline' }], truncated: true, skippedFiles: 3 }),
    }));
    let dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('命中 1 处');
    expect(dialog).toHaveTextContent('deadline');
    expect(dialog).toHaveTextContent('跳过 3 个二进制/超限文件');
    expect(dialog).toHaveTextContent('结果已截断');
    unmount();

    draw(op({
      operationId: 'tool-glob', toolName: 'workspace_glob',
      toolResult: JSON.stringify({ path: 'outputs', pattern: '*.md', files: ['outputs/a.md', 'outputs/b.md'], truncated: true }),
    }));
    dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('文件列表（2）');
    expect(dialog).toHaveTextContent('outputs/a.md');
    expect(dialog).toHaveTextContent('outputs/b.md');
    expect(dialog).toHaveTextContent('仅显示前 2 个文件');
    expect(dialog).not.toHaveTextContent('命中 0 处');
  });

  it('browser：真实顶层形状 + stdout JSON 解析 title/url', () => {
    draw(op({
      toolName: 'browser', argumentsSummary: '打开竞品定价页',
      toolResult: JSON.stringify({ ok: true, tool: 'browser', exit_code: 0,
        stdout: JSON.stringify({ title: '竞品定价页', url: 'https://example.com/pricing' }), stderr: '', truncated: false,
        notice: 'Agent 浏览器已重建，之前的页面状态已丢失。' }),
    }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('打开竞品定价页');
    expect(dialog).toHaveTextContent('竞品定价页');
    expect(dialog).toHaveTextContent('https://example.com/pricing');
    expect(dialog).toHaveTextContent('退出码');
    expect(dialog).toHaveTextContent('Agent 浏览器已重建');
  });

  it('browser stdout 非 JSON 时原样显示', () => {
    draw(op({
      toolName: 'browser', argumentsSummary: '查看页面',
      toolResult: JSON.stringify({ ok: true, exit_code: 0, stdout: 'URL: https://example.com/\ntitle: Example Domain\n', stderr: '' }),
    }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('URL: https://example.com/');
    expect(dialog).toHaveTextContent('Example Domain');
  });

  it('parseKind 组合：read 纯文本 / {text} 壳 / code 坏 JSON / 未知 code JSON 都回退原文', () => {
    let view = draw(op({ toolResult: '纯文本结果' }));
    let dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('纯文本结果');
    expect(dialog).not.toHaveTextContent('正文预览不可用');
    view.unmount();

    view = draw(op({ operationId: 'tool-shell', toolResult: '{"text":"完整结果"}' }));
    dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('{"text":"完整结果"}');
    expect(dialog.textContent?.trim().length).toBeGreaterThan(10);
    view.unmount();

    view = draw(op({ operationId: 'tool-bad-code', toolName: 'code_execution', toolResult: '{"stdout": "unterminated"' }));
    dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('{"stdout": "unterminated"');
    expect(dialog).not.toHaveTextContent('这次没有返回内容。');
    view.unmount();

    draw(op({ operationId: 'tool-unknown-code', toolName: 'code_execution', argumentsSummary: '运行脚本', toolResult: '{"foo":"bar"}' }));
    dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('{"foo":"bar"}');
    expect(dialog).not.toHaveTextContent('这次没有返回内容。');
  });

  it('deep_search_tool 真实 structured：摘要/来源/产物，不显示命中 0 处', () => {
    draw(op({
      operationId: 'tool-deep', toolName: 'deep_search_tool',
      toolResult: JSON.stringify({ summary: '已完成竞品定价调研', sourceCount: 12, evidenceCount: 8,
        artifacts: [{ name: '竞品报告.md' }, { name: '来源清单.csv' }] }),
    }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('深度研究');
    expect(dialog).toHaveTextContent('已完成竞品定价调研');
    expect(dialog).toHaveTextContent('12 个');
    expect(dialog).toHaveTextContent('竞品报告.md');
    expect(dialog).not.toHaveTextContent('命中 0 处');
  });

  it('code：命令、stdout/stderr、退出码与生成文件', () => {
    draw(op({
      toolName: 'code_execution', argumentsSummary: '运行检查脚本',
      toolResult: JSON.stringify({ command: 'python check.py', stdout: 'ok', stderr: 'warn', exitCode: 2, generatedFiles: ['outputs/a.csv'] }),
    }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('python check.py');
    expect(dialog).toHaveTextContent('stdout');
    expect(dialog).toHaveTextContent('stderr');
    expect(dialog).toHaveTextContent('退出码');
    expect(dialog).toHaveTextContent('outputs/a.csv');
  });

  it('运行中只显示进度，不伪造输出', () => {
    draw(op({ state: 'RUNNING', toolResult: null }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('运行中');
    expect(dialog).toHaveTextContent('完成后显示结果');
    expect(dialog).not.toHaveTextContent('OBSERVATION_SECRET');
  });

  it('失败先错误与下一步，不铺参数/原始结果', () => {
    draw(op({
      state: 'FAILED', argumentsSummary: 'SECRET_PARAM', errorMessage: '文件不存在',
      toolResult: '{"stack":"RAW_STACK"}', observation: 'OBSERVATION_SECRET',
    }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('为什么失败');
    expect(dialog).toHaveTextContent('文件不存在');
    expect(dialog).toHaveTextContent('下一步');
    expect(dialog).not.toHaveTextContent('SECRET_PARAM');
    expect(dialog).not.toHaveTextContent('RAW_STACK');
    expect(dialog).not.toHaveTextContent('OBSERVATION_SECRET');
  });

  it('FAILED + RUN_CANCELLED 显示已停止与保留结果，不显示检查输入/权限', () => {
    draw(op({ state: 'FAILED', errorCode: 'RUN_CANCELLED', errorMessage: '运行已由用户停止',
      toolResult: JSON.stringify({ path: 'a.md', startLine: 1, content: '1 | 已收到' }) }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('已停止');
    expect(dialog).toHaveTextContent('已收到结果已保留');
    expect(dialog).toHaveTextContent('1 | 已收到');
    expect(dialog).not.toHaveTextContent('为什么失败');
    expect(dialog).not.toHaveTextContent('检查输入、权限');
  });

  it('解析出结构化对象但无可展示字段时回退原始 toolResult', () => {
    draw(op({ toolName: 'workspace_edit', toolResult: '{"foo":"bar"}' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('{"foo":"bar"}');
    expect(dialog).not.toHaveTextContent('这次没有返回内容。');
  });

  it('旧 replay 无 toolResult：显示“无详细结果”，不回退 observation/参数/JSON', () => {
    draw(op({ toolResult: null, observation: 'OBSERVATION_SECRET', argumentsSummary: 'LEGACY_PARAM' }), vi.fn(), true);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('无详细结果');
    expect(dialog).toHaveTextContent('不会用模型观察内容补全');
    expect(dialog).not.toHaveTextContent('OBSERVATION_SECRET');
    expect(dialog).not.toHaveTextContent('LEGACY_PARAM');
  });

  it('live 成功但空结果：显示“这次没有返回内容。”', () => {
    draw(op({ toolResult: null, observation: 'OBSERVATION_SECRET' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('这次没有返回内容。');
    expect(screen.getByRole('dialog')).not.toHaveTextContent('OBSERVATION_SECRET');
  });

  it('截断提示使用固定文案，不伪造展开剩余', () => {
    draw(op({ toolResult: '{"content":"abc"}', toolResultTruncated: true }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('结果较长，已显示前 16K 字符；完整内容见文件或账本');
    expect(dialog).not.toHaveTextContent('展开剩余内容');
  });

  it('未知 presentation 降级为原始结果提示', () => {
    draw(op({ toolName: 'custom.emit', toolResult: '{"ok":true}', presentation: { kind: 'custom.widget.v1', schemaVersion: '1', data: {} } }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('未识别的展示协议，已显示原始结果。');
    expect(dialog).toHaveTextContent('{"ok":true}');
  });

  it('generic/MCP：参数 → 结果 → 原始 JSON', () => {
    draw(op({ toolName: 'mcp__filesystem__read', argumentsSummary: '{"path":"a.md"}', toolResult: '{"content":"hello"}' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('参数');
    expect(dialog).toHaveTextContent('结果');
    expect(dialog).toHaveTextContent('原始 JSON');
  });

  it('长输出限高并按 operationId 记忆展开态', async () => {
    const text = Array.from({ length: 25 }, (_, index) => `line ${index + 1}`).join('\n');
    const { rerender } = render(<ToolDetailPanel operation={op({ toolName: 'code_execution', toolResult: JSON.stringify({ stdout: text }) })} runId="run-1" onClose={vi.fn()} />);
    expect(screen.getByRole('button', { name: '展开剩余 5 行' })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: '展开剩余 5 行' }));
    rerender(<ToolDetailPanel operation={op({ toolName: 'code_execution', toolResult: JSON.stringify({ stdout: text }), state: 'SUCCEEDED' })} runId="run-1" onClose={vi.fn()} />);
    expect(screen.getByRole('button', { name: '收起输出' })).toBeInTheDocument();
  });

  it('产物族在面板内嵌文件身份与预览外壳，不出现 storageKey', () => {
    const artifact: ArtifactReference = {
      artifactId: 'artifact-1', runId: 'run-1', reference: 'artifact:report', name: '季度报告.md',
      artifactType: 'report', mimeType: 'text/markdown', size: 2048, visibility: 'VISIBLE', accessState: 'UNAVAILABLE',
      previewSupported: false, downloadSupported: false,
    };
    render(<ToolDetailPanel operation={op({ toolName: 'artifact_save', toolResult: JSON.stringify({ name: '季度报告.md', artifactType: 'report', size: 2048 }) })}
      runId="run-1" artifacts={[artifact]} onClose={vi.fn()} />);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('季度报告.md');
    expect(dialog).toHaveTextContent('预览与下载');
    expect(dialog).not.toHaveTextContent('storageKey');
  });

  it('关闭按钮与 Esc 调用 onClose；打开后焦点在关闭按钮', async () => {
    const onClose = vi.fn();
    draw(op({ toolResult: '{"content":"x"}' }), onClose);
    const close = screen.getByRole('button', { name: '关闭工具详情' });
    expect(close).toHaveFocus();
    await userEvent.setup().click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
