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
  it('read：文件身份、起点、行数和正文；路径只显示 basename，不显示 observation', () => {
    draw(op({ argumentsSummary: '读取报告', toolResult: JSON.stringify({ path: 'outputs/report.md', startLine: 1, content: '1 | # 标题\n2 | 第一行' }) }));
    const dialog = screen.getByRole('dialog', { name: '读取文件详情' });
    expect(screen.getByText('report.md')).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent('outputs/');
    expect(dialog).toHaveTextContent('第 1 行');
    expect(dialog).toHaveTextContent('2 行');
    expect(dialog).toHaveTextContent('# 标题');
    expect(dialog).not.toHaveTextContent('OBSERVATION_SECRET');
  });

  it('read：inputs/.whatuwish/Windows/POSIX 绝对路径都只保留文件名', () => {
    const cases = [
      { path: 'inputs/notes/a.md', file: 'a.md', hidden: 'inputs/' },
      { path: '.whatuwish/observations/skill_view-1796709360797-1.txt', file: 'skill_view-1796709360797-1.txt', hidden: '.whatuwish/' },
      { path: 'C:\\Users\\agent\\report.md', file: 'report.md', hidden: 'C:\\Users' },
      { path: '/home/agent/report.md', file: 'report.md', hidden: '/home/' },
    ];
    for (const [index, { path, file, hidden }] of cases.entries()) {
      const view = draw(op({ operationId: `read-path-${index}`, argumentsSummary: '读取报告',
        toolResult: JSON.stringify({ path, content: '内容' }) }));
      const dialog = screen.getByRole('dialog');
      expect(screen.getByText(file)).toBeInTheDocument();
      expect(dialog).not.toHaveTextContent(hidden);
      view.unmount();
    }
  });

  it('read：空路径或只有目录时显示“工作区文件”', () => {
    const cases = [undefined, '', 'outputs', 'outputs/', 'inputs', 'inputs/', '.whatuwish', '.whatuwish/observations/', 'observations', 'C:\\', '/home/agent/', '00000000-0000-4000-8000-000000000000'];
    for (const [index, path] of cases.entries()) {
      const view = draw(op({ operationId: `read-empty-${index}`, argumentsSummary: '读取报告',
        toolResult: JSON.stringify({ path, content: '内容' }) }));
      const dialog = screen.getByRole('dialog');
      expect(screen.getByText('工作区文件')).toBeInTheDocument();
      expect(dialog).not.toHaveTextContent('outputs/');
      expect(dialog).not.toHaveTextContent('inputs/');
      expect(dialog).not.toHaveTextContent('.whatuwish/');
      expect(dialog).not.toHaveTextContent('00000000-0000-4000-8000-000000000000');
      view.unmount();
    }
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
    draw(op({ toolName: 'workspace_edit', argumentsSummary: '编辑报告', toolResult: raw }));
    const dialog = screen.getByRole('dialog');
    const pathRow = screen.getByText('路径').closest('div');
    expect(pathRow).toHaveTextContent('report.md');
    expect(pathRow).not.toHaveTextContent('outputs/');
    expect(dialog).toHaveTextContent('2 次');
    expect(dialog).toHaveTextContent('120 → 130');
    expect(dialog).toHaveTextContent('未登记');
    expect(dialog).toHaveTextContent('原始结果');
    // 原始结果先清洗：路径只留 basename，其他字段保留。
    expect(dialog).toHaveTextContent('"path":"report.md"');
    expect(dialog).toHaveTextContent('"charsBefore":120');
    expect(dialog).not.toHaveTextContent('outputs/report.md');
  });

  it('edit：多文件 diff 的文件名只显示 basename', () => {
    draw(op({
      toolName: 'workspace_edit', argumentsSummary: '编辑文件',
      toolResult: JSON.stringify({
        files: [
          { path: 'outputs/a.md', diff: '@@ -1 +1 @@\n-old\n+new' },
          { path: 'inputs/b.md', diff: '@@ -1 +1 @@\n-old\n+new' },
        ],
      }),
    }));
    expect(screen.getByText('a.md')).toBeInTheDocument();
    expect(screen.getByText('b.md')).toBeInTheDocument();
    expect(screen.queryByText('outputs/a.md')).toBeNull();
    expect(screen.queryByText('inputs/b.md')).toBeNull();
  });

  it('search：grep 命中/截断/跳过；glob 文件列表与 truncated', () => {
    const { unmount } = draw(op({
      toolName: 'workspace_grep', argumentsSummary: '搜索文件',
      toolResult: JSON.stringify({ path: 'outputs', pattern: 'deadline', matches: [{ path: 'a.md', line: 7, text: 'deadline' }], truncated: true, skippedFiles: 3 }),
    }));
    let dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('命中 1 处');
    expect(screen.getByText('a.md')).toBeInTheDocument();
    expect(dialog).toHaveTextContent('deadline');
    expect(dialog).toHaveTextContent('跳过 3 个二进制/超限文件');
    expect(dialog).toHaveTextContent('结果已截断');
    unmount();

    draw(op({
      operationId: 'tool-glob', toolName: 'workspace_glob', argumentsSummary: '列出文件',
      toolResult: JSON.stringify({ path: 'outputs', pattern: '*.md', files: ['outputs/a.md', 'outputs/b.md'], truncated: true }),
    }));
    dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('文件列表（2）');
    expect(screen.getByText('a.md')).toBeInTheDocument();
    expect(screen.getByText('b.md')).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent('outputs/');
    expect(screen.queryByText('目录')).toBeNull();
    expect(dialog).toHaveTextContent('仅显示前 2 个文件');
    expect(dialog).not.toHaveTextContent('命中 0 处');
  });

  it('search：命中路径只显示 basename，已有 basename 保持不变', () => {
    draw(op({
      toolName: 'workspace_grep', argumentsSummary: '搜索文件',
      toolResult: JSON.stringify({
        path: 'outputs', pattern: 'deadline',
        matches: [
          { path: 'outputs/a.md', line: 3, text: 'deadline' },
          { path: 'b.md', line: 9, text: 'deadline' },
        ],
      }),
    }));
    const dialog = screen.getByRole('dialog');
    expect(screen.getByText('a.md')).toBeInTheDocument();
    expect(screen.getByText('b.md')).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent('outputs/');
    expect(screen.queryByText('outputs/a.md')).toBeNull();
  });

  it('search 命中摘要按安全 Markdown 渲染，不出现字面量 ** 或原始 HTML', () => {
    draw(op({
      toolName: 'workspace_grep',
      toolResult: JSON.stringify({
        path: 'outputs',
        pattern: 'deadline',
        matches: [{ path: 'a.md', line: 7, text: '**重点**：见 [说明](https://example.com/doc) <script>alert(1)</script>' }],
      }),
    }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('重点');
    expect(dialog).not.toHaveTextContent('**重点**');
    expect(screen.getByText('重点').tagName).toBe('STRONG');
    expect(screen.getByRole('link', { name: '说明' })).toHaveAttribute('href', 'https://example.com/doc');
    expect(dialog).not.toHaveTextContent('<script>');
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

  it('deep_search 摘要按 Markdown 渲染，不出现字面量 ## 或表格分隔符', () => {
    draw(op({
      operationId: 'tool-deep-md', toolName: 'deep_search_tool',
      toolResult: JSON.stringify({ summary: '## 竞品结论\n\n| 维度 | 结论 |\n| --- | --- |\n| 价格 | 偏低 |' }),
    }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('竞品结论');
    expect(dialog).not.toHaveTextContent('## 竞品结论');
    expect(dialog).not.toHaveTextContent('| --- | --- |');
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '偏低' })).toBeInTheDocument();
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
    expect(screen.getByText('a.csv')).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent('outputs/');
  });

  it('运行中只显示进度，不伪造输出', () => {
    draw(op({ state: 'RUNNING', toolResult: null }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('运行中：读取 report.md。完成后显示结果。');
    expect(dialog).not.toHaveTextContent('outputs/');
    expect(dialog).not.toHaveTextContent('report.md完成后显示结果');
    expect(dialog).not.toHaveTextContent('OBSERVATION_SECRET');
  });

  it('P1-2：终态 Run 中 RUNNING 工具不再显示“执行中/运行中”', () => {
    const { rerender } = render(<ToolDetailPanel operation={op({ state: 'RUNNING', toolResult: null })}
      runId="run-1" runStatus="COMPLETED" onClose={vi.fn()} />);
    const dialog = screen.getByRole('dialog');
    expect(dialog).not.toHaveTextContent('执行中');
    expect(dialog).not.toHaveTextContent('运行中');
    expect(dialog).toHaveTextContent('未完成');
    expect(dialog).toHaveTextContent('运行结束前这个工具还没有返回结果。');

    rerender(<ToolDetailPanel operation={op({ state: 'RUNNING', toolResult: null })}
      runId="run-1" runStatus="CANCELLED" onClose={vi.fn()} />);
    expect(screen.getByRole('dialog')).toHaveTextContent('已停止');
    expect(screen.getByRole('dialog')).not.toHaveTextContent('执行中');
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

  it('T-177 ask_user：结构化题目/选项/多选/状态/回答，原始 JSON 只进折叠区', () => {
    draw(op({
      toolName: 'ask_user',
      argumentsSummary: 'questions=[{"allowOther":true,"question":"统计范围取哪一种？","options":[{"description":…',
      toolResult: JSON.stringify({
        kind: 'QUESTION',
        questions: [{
          id: 'scope', header: '统计范围', question: '统计范围取哪一种？', multiSelect: false, allowOther: true,
          options: [{ id: 'all', label: '全部', description: '覆盖全量样本' }, { id: 'core', label: '仅核心' }],
        }],
        answers: [{ questionId: 'scope', optionIds: ['all'] }],
        requestStatus: 'ANSWERED',
      }),
    }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('问题与回答');
    expect(dialog).toHaveTextContent('统计范围取哪一种？');
    expect(dialog).toHaveTextContent('全部');
    expect(dialog).toHaveTextContent('仅核心');
    expect(dialog).toHaveTextContent('单选');
    expect(dialog).toHaveTextContent('可自由填写');
    expect(dialog).toHaveTextContent('已回答');
    expect(dialog).toHaveTextContent('你的回答：全部');
    expect(screen.getByText('原始 JSON')).toBeInTheDocument();
    const section = screen.getAllByRole('heading', { name: '问题与回答' }).at(-1)!.closest('section')!;
    expect(section).not.toHaveTextContent('allowOther');
    expect(section).not.toHaveTextContent('[{');
    expect(section).not.toHaveTextContent('"question"');
  });

  it('T-177 ask_user：ANSWERED 且 answers 为空时仍显示已回答，不显示“等待回答”', () => {
    draw(op({
      toolName: 'ask_user',
      toolResult: JSON.stringify({
        questions: [{ id: 'q1', question: '继续吗？', options: [{ id: 'yes', label: '继续' }], multiSelect: false, allowOther: false }],
        answers: [], requestStatus: 'ANSWERED',
      }),
    }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('已回答');
    expect(dialog).toHaveTextContent('已提交（未记录具体选项）');
    expect(dialog).not.toHaveTextContent('等待回答');
  });

  it('源 Run 仍 WAITING_USER_INPUT 时，问题终态快照覆盖详情标题与状态', () => {
    render(<ToolDetailPanel
      operation={op({
        toolName: 'ask_user',
        toolResult: JSON.stringify({
          questions: [{ id: 'q1', question: '继续吗？', options: [{ id: 'yes', label: '继续' }], multiSelect: false, allowOther: false }],
          answers: [], requestStatus: 'PENDING',
        }),
      })}
      runId="run-1" runStatus="WAITING_USER_INPUT" questionStatus="ANSWERED" onClose={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: '已回答详情' });
    expect(dialog).toHaveTextContent('已回答');
    expect(dialog).not.toHaveTextContent('等待回答');
  });

  it('material_transport_error：说明工具服务不可用，不断言检查输入/权限', () => {
    draw(op({
      state: 'FAILED', errorCode: 'material_transport_error', errorMessage: '材料服务不可用或处理超时',
      toolResult: null,
    }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('工具服务不可用或处理超时');
    expect(dialog).toHaveTextContent('Python 工具服务');
    expect(dialog).not.toHaveTextContent('检查输入、权限');
    expect(dialog).not.toHaveTextContent('材料服务不可用');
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

  it('产物事实：名称与路径都只显示 basename，目录不出现', () => {
    draw(op({
      toolName: 'artifact_save', argumentsSummary: '保存报告',
      toolResult: JSON.stringify({ name: 'outputs/report.md', path: 'inputs/2026/report.md', artifactType: 'report' }),
    }));
    const dialog = screen.getByRole('dialog');
    const nameRow = screen.getByText('名称').closest('div');
    const pathRow = screen.getByText('路径').closest('div');
    expect(nameRow).toHaveTextContent('report.md');
    expect(pathRow).toHaveTextContent('report.md');
    expect(dialog).not.toHaveTextContent('outputs/');
    expect(dialog).not.toHaveTextContent('inputs/');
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

  it('搜索命中卡显示 hostname、标题、Markdown 摘要与外开链接', () => {
    draw(op({
      toolName: 'web_search',
      toolResult: JSON.stringify({
        results: [
          { title: '课程反馈指南', url: 'https://www.example.com/guide', snippet: '**重点**：先看节奏' },
          { title: '无链接结果', snippet: '纯文本命中' },
        ],
      }),
    }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('课程反馈指南');
    expect(dialog).toHaveTextContent('example.com');
    expect(dialog).toHaveTextContent('无链接结果');
    expect(screen.getByText('重点').tagName).toBe('STRONG');
    const link = screen.getByRole('link', { name: '在新窗口打开 example.com' });
    expect(link).toHaveAttribute('href', 'https://www.example.com/guide');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noreferrer noopener');
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });

  it('搜索摘要清理危险 HTML，无 URL 命中降级为纯文本', () => {
    draw(op({
      toolName: 'web_search',
      toolResult: JSON.stringify({
        results: [
          { title: '危险来源', url: 'https://evil.example/x', snippet: '**安全** <script>alert(1)</script>' },
          { title: '本地来源', snippet: '<img src=x onerror=alert(1)> 纯文本' },
        ],
      }),
    }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('script, img')).toBeNull();
    expect(dialog).not.toHaveTextContent('<script>');
    expect(screen.getByText('安全').tagName).toBe('STRONG');
    expect(dialog).toHaveTextContent('纯文本');
    // 只有带 URL 的命中渲染外开链接，无 URL 命中不生成可点击元素。
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });

  it('命中缺少标题时用 URL，空 hostname 不渲染空标签', () => {
    draw(op({
      toolName: 'web_search',
      toolResult: JSON.stringify({
        results: [
          { url: 'https://example.org/a' },
          { title: '边界链接', url: 'https://' },
        ],
      }),
    }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('https://example.org/a');
    const fallbackLink = screen.getByRole('link', { name: '在新窗口打开 example.org' });
    expect(fallbackLink).toHaveTextContent('example.org');
    const noHostLink = screen.getByRole('link', { name: '在新窗口打开链接' });
    expect(noHostLink).toHaveAttribute('href', 'https://');
    expect(noHostLink.textContent).toBe('');
  });

  it('goal 与原始结果显示前清洗内部路径/键，正文保留', () => {
    draw(op({
      toolName: 'workspace_edit',
      argumentsSummary: '编辑 outputs/report.md',
      toolResult: JSON.stringify({
        path: 'outputs/report.md',
        nested: { storageKey: 'secret/key', runId: 'run-1', toolInvocationId: 'tool-1' },
        content: '保留 outputs/raw.txt',
      }),
    }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('编辑 report.md');
    expect(dialog).toHaveTextContent('原始结果');
    expect(dialog).not.toHaveTextContent('outputs/');
    expect(dialog).not.toHaveTextContent('storageKey');
    expect(dialog).not.toHaveTextContent('run-1');
    expect(dialog).not.toHaveTextContent('tool-1');
    expect(dialog).toHaveTextContent('保留 raw.txt');
  });

  it('非 JSON 原始结果清洗后为空时显示安全占位', () => {
    draw(op({ toolResult: '00000000-0000-4000-8000-000000000000' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('结果包含内部定位信息，已隐藏');
  });

  it('通配工具结果清洗后以 JSON 视图渲染 path，隐藏 outputs/storageKey/runId，复制完整清洗文本', async () => {
    const raw = JSON.stringify({
      path: 'outputs/w9-checklist.md', count: 3, ok: true,
      meta: { storageKey: 'secret/key', runId: 'run-1', toolInvocationId: 'tool-1' },
    });
    const clipboardWrite = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    draw(op({ operationId: 'json-generic', toolName: 'custom.tool', toolResult: raw }));
    const region = screen.getByRole('region', { name: 'JSON 结果' });
    expect(region).toHaveTextContent('"path":"w9-checklist.md"');
    expect(region).toHaveTextContent('"count":3');
    expect(region).toHaveTextContent('"ok":true');
    expect(region).not.toHaveTextContent('outputs/');
    expect(region).not.toHaveTextContent('storageKey');
    expect(region).not.toHaveTextContent('run-1');
    expect(region).not.toHaveTextContent('tool-1');
    expect(region).not.toHaveTextContent('OBSERVATION_SECRET');
    await userEvent.setup().click(screen.getByRole('button', { name: '复制 JSON' }));
    expect(clipboardWrite).toHaveBeenCalledWith('{"path":"w9-checklist.md","count":3,"ok":true,"meta":{}}');
    clipboardWrite.mockRestore();
  });

  it('长 JSON 工具结果默认折叠 8 行，展开/收起并在重渲染后保持', async () => {
    const payload = Object.fromEntries(Array.from({ length: 25 }, (_, index) => [`key${index}`, index]));
    const pretty = JSON.stringify(payload, null, 2);
    const operation = op({ operationId: 'json-long', toolName: 'custom.tool', toolResult: pretty });
    const { rerender } = render(<ToolDetailPanel operation={operation} runId="run-1" onClose={vi.fn()} />);
    const regionText = () => screen.getByRole('region', { name: 'JSON 结果' }).querySelector('code')!.textContent!;
    expect(regionText().split('\n')).toHaveLength(8);
    const expand = screen.getByRole('button', { name: '展开全部（27 行）' });
    expect(expand).toHaveAttribute('aria-expanded', 'false');
    await userEvent.setup().click(expand);
    expect(regionText().split('\n')).toHaveLength(27);
    rerender(<ToolDetailPanel operation={op({ operationId: 'json-long', toolName: 'custom.tool', toolResult: pretty })} runId="run-1" onClose={vi.fn()} />);
    expect(regionText().split('\n')).toHaveLength(27);
    const collapse = screen.getByRole('button', { name: '收起' });
    expect(collapse).toHaveAttribute('aria-expanded', 'true');
    await userEvent.setup().click(collapse);
    expect(regionText().split('\n')).toHaveLength(8);
  });

  it('非 JSON 文本保持普通 pre，不渲染 JSON 视图', () => {
    draw(op({ operationId: 'plain-raw', toolName: 'code_execution', toolResult: '纯文本结果' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('纯文本结果');
    expect(screen.queryByRole('region', { name: 'JSON 结果' })).toBeNull();
    expect(screen.getByText('纯文本结果')).toBeInTheDocument();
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
