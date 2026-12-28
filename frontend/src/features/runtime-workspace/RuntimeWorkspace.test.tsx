import { readFileSync } from 'node:fs';
import axe from 'axe-core';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { RuntimeOperation } from '@/domain/runtime/runtime-operation';
import type { ArtifactReference, RunSummary, RuntimeEvent } from '@/domain/runtime/types';
import { storageKeyForSession } from '@/features/artifacts/workspace/artifactTabs';
import { RuntimeWorkspace } from './RuntimeWorkspace';

const operation: RuntimeOperation = {
  operationId: 'tool-1', toolName: 'deep_search_tool', state: 'PARTIAL_SUCCESS', lifecycleStartMissing: false,
  startedAt: '2026-08-16T00:00:00Z', updatedAt: '2026-08-16T00:00:03Z', argumentsSummary: '对象存储方案', resultSummary: '已形成带来源的研究摘要',
  toolResult: JSON.stringify({ summary: '已形成带来源的研究摘要', sourceCount: 2, evidenceCount: 1 }),
  observation: '原始 observation 不应进入产品 UI', artifactIds: ['artifact-1'], isRich: true,
  stages: [{ stageId: 'search-results', slotKey: 'search-results', eventId: 'event-2', sequence: 2, occurredAt: '2026-08-16T00:00:02Z', status: 'completed', label: '搜索完成', summary: '2 条来源', details: [{ label: '公开文档', value: 'example.com', href: 'https://example.com/docs', description: '对象存储公开文档' }] }],
};
const artifact: ArtifactReference = { artifactId: 'artifact-1', runId: 'run-1', reference: 'artifact:report', name: '研究报告.md', artifactType: 'report', mimeType: 'text/markdown', size: 1024, summary: '带来源的研究报告', visibility: 'VISIBLE', accessState: 'AVAILABLE', previewSupported: true, downloadSupported: true, preview: { kind: 'markdown', schemaVersion: 'v1' } };

function props() {
  return { view: 'process' as const, target: { kind: 'operation' as const, runId: 'run-1', operationId: 'tool-1' }, sessionRunIds: ['run-1'], operationsByRunId: { 'run-1': [operation] }, artifactsById: { 'artifact-1': artifact }, width: 560, collapsed: false, focused: false, mobileOpen: false, onMobileOpenChange: vi.fn(), onMobileCloseAutoFocus: vi.fn(), onSelect: vi.fn(), onViewChange: vi.fn(), onWidthChange: vi.fn(), onCollapsedChange: vi.fn(), onFocusedChange: vi.fn() };
}

