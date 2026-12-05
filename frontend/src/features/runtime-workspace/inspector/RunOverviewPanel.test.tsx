import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ArtifactReference, RunSummary, RuntimeEvent } from '@/domain/runtime/types';
import type { RuntimeOperation } from '@/domain/runtime/runtime-operation';
import { RunOverviewPanel } from './RunOverviewPanel';

const artifact: ArtifactReference = {
  artifactId: 'art-1', runId: 'run-1', reference: 'art', name: 'report.md', artifactType: 'report',
  visibility: 'VISIBLE', accessState: 'AVAILABLE', previewSupported: true, downloadSupported: true,
};

const operation = { operationId: 'tool-1', toolName: 'web_search', state: 'SUCCEEDED', lifecycleStartMissing: false,
  updatedAt: '2026-11-29T00:00:01Z', artifactIds: ['art-1'], stages: [], isRich: false } as RuntimeOperation;

function event(sequence: number, eventType: RuntimeEvent['eventType'], payload: unknown): RuntimeEvent {
  return { schemaVersion: 'v1', eventId: `e-${sequence}`, sequence, eventType, occurredAt: '2026-11-29T00:00:00Z',
    sessionId: 's-1', runId: 'run-1', requestId: 'r-1', agentId: 'agent-1', payload } as RuntimeEvent;
}

function run(overrides: Partial<RunSummary> = {}): RunSummary {
  return {
    runId: 'run-1', sessionId: 's-1', requestId: 'r-1', agentId: 'agent-1', task: '分析市场',
    status: 'COMPLETED', startedAt: '2026-11-29T00:00:00Z', finishedAt: '2026-11-29T00:00:10Z',
    summary: '最终结论正文', ...overrides,
  };
}

function props(overrides: Partial<ComponentProps<typeof RunOverviewPanel>> = {}) {
  return {
    run: run(), operations: [operation], artifacts: [artifact], events: [event(1, 'LLM_RESPONSE', { text: 'hi', llmInvocationId: 'l1', stepNo: 1 })],
    sessionRunCount: 3, sessionArtifactCount: 2, replayState: 'READY' as const,
    onOpenProcess: vi.fn(), onOpenArtifacts: vi.fn(), onOpenFiles: vi.fn(), ...overrides,
  };
}

describe('RunOverviewPanel', () => {
  it('完成态展示状态、计数与最终结论', () => {
    render(<RunOverviewPanel {...props()} />);
    expect(screen.getByText('已完成')).toBeInTheDocument();
    expect(screen.getByText('最终结论正文')).toBeInTheDocument();
    expect(screen.getByText('工具调用')).toBeInTheDocument();
    expect(screen.queryByText('运行失败')).not.toBeInTheDocument();
  });

  it('纯 LLM Run 也有状态与结论，不显示假工具计数', () => {
    render(<RunOverviewPanel {...props({ operations: [], artifacts: [] })} />);
    expect(screen.getByText('已完成')).toBeInTheDocument();
    expect(screen.getByText('最终结论正文')).toBeInTheDocument();
  });

  it('最终结论与 Agent 使用用户可见文本，不泄露内部路径或 agentId', () => {
    const { container } = render(<RunOverviewPanel {...props({
      run: run({ agentId: 'react-runtime', summary: '两份文件均存放于 outputs/ 目录，artifact ID 为 art-1。' }),
      agentDisplayNames: { 'react-runtime': '研究分析 Agent' },
    })} />);
    expect(screen.getByText('研究分析 Agent')).toBeInTheDocument();
    expect(container.textContent).not.toContain('react-runtime');
    expect(container.textContent).not.toMatch(/outputs[\\/]/i);
    expect(container.textContent).not.toMatch(/\bartifact\b/i);
  });

  it('失败态显示原因与重试，不显示最终结论', () => {
    render(<RunOverviewPanel {...props({ run: run({ status: 'FAILED', summary: '假的结论', error: { message: '连接超时' } }) })} />);
    expect(screen.getByText('运行失败')).toBeInTheDocument();
    expect(screen.getByText('连接超时')).toBeInTheDocument();
    expect(screen.queryByText('假的结论')).not.toBeInTheDocument();
  });

  it('已停止保留过程与产物入口', () => {
    render(<RunOverviewPanel {...props({ run: run({ status: 'DISCONNECTED', finishedAt: undefined }) })} />);
    expect(screen.getByText('已停止')).toBeInTheDocument();
    expect(screen.getByText(/已完成的过程与产物保留/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /查看产物/ })).toBeInTheDocument();
  });

  it('加载与 replay 失败有明确状态和重试', async () => {
    const { rerender } = render(<RunOverviewPanel {...props({ replayState: 'LOADING' })} />);
    expect(screen.getByText('正在加载运行详情…')).toBeInTheDocument();
    const onRetry = vi.fn();
    rerender(<RunOverviewPanel {...props({ replayState: 'ERROR', onRetry })} />);
    expect(screen.getByRole('alert')).toHaveTextContent('无法加载运行详情');
    await userEvent.setup().click(screen.getByRole('button', { name: /重试/ }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('等待回答时概览只显示问题摘要与跳转，不承载回答表单', async () => {
    const onFocusUserInput = vi.fn();
    render(<RunOverviewPanel {...props({
      run: run({ status: 'WAITING_USER_INPUT', finishedAt: undefined, summary: undefined }),
      waitingUserInput: { question: '要用哪个口径统计本月新增用户？', statusLabel: '等待你的回答', canAnswer: true },
      onFocusUserInput,
    })} />);

    expect(screen.getByText('问题摘要')).toBeInTheDocument();
    expect(screen.getByText('要用哪个口径统计本月新增用户？')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: '去下方回答' }));
    expect(onFocusUserInput).toHaveBeenCalled();
  });

  it('已回答的问题在检查器中只读，按钮改为在下方查看', () => {
    render(<RunOverviewPanel {...props({
      run: run({ status: 'WAITING_USER_INPUT', finishedAt: undefined, summary: undefined }),
      waitingUserInput: { question: '要用哪个口径统计本月新增用户？', statusLabel: '已回答', canAnswer: false },
      onFocusUserInput: vi.fn(),
    })} />);
    expect(screen.getByRole('button', { name: '在下方查看' })).toBeInTheDocument();
  });

  it('无 Run 时展示会话概览与产物/文件入口', async () => {
    const onOpenFiles = vi.fn();
    render(<RunOverviewPanel {...props({ run: undefined, onOpenFiles })} />);
    expect(screen.getByText('会话概览')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: /查看文件/ }));
    expect(onOpenFiles).toHaveBeenCalled();
  });
});
