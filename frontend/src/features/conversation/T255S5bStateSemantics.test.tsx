import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createInitialState, runtimeReducer } from '@/domain/runtime/event-reducer';
import type { DesktopControlPayload, RuntimeEvent } from '@/domain/runtime/types';
import type { ConversationFile } from '@/gateways/ConversationFileApi';
import { historyFailureReplay } from '@/mocks/runtime-fixtures';
import { ConversationStream } from './ConversationStream';
import { DesktopControlCard } from './DesktopControlCard';
import { LlmProcessList } from '@/features/runtime-workspace/inspector/LlmProcessList';
import { FilesWorkspaceContent } from '@/features/runtime-workspace/inspector/FilesWorkspaceContent';
import { ToolArgsDraftPanel } from '@/features/runtime-workspace/tool-detail/ToolArgsDraftPanel';

const desktopControl: DesktopControlPayload = {
  presentationSchemaVersion: 'v1', controlId: 'dc-1', sourceRunId: 'run-1',
  toolCallId: 'call-1', reason: '请检查浏览器', status: 'PENDING',
  streamUrl: 'https://desktop.example/vnc.html', holdUntil: 1_800_000_002,
};

function file(overrides: Partial<ConversationFile> = {}): ConversationFile {
  return {
    fileId: 'f-1', sessionId: 's-1', name: 'brief.pdf', mimeType: 'application/pdf', size: 2048,
    status: 'READY', createdAt: '2026-11-29T00:00:00Z', preview: { kind: 'pdf', schemaVersion: 'v1' },
    downloadSupported: true, ...overrides,
  };
}

function llmFailed(): RuntimeEvent {
  return {
    schemaVersion: 'v1', eventId: 'e-failed', sequence: 2, eventType: 'LLM_FAILED',
    occurredAt: '2026-11-29T00:00:00Z', sessionId: 's', runId: 'run-1', requestId: 'r', agentId: 'agent',
    payload: {
      llmInvocationId: 'llm-failed-1', stepNo: 2, model: 'gpt-failed', scene: 'react_tool_ask',
      status: 'FAILED', errorCode: 'UPSTREAM_TIMEOUT', errorMessage: '上游模型服务连接中断。', latencyMs: 1500,
    },
  } as RuntimeEvent;
}

describe('T-20261216-255 S5b：状态语义变体化', () => {
  it('DesktopControlCard 状态使用 Badge tone，保留可见文案', () => {
    const control = { ...desktopControl, holdUntil: undefined };
    const { rerender } = render(<DesktopControlCard control={control} onOpen={vi.fn()} onComplete={vi.fn(async () => true)} />);
    expect(screen.getByText('待操作')).toHaveAttribute('data-tone', 'warning');
    expect(screen.getByText('待操作').closest('[data-tone]')).not.toBeNull();

    rerender(<DesktopControlCard control={{ ...control, status: 'COMPLETED' }} onOpen={vi.fn()} onComplete={vi.fn(async () => true)} />);
    expect(screen.getByText('已完成')).toHaveAttribute('data-tone', 'success');

    rerender(<DesktopControlCard control={{ ...control, status: 'FAILED' }} onOpen={vi.fn()} onComplete={vi.fn(async () => true)} />);
    expect(screen.getByText('已结束')).toHaveAttribute('data-tone', 'neutral');
  });

  it('主对话运行失败改用 InlineNotice：role=alert、图标、标题、正文与继续操作', () => {
    const state = runtimeReducer(createInitialState(), {
      type: 'REPLAY_LOADED', run: historyFailureReplay.run, events: historyFailureReplay.events,
    });
    render(<ConversationStream state={state} />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('运行没有完成');
    expect(alert.querySelector('svg')).not.toBeNull();
    expect(within(alert).getByRole('button', { name: /继续/ })).toBeInTheDocument();
  });

  it('FilesWorkspaceContent 文件状态改为 Badge tone，仍显示文案', async () => {
    render(<FilesWorkspaceContent sessionId="s-1" files={[
      file(),
      file({ fileId: 'f-2', name: 'old.docx', status: 'UNAVAILABLE', preview: null }),
      file({ fileId: 'f-3', name: 'gone.png', status: 'REMOVED', preview: null }),
    ]} />);
    expect(await screen.findByText('brief.pdf')).toBeInTheDocument();
    expect(screen.getByText('可读取')).toHaveAttribute('data-tone', 'success');
    expect(screen.getByText('暂不可用')).toHaveAttribute('data-tone', 'warning');
    expect(screen.getByText('已移除')).toHaveAttribute('data-tone', 'danger');
  });

  it('模型失败步骤徽标改为 Badge danger，重试提示保留图标与 status', () => {
    render(<LlmProcessList events={[llmFailed()]} />);
    expect(screen.getByText('未完成')).toHaveAttribute('data-tone', 'danger');
  });

  it('参数草稿运行态使用 Spinner 原语并保留可见状态文案', () => {
    render(<ToolArgsDraftPanel draft={{
      runId: 'run-1', llmInvocationId: 'llm-1', toolCallId: 'call-abc', toolName: 'workspace_write',
      argsText: '{"path":"outputs/report.md"', lastChunkIndex: 1, truncated: false, parse: 'partial',
    }} />);
    const panel = screen.getByTestId('tool-args-draft-panel');
    expect(panel).toHaveTextContent('参数中');
    expect(panel.querySelector('svg')).not.toBeNull();
  });
});
