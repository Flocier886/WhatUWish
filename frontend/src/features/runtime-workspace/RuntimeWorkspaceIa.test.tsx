import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { RunSummary, RuntimeEvent } from '@/domain/runtime/types';
import { RuntimeWorkspace, type RuntimeWorkspaceProps } from './RuntimeWorkspace';

const run: RunSummary = {
  runId: 'run-1', sessionId: 's-1', requestId: 'r-1', agentId: 'agent-1', task: '解释概念',
  status: 'COMPLETED', startedAt: '2026-11-29T00:00:00Z', finishedAt: '2026-11-29T00:00:05Z',
  summary: '这是最终回答',
};

function llmEvent(sequence: number): RuntimeEvent {
  return {
    schemaVersion: 'v1', eventId: `e-${sequence}`, sequence, eventType: 'LLM_RESPONSE',
    occurredAt: '2026-11-29T00:00:00Z', sessionId: 's-1', runId: 'run-1', requestId: 'r-1', agentId: 'agent-1',
    payload: { llmInvocationId: `l-${sequence}`, stepNo: sequence, model: 'model-x', text: `步骤 ${sequence} 的文本` },
  } as RuntimeEvent;
}

function props(overrides: Partial<RuntimeWorkspaceProps> = {}): RuntimeWorkspaceProps {
  return {
    view: 'overview', target: undefined, following: true, hasNewActivity: false,
    sessionRunIds: ['run-1'], operationsByRunId: { 'run-1': [] }, artifactsById: {},
    width: 480, collapsed: false, focused: false, mobileOpen: false,
    onMobileOpenChange: vi.fn(), onMobileCloseAutoFocus: vi.fn(), onSelect: vi.fn(), onViewChange: vi.fn(),
    onResumeFollowing: vi.fn(), onWidthChange: vi.fn(), onCollapsedChange: vi.fn(), onFocusedChange: vi.fn(),
    runsById: { 'run-1': run }, eventsByRunId: { 'run-1': [llmEvent(1)] },
    ...overrides,
  };
}

describe('RuntimeWorkspace 五区 IA', () => {
  it('固定四个基础 tab，桌面无接管时隐藏', () => {
    render(<RuntimeWorkspace {...props()} />);
    const labels = screen.getAllByRole('tab').map((tab) => tab.textContent);
    expect(labels.map((label) => label?.replace(/\d+/g, '').trim())).toEqual(['概览', '过程', '产物', '文件']);
    expect(screen.queryByRole('tab', { name: /桌面/ })).not.toBeInTheDocument();
  });

  it('默认概览展示 Run 状态与最终结论', () => {
    render(<RuntimeWorkspace {...props()} />);
    expect(screen.getByText('已完成')).toBeInTheDocument();
    expect(screen.getByText('这是最终回答')).toBeInTheDocument();
  });

  it('纯 LLM Run 的过程区显示模型步骤', () => {
    render(<RuntimeWorkspace {...props({ view: 'process' })} />);
    expect(screen.getByRole('heading', { name: '模型步骤' })).toBeInTheDocument();
    expect(screen.getAllByText('模型步骤')[1]?.closest('summary')).not.toHaveTextContent('model-x');
    expect(screen.getAllByText(/步骤 1 的文本/).length).toBeGreaterThan(0);
  });

  it('过程区无事件时给出空态而非空白', () => {
    render(<RuntimeWorkspace {...props({ view: 'process', eventsByRunId: { 'run-1': [] } })} />);
    expect(screen.getByText('这次运行没有可展开的过程')).toBeInTheDocument();
  });

  it('同一 target 下切换到产物区并选中产物', () => {
    const artifact = {
      artifactId: 'art-1', runId: 'run-1', reference: 'call::art-1', name: 'report.md', artifactType: 'report',
      visibility: 'VISIBLE' as const, accessState: 'AVAILABLE' as const, previewSupported: false, downloadSupported: true,
    };
    render(<RuntimeWorkspace {...props({ view: 'artifacts', target: { kind: 'artifact', runId: 'run-1', artifactId: 'art-1' },
      artifactsById: { 'art-1': artifact } })} />);
    expect(screen.getAllByRole('heading', { name: 'report.md' })).not.toHaveLength(0);
    expect(screen.getByText(/此格式暂不支持预览/)).toBeInTheDocument();
  });

  it('target 仍停在阶段时，桌面区回退到当前 PENDING 接管而不是显示已结束', () => {
    render(<RuntimeWorkspace {...props({
      view: 'desktop',
      target: { kind: 'stage', runId: 'run-1', operationId: 'tool-1', stageId: 'stage-1' },
      desktopControls: [{
        presentationSchemaVersion: 'v1', controlId: 'desktop-1', sourceRunId: 'run-1', toolCallId: 'call-1',
        reason: '需要用户接管', streamUrl: 'https://desk.example/session-1', status: 'PENDING',
      }],
    })} />);
    expect(screen.getByLabelText('E2B 桌面预览')).toBeInTheDocument();
    expect(screen.getByTitle('E2B 桌面实时预览')).toBeInTheDocument();
    expect(screen.queryByText('该桌面接管已结束')).not.toBeInTheDocument();
  });

  it('URL 指向桌面但没有待处理接管时降级概览并提示一次', () => {
    render(<RuntimeWorkspace {...props({ view: 'desktop' })} />);
    expect(screen.getByText('该桌面接管已结束')).toBeInTheDocument();
    expect(screen.getByText('这是最终回答')).toBeInTheDocument();
  });
});