describe('RuntimeWorkspace', () => {
  it('过程 tab 迁移 T-24 深度研究 renderer，并通过阶段入口选择同一 target', async () => {
    const runtimeProps = props();
    render(<RuntimeWorkspace {...runtimeProps} />);
    expect(screen.getByRole('complementary', { name: '运行详情工作区' })).toHaveTextContent('已形成带来源的研究摘要');
    expect(screen.getAllByRole('heading', { name: '深度研究' }).length).toBeGreaterThan(0);
    expect(screen.getByText('2 个')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: /搜索完成/ }));
    expect(runtimeProps.onSelect).toHaveBeenCalledWith({ kind: 'stage', runId: 'run-1', operationId: 'tool-1', stageId: 'search-results' });
    expect(screen.queryByText(/storageKey|storageRef|rawBody|原始 observation/)).not.toBeInTheDocument();
  });

  it('过程 tab 使用 toolResult 渲染，不回退 observation', () => {
    const runtimeProps = props();
    render(<RuntimeWorkspace {...runtimeProps} />);
    expect(screen.getByText('已形成带来源的研究摘要')).toBeInTheDocument();
    expect(screen.queryByText('原始 observation 不应进入产品 UI')).not.toBeInTheDocument();
  });

  it('代码过程使用 T-24 执行输出，不展示 observation', () => {
    const runtimeProps = props();
    const codeOperation: RuntimeOperation = {
      ...operation,
      toolName: 'code_execution',
      argumentsSummary: '{"source":"print(42)"}',
      resultSummary: '执行完成',
      toolResult: JSON.stringify({ command: 'python -c print(42)', stdout: '计算完成：42', exitCode: 0 }),
      observation: 'Python 执行成功。\nstdout:\n不应展示的内部观察',
      stages: [],
    };
    render(<RuntimeWorkspace {...runtimeProps}
      target={{ kind: 'operation', runId: 'run-1', operationId: 'tool-1' }}
      operationsByRunId={{ 'run-1': [codeOperation] }} />);
    expect(screen.getByRole('heading', { name: '执行输出' })).toBeInTheDocument();
    expect(screen.getByText('计算完成：42')).toBeInTheDocument();
    expect(screen.queryByText(/不应展示的内部观察/)).not.toBeInTheDocument();
  });

  it('没有 toolResult 时显示无详细结果，不显示 observation 或死文案', () => {
    const runtimeProps = props();
    const emptyOperation: RuntimeOperation = {
      ...operation,
      toolResult: null,
      argumentsSummary: undefined,
      resultSummary: undefined,
      errorMessage: undefined,
      observation: '/secret/observation 不应进入首屏',
      stages: [],
    };
    render(<RuntimeWorkspace {...runtimeProps}
      target={{ kind: 'operation', runId: 'run-1', operationId: 'tool-1' }}
      operationsByRunId={{ 'run-1': [emptyOperation] }} />);
    expect(screen.queryByText('/secret/')).not.toBeInTheDocument();
    expect(screen.queryByText('该步骤无摘要')).not.toBeInTheDocument();
  });

  it('展示受控阶段详情且不输出原始 JSON', () => {
    const runtimeProps = props();
    const unavailable = { ...operation.stages[0], stageId: 'unknown', unavailable: true, summary: '该过程详情暂不可展示', details: [{ label: '阶段状态', value: 'running' }] };
    render(<RuntimeWorkspace {...runtimeProps} target={{ kind: 'stage', runId: 'run-1', operationId: 'tool-1', stageId: 'unknown' }} operationsByRunId={{ 'run-1': [{ ...operation, stages: [unavailable] }] }} />);
    expect(screen.getAllByText('该过程详情暂不可展示')).not.toHaveLength(0);
    expect(screen.getByText(/原始数据不会直接显示/)).toBeInTheDocument();
  });

  it('阶段详情只显示受控阶段内容，不再重复研究概览与阶段导航', () => {
    const runtimeProps = props();
    render(<RuntimeWorkspace {...runtimeProps} target={{ kind: 'stage', runId: 'run-1', operationId: 'tool-1', stageId: 'search-results' }} />);
    expect(screen.getByRole('heading', { name: '搜索完成' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: '研究阶段' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '查看总体结果与限制' })).not.toBeInTheDocument();
  });

  it('阶段详情安全展示 versioned adapter 提供的来源链接', () => {
    const runtimeProps = props();
    render(<RuntimeWorkspace {...runtimeProps} target={{ kind: 'stage', runId: 'run-1', operationId: 'tool-1', stageId: 'search-results' }} />);
    expect(screen.getByRole('link', { name: '打开来源 公开文档' })).toHaveAttribute('href', 'https://example.com/docs');
    expect(screen.getByRole('link', { name: '打开来源 公开文档' })).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });

  it('不同 Rich Tool 使用自己的工作区名称', () => {
    const runtimeProps = props();
    render(<RuntimeWorkspace {...runtimeProps} operationsByRunId={{ 'run-1': [{ ...operation, toolName: 'code_interpreter' }] }} />);
    expect(screen.getByRole('heading', { name: '多步代码分析详情' })).toBeInTheDocument();
  });

  it('产物区用统一查看器加载后端许可的预览并保留下载', async () => {
    const previousFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, headers: new Headers({ 'content-type': 'text/markdown' }), text: async () => '# 可阅读的研究报告' });
    const runtimeProps = props();
    try {
      render(<RuntimeWorkspace {...runtimeProps} view="artifacts" target={{ kind: 'artifact', runId: 'run-1', artifactId: 'artifact-1' }} />);
      expect(await screen.findByRole('heading', { name: '可阅读的研究报告' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '下载文件 研究报告.md' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /放大阅读/ })).not.toBeInTheDocument();
    } finally { globalThis.fetch = previousFetch; }
  });

  it('产物失效时展示访问原因且不请求预览正文', async () => {
    const previousFetch = globalThis.fetch;
    globalThis.fetch = vi.fn();
    const runtimeProps = props();
    try {
      render(<RuntimeWorkspace {...runtimeProps} view="artifacts" target={{ kind: 'artifact', runId: 'run-1', artifactId: 'artifact-1' }} artifactsById={{ 'artifact-1': { ...artifact, accessState: 'NOT_FOUND', previewSupported: false, downloadSupported: false } }} />);
      expect(await screen.findByRole('alert')).toHaveTextContent('这个文件不存在或已被删除');
      expect(screen.queryByRole('button', { name: '下载文件 研究报告.md' })).not.toBeInTheDocument();
      expect(globalThis.fetch).not.toHaveBeenCalled();
    } finally { globalThis.fetch = previousFetch; }
  });

  it('过程与产物一级视图通过受控回调切换，产物预览保持内联', async () => {
    const runtimeProps = props();
    const { rerender } = render(<RuntimeWorkspace {...runtimeProps} />);
    await userEvent.setup().click(screen.getByRole('tab', { name: /产物/ }));
    expect(runtimeProps.onViewChange).toHaveBeenCalledWith('artifacts');
    rerender(<RuntimeWorkspace {...runtimeProps} view="artifacts" target={{ kind: 'artifact', runId: 'run-1', artifactId: 'artifact-1' }} />);
    expect(screen.queryByRole('button', { name: /放大阅读/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '下载文件 研究报告.md' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('预览服务暂时不可用'));
  });

  it('折叠与专注由外部受控状态负责，不再出现跟随按钮', async () => {
    const runtimeProps = props();
    render(<RuntimeWorkspace {...runtimeProps} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '折叠运行详情' }));
    await user.click(screen.getByRole('button', { name: '进入详情专注模式' }));
    expect(runtimeProps.onCollapsedChange).toHaveBeenCalledWith(true);
    expect(runtimeProps.onFocusedChange).toHaveBeenCalledWith(true);
    expect(screen.queryByRole('button', { name: /跟随最新/ })).not.toBeInTheDocument();
    expect(screen.queryByText('正在跟随最新')).not.toBeInTheDocument();
  });

  it('T-20261213-164：详情滚动区可键盘聚焦且有可访问名称', () => {
    render(<RuntimeWorkspace {...props()} />);
    const regions = screen.getAllByRole('region', { name: '运行详情内容' });
    expect(regions).toHaveLength(1);
    expect(regions[0]).toHaveAttribute('tabindex', '0');
  });

  it('移动 Sheet 关闭动作交给受控 Dialog 并保留同一详情内容', async () => {
    const runtimeProps = props();
    render(<RuntimeWorkspace {...runtimeProps} mobileOpen />);
    const dialog = screen.getByRole('dialog', { name: '深度研究详情' });
    expect(dialog).toHaveTextContent('深度研究详情');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(within(dialog).getByRole('region', { name: '运行详情内容' })).toHaveAttribute('tabindex', '0');
    await userEvent.setup().click(screen.getByRole('button', { name: '关闭运行详情' }));
    expect(runtimeProps.onMobileOpenChange).toHaveBeenCalledWith(false);
  });

  it('手机产物外层不重复文件名，Sheet 仍以全名标识，详情可展开查看', async () => {
    const name = '季度增长复盘_按区域及渠道对比_数据处理与计算脚本_最终确认版本.ts';
    render(<RuntimeWorkspace {...props()} view="artifacts" mobileOpen
      target={{ kind: 'artifact', runId: 'run-1', artifactId: 'artifact-1' }}
      artifactsById={{ 'artifact-1': { ...artifact, name, previewSupported: false, preview: undefined } }} />);
    const dialog = screen.getByRole('dialog', { name });
    expect(dialog.querySelector('header')).toHaveTextContent('工作台');
    expect(dialog.querySelector('header')).not.toHaveTextContent(name);
    expect(dialog.querySelector('[data-artifact-document-title]')).toHaveTextContent(name);
    await userEvent.setup().click(within(dialog).getByText('详情'));
    expect(dialog.querySelector('details[open] dd')).toHaveTextContent(name);
  });

  it('手机产物查看器文档头不形成嵌套 banner（landmark-banner-is-top-level）', async () => {
    const previousFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true, headers: new Headers({ 'content-type': 'text/markdown' }), text: async () => '# 季度复盘',
    });
    try {
      render(<RuntimeWorkspace {...props()} view="artifacts" mobileOpen
        target={{ kind: 'artifact', runId: 'run-1', artifactId: 'artifact-1' }} />);
      const dialog = screen.getByRole('dialog', { name: '研究报告.md' });
      expect(await within(dialog).findByRole('heading', { name: '季度复盘' })).toBeInTheDocument();
      // 文档头在命名 region 内（查看器/加载后均同结构）；section 作用域使 header 不升级为页面 banner。
      expect(within(dialog).getByRole('region', { name: '运行详情内容' }).querySelector('header')).not.toBeNull();
      const results = await axe.run(dialog, {
        runOnly: { type: 'rule', values: ['landmark-banner-is-top-level'] },
        rules: { 'color-contrast': { enabled: false } },
      });
      expect(results.violations).toEqual([]);
    } finally { globalThis.fetch = previousFetch; }
  });

  it('T-228：移动 Sheet Esc 关闭交回受控状态', async () => {
    const runtimeProps = props();
    render(<RuntimeWorkspace {...runtimeProps} mobileOpen />);
    const user = userEvent.setup();
    await user.keyboard('{Escape}');
    expect(runtimeProps.onMobileOpenChange).toHaveBeenCalledWith(false);
    expect(screen.getByRole('dialog', { name: '深度研究详情' })).toBeInTheDocument();
  });

  it('移动 Stage Sheet 保留返回同一父 Operation 的层级动作', async () => {
    const runtimeProps = props();
    render(<RuntimeWorkspace {...runtimeProps} target={{ kind: 'stage', runId: 'run-1', operationId: 'tool-1', stageId: 'search-results' }} mobileOpen />);
    await userEvent.setup().click(screen.getByRole('button', { name: '返回研究概览' }));
    expect(runtimeProps.onSelect).toHaveBeenCalledWith({ kind: 'operation', runId: 'run-1', operationId: 'tool-1' });
  });

  it('header 只在上下文与标题不同时显示，不重复产物/文件/过程标题', () => {
    const runtimeProps = props();
    const headerText = () => screen.getByRole('complementary', { name: '运行详情工作区' })
      .querySelector('header')?.textContent ?? '';
    const safeArtifact = { ...artifact, previewSupported: false, downloadSupported: false, accessState: 'UNAVAILABLE' as const, preview: undefined };
    const { rerender } = render(<RuntimeWorkspace {...runtimeProps}
      view="artifacts" target={{ kind: 'artifact', runId: 'run-1', artifactId: 'artifact-1' }}
      artifactsById={{ 'artifact-1': safeArtifact }} />);
    expect(headerText()).toContain('工作台');
    expect(headerText()).toContain('研究报告.md');

    rerender(<RuntimeWorkspace {...runtimeProps} view="artifacts" target={undefined} />);
    expect(headerText()).toContain('工作台产物');
    expect(headerText()).not.toContain('产物产物');

    rerender(<RuntimeWorkspace {...runtimeProps} view="files" target={undefined} sessionFiles={[]} />);
    expect(headerText()).toContain('工作台会话文件');

    rerender(<RuntimeWorkspace {...runtimeProps} view="process" target={undefined} />);
    expect(headerText()).toContain('运行过程');
    expect(headerText()).not.toContain('工具过程');
  });

  it('产物 tab 选中产物时 host 只保留一个标题，viewer 不再重复 h2', () => {
    const safeArtifact = { ...artifact, previewSupported: false, preview: undefined };
    render(<RuntimeWorkspace {...props()} view="artifacts"
      target={{ kind: 'artifact', runId: 'run-1', artifactId: 'artifact-1' }}
      artifactsById={{ 'artifact-1': safeArtifact }} />);
    expect(screen.getAllByRole('heading', { name: '研究报告.md' })).toHaveLength(1);
  });

  it('文件 tab 只保留一个“会话文件”标题，列表不再重复标题', () => {
    render(<RuntimeWorkspace {...props()} view="files" target={undefined} sessionFilesState="READY"
      sessionFiles={[{
        fileId: 'f-1', sessionId: 's-1', name: 'brief.pdf', mimeType: 'application/pdf', size: 2048,
        status: 'READY', createdAt: '2026-11-29T00:00:00Z', preview: { kind: 'pdf', schemaVersion: 'v1' }, downloadSupported: true,
      }]} />);
    expect(screen.getAllByText('会话文件')).toHaveLength(1);
    expect(screen.getByText('1 个文件')).toBeInTheDocument();
  });

  it('移动 sheet 文件 tab 也只有一个标题', () => {
    render(<RuntimeWorkspace {...props()} view="files" target={undefined} mobileOpen sessionFilesState="READY"
      sessionFiles={[{
        fileId: 'f-1', sessionId: 's-1', name: 'brief.pdf', mimeType: 'application/pdf', size: 2048,
        status: 'READY', createdAt: '2026-11-29T00:00:00Z', preview: { kind: 'pdf', schemaVersion: 'v1' }, downloadSupported: true,
      }]} />);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getAllByText('会话文件')).toHaveLength(1);
  });

  it('.detailBody 主正文使用 14px token，时间/计数/状态等元信息保持 12px', () => {
    const css = readFileSync('src/features/runtime-workspace/RuntimeWorkspace.module.css', 'utf8');
    const block = css.match(/\.detailBody\s*\{([^}]*)\}/s)?.[1] ?? '';
    expect(block).toMatch(/font-size:\s*var\(--fs-ui\)/);
    expect(block).not.toMatch(/font-size:\s*var\(--fs-meta\)/);
    expect(css).toMatch(/\.facts dt[^}]*font-size:\s*var\(--fs-meta\)/s);
  });

  it('T-156 R1：args-draft target 直接展示参数草稿，不需要 RuntimeOperation', () => {
    const runtimeProps = props();
    render(<RuntimeWorkspace {...runtimeProps}
      target={{ kind: 'args-draft', runId: 'run-1', toolCallId: 'call-1' }}
      operationsByRunId={{ 'run-1': [] }}
      toolArgsDraftsByToolCallId={{ 'call-1': {
        runId: 'run-1', llmInvocationId: 'llm-1', toolCallId: 'call-1', toolName: 'workspace_write',
        argsText: '{"path":"outputs/report.md"', lastChunkIndex: 1, truncated: false, parse: 'partial',
      } }} />);

    expect(screen.getByTestId('tool-args-draft-panel')).toHaveTextContent('参数中');
    expect(screen.getByTestId('tool-args-draft-panel-text')).toHaveTextContent('outputs/report.md');
    expect(screen.getByRole('complementary', { name: '运行详情工作区' }).querySelector('header')?.textContent)
      .toContain('工具参数');
    expect(screen.queryByText(/已不在当前会话投影中/)).not.toBeInTheDocument();
  });

  it('T-20261213-161：流中选中草稿后下一帧只增长，不重置面板或回落空态', () => {
    const runtimeProps = props();
    const draftBase = {
      runId: 'run-1', llmInvocationId: 'llm-1', toolCallId: 'call-1', toolName: 'workspace_write',
      truncated: false, parse: 'partial' as const,
    };
    const { rerender } = render(<RuntimeWorkspace {...runtimeProps}
      target={{ kind: 'args-draft', runId: 'run-1', toolCallId: 'call-1' }}
      operationsByRunId={{ 'run-1': [] }}
      toolArgsDraftsByToolCallId={{ 'call-1': { ...draftBase, argsText: '{"path":"outputs/re', lastChunkIndex: 1 } }} />);

    expect(screen.getByTestId('tool-args-draft-panel')).toHaveTextContent('参数中');
    expect(screen.getByTestId('tool-args-draft-panel-text')).toHaveTextContent('outputs/re');

    rerender(<RuntimeWorkspace {...runtimeProps}
      target={{ kind: 'args-draft', runId: 'run-1', toolCallId: 'call-1' }}
      operationsByRunId={{ 'run-1': [] }}
      toolArgsDraftsByToolCallId={{ 'call-1': { ...draftBase, argsText: '{"path":"outputs/report.md', lastChunkIndex: 2 } }} />);

    // 同一 target/面板保持，内容随帧增长；不得切到“草稿已结束”。
    expect(screen.getByTestId('tool-args-draft-panel')).toHaveTextContent('参数中');
    expect(screen.getByTestId('tool-args-draft-panel-text')).toHaveTextContent('outputs/report.md');
    expect(screen.queryByTestId('tool-args-draft-ended')).not.toBeInTheDocument();
  });

  it('T-156 R1：草稿已被 STARTED 清除时 target 回退前不空白、不崩', () => {
    const runtimeProps = props();
    render(<RuntimeWorkspace {...runtimeProps}
      target={{ kind: 'args-draft', runId: 'run-1', toolCallId: 'call-gone' }}
      operationsByRunId={{ 'run-1': [] }} />);

    expect(screen.getByTestId('tool-args-draft-ended')).toHaveTextContent('该参数草稿已结束');
    expect(screen.getByRole('complementary', { name: '运行详情工作区' })).toBeInTheDocument();
  });

  it('阶段摘要与详情按 Markdown 渲染，不出现字面量 ## 或表格分隔符', () => {
    const runtimeProps = props();
    const stage = {
      ...operation.stages[0],
      summary: '## 搜索结论\n\n**2 条来源**',
      details: [{ label: '公开文档', value: '## 来源页\n\nexample.com' }],
    };
    render(<RuntimeWorkspace {...runtimeProps}
      target={{ kind: 'stage', runId: 'run-1', operationId: 'tool-1', stageId: 'search-results' }}
      operationsByRunId={{ 'run-1': [{ ...operation, stages: [stage] }] }} />);
    expect(screen.getByRole('heading', { name: '搜索结论' })).toBeInTheDocument();
    expect(screen.getByText('2 条来源')).toBeInTheDocument();
    expect(screen.queryByText('## 搜索结论')).not.toBeInTheDocument();
    expect(screen.queryByText('## 来源页')).not.toBeInTheDocument();
  });

  describe('T-20261228-501 运行过程单一状态源', () => {
    const runningRun: RunSummary = {
      runId: 'run-1', sessionId: 's-1', requestId: 'req-1', agentId: 'agent',
      task: '任务', status: 'RUNNING',
    };
    const reasoningEvent: RuntimeEvent = {
      schemaVersion: 'v1', eventId: 'e-reasoning-1', sequence: 1, eventType: 'LLM_REASONING',
      occurredAt: '2026-12-28T00:00:00Z', sessionId: 's-1', runId: 'run-1', requestId: 'req-1', agentId: 'agent',
      payload: { llmInvocationId: 'llm-1', stepNo: 1, scene: 'llm_reasoning', text: '先核对价格页' },
    };
    const processProps = () => ({
      ...props(), view: 'process' as const, target: undefined,
      sessionRunIds: ['run-1'], operationsByRunId: { 'run-1': [] },
    });

    it('有运行概览且无事件/操作时只显示概览，不显示空文案', () => {
      render(<RuntimeWorkspace {...processProps()} runsById={{ 'run-1': runningRun }} />);
      expect(screen.getByRole('region', { name: '运行用量' })).toBeInTheDocument();
      expect(screen.queryByText('这次运行没有可展开的过程')).not.toBeInTheDocument();
    });

    it('无概览、无事件、无操作时只显示空文案', () => {
      render(<RuntimeWorkspace {...processProps()} />);
      expect(screen.getByText('这次运行没有可展开的过程')).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: '运行用量' })).not.toBeInTheDocument();
    });

    it('已结束且无用量数据的运行不渲染概览时仍显示空文案，不空白', () => {
      render(<RuntimeWorkspace {...processProps()} runsById={{ 'run-1': { ...runningRun, status: 'COMPLETED' } }} />);
      expect(screen.queryByRole('region', { name: '运行用量' })).not.toBeInTheDocument();
      expect(screen.getByText('这次运行没有可展开的过程')).toBeInTheDocument();
    });

    it('仅有 LLM_REASONING 时显示思考步骤且不显示空文案', () => {
      render(<RuntimeWorkspace {...processProps()} eventsByRunId={{ 'run-1': [reasoningEvent] }} />);
      expect(screen.getByRole('heading', { name: '模型步骤' })).toBeInTheDocument();
      expect(screen.getByTestId('llm-reasoning-llm-1')).toHaveTextContent('深度思考');
      expect(screen.queryByText('这次运行没有可展开的过程')).not.toBeInTheDocument();
    });

    it('有工具操作时显示操作列表且不显示空文案', () => {
      render(<RuntimeWorkspace {...processProps()} operationsByRunId={{ 'run-1': [operation] }} />);
      expect(screen.getByRole('heading', { name: '工具操作' })).toBeInTheDocument();
      expect(screen.queryByText('这次运行没有可展开的过程')).not.toBeInTheDocument();
    });
  });

  it('T-20261214-201：深链 artifactId 不存在时回列表并展示说明，不创建空标签', async () => {
    window.history.replaceState({}, '', '/c/s-1?panel=artifacts&run=run-1&artifactId=deleted-artifact');
    const onClearArtifactSelection = vi.fn();
    try {
      render(<RuntimeWorkspace {...props()} view="artifacts" target={undefined}
        session={{ sessionId: 's-1', title: '会话', updatedAt: '', runCount: 1 }}
        replayStateByRunId={{ 'run-1': 'READY' }}
        onClearArtifactSelection={onClearArtifactSelection} />);
      expect(await screen.findByText('链接的产物不存在或已删除，已返回全部产物。')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: '全部产物' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /研究报告\.md/ })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /已打开/ })).not.toBeInTheDocument();
      expect(onClearArtifactSelection).toHaveBeenCalledOnce();
      expect(window.sessionStorage.getItem(storageKeyForSession('s-1')) ?? '').not.toContain('deleted-artifact');
    } finally {
      window.history.replaceState({}, '', '/');
      window.sessionStorage.clear();
    }
  });

  it('T-20261214-201：host 产物→过程→产物切换保留打开集合与持久化', async () => {
    window.history.replaceState({}, '', '/');
    const artifact2: ArtifactReference = { ...artifact, artifactId: 'artifact-2', name: '附录.md' };
    window.sessionStorage.setItem(storageKeyForSession('s-1'), JSON.stringify({
      version: 1,
      tabs: [
        { runId: 'run-1', artifactId: 'artifact-1', openedAt: 1 },
        { runId: 'run-1', artifactId: 'artifact-2', openedAt: 2 },
      ],
    }));
    const runtimeProps = {
      ...props(),
      session: { sessionId: 's-1', title: '会话', updatedAt: '', runCount: 1 },
      artifactsById: { 'artifact-1': artifact, 'artifact-2': artifact2 },
      replayStateByRunId: { 'run-1': 'READY' as const },
    };
    const storedTabIds = () => {
      const raw = window.sessionStorage.getItem(storageKeyForSession('s-1')) ?? '{}';
      return (JSON.parse(raw) as { tabs?: Array<{ artifactId: string }> }).tabs?.map((tab) => tab.artifactId) ?? [];
    };
    try {
      const { rerender } = render(<StrictMode>
        <RuntimeWorkspace {...runtimeProps} view="process"
          target={{ kind: 'operation', runId: 'run-1', operationId: 'tool-1' }} />
      </StrictMode>);
      rerender(<StrictMode>
        <RuntimeWorkspace {...runtimeProps} view="artifacts" target={undefined} />
      </StrictMode>);
      expect(await screen.findByRole('button', { name: /已打开 2 个产物/ })).toBeInTheDocument();

      // 切到过程：产物工作区卸载，持久化不得被清空。
      rerender(<StrictMode>
        <RuntimeWorkspace {...runtimeProps} view="process"
          target={{ kind: 'operation', runId: 'run-1', operationId: 'tool-1' }} />
      </StrictMode>);
      expect(storedTabIds()).toEqual(['artifact-1', 'artifact-2']);

      // 切回产物：从 sessionStorage 恢复打开集合。
      rerender(<StrictMode>
        <RuntimeWorkspace {...runtimeProps} view="artifacts" target={undefined} />
      </StrictMode>);
      expect(await screen.findByRole('button', { name: /已打开 2 个产物/ })).toBeInTheDocument();
      await waitFor(() => expect(storedTabIds()).toEqual(['artifact-1', 'artifact-2']));
    } finally {
      window.sessionStorage.clear();
    }
  });
});
