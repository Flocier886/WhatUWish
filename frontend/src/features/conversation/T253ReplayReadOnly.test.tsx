import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createInitialState, runtimeReducer } from '@/domain/runtime/event-reducer';
import type { RunSummary } from '@/domain/runtime/types';
import { historySuccessReplay } from '@/mocks/runtime-fixtures';
import { ConversationStream } from './ConversationStream';

const replayWithArtifact = runtimeReducer(createInitialState(historySuccessReplay.run.sessionId), {
  type: 'REPLAY_LOADED',
  run: historySuccessReplay.run,
  events: historySuccessReplay.events.map((event) => event.eventType === 'ARTIFACT_CREATED'
    ? { ...event, payload: { ...event.payload, previewSupported: true, downloadSupported: true, preview: { kind: 'markdown', schemaVersion: 'v1' } } }
    : event),
});

function mockCompactViewport() {
  const original = window.matchMedia;
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: query === '(max-width: 640px)', media: query, onchange: null,
      addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }),
  });
  return () => Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: original });
}

function liveRun(runId: string, task: string, startedAt: string, isHistorical = false): RunSummary {
  return {
    runId, sessionId: 'session-t253', requestId: `request-${runId}`, agentId: 'research-react-agent',
    task, status: 'COMPLETED', startedAt, finishedAt: startedAt, summary: `回答 ${task}`, isHistorical,
  };
}

function supersedeSpies() {
  return {
    onEditTurn: vi.fn(),
    onRegenerateTurn: vi.fn(),
    onRevertTurn: vi.fn().mockResolvedValue({ ok: true }),
  };
}

const forbiddenNames = ['编辑并重跑', '重新生成', '回退到此'];

describe('T-20261216-253 被回放 Run 隐藏 supersede 操作（D-086）', () => {
  it('历史回放 Run（1440 桌面）：不渲染编辑并重跑/重新生成/回退到此，保留复制回答、展开工具/检查器与产物入口', async () => {
    const user = userEvent.setup();
    const onWorkspaceSelect = vi.fn();
    render(
      <ConversationStream
        state={replayWithArtifact}
        onWorkspaceSelect={onWorkspaceSelect}
        supersede={supersedeSpies()}
      />,
    );

    expect(screen.getByText('此运行回放 · 只读')).toBeInTheDocument();
    for (const name of forbiddenNames) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: '最后一轮操作' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '回合操作' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();

    // 复制回答保留。
    expect(screen.getByRole('button', { name: '复制回答原文' })).toBeEnabled();

    // 产物入口保留且仍能打开唯一 host。
    const artifactEntry = screen.getByRole('button', { name: /课程反馈聚合表\.csv[\s\S]*在右侧打开/ });
    await user.click(artifactEntry);
    expect(onWorkspaceSelect).toHaveBeenCalledWith({
      kind: 'artifact', runId: historySuccessReplay.run.runId, artifactId: expect.any(String),
    });

    // 展开运行过程/工具行与检查器入口保留。
    await user.click(screen.getByRole('button', { name: /展开运行过程/ }));
    expect(screen.getByTestId('tool-step-tool-history-1')).toBeInTheDocument();
    await user.click(screen.getByTestId('tool-inspect-tool-history-1'));
    expect(onWorkspaceSelect).toHaveBeenCalledWith({
      kind: 'operation', runId: historySuccessReplay.run.runId, operationId: 'tool-history-1',
    });
  });

  it('历史回放 Run（390/紧凑菜单）：无“最后一轮操作”触发按钮、无 menu/menuitem，保留复制回答与产物入口', () => {
    const restoreViewport = mockCompactViewport();
    try {
      render(
        <ConversationStream
          state={replayWithArtifact}
          supersede={supersedeSpies()}
        />,
      );
      expect(screen.getByText('此运行回放 · 只读')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '最后一轮操作' })).not.toBeInTheDocument();
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();
      for (const name of forbiddenNames) {
        expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
      }
      expect(screen.getByRole('button', { name: '复制回答原文' })).toBeEnabled();
      expect(screen.getByRole('button', { name: /课程反馈聚合表\.csv[\s\S]*在右侧打开/ })).toBeInTheDocument();
    } finally {
      restoreViewport();
    }
  });

  it('历史加载但仍在运行/等待回答时不做隐藏：三项操作仍存在并按原逻辑禁用说明', () => {
    for (const [status, expectedReason] of [
      ['RUNNING', '运行结束后可用'],
      ['WAITING_USER_INPUT', '等待回答结束后可用'],
    ] as const) {
      const historical = liveRun('run-active-historical', '检查来源', '2026-12-16T10:00:00Z', true);
      const state = runtimeReducer(createInitialState(historical.sessionId), {
        type: 'RUNS_LOADED',
        runs: [{ ...historical, status, finishedAt: undefined, summary: undefined }],
      });
      const { unmount } = render(
        <ConversationStream state={state} supersede={supersedeSpies()} />,
      );
      const edit = screen.getByRole('button', { name: '编辑并重跑' });
      const regenerate = screen.getByRole('button', { name: '重新生成' });
      const revert = screen.getByRole('button', { name: '回退到此' });
      expect(edit).toBeDisabled();
      expect(edit).toHaveAttribute('title', expectedReason);
      expect(regenerate).toBeDisabled();
      expect(regenerate).toHaveAttribute('title', expectedReason);
      expect(revert).toBeDisabled();
      expect(revert).toHaveAttribute('title', expectedReason);
      // 历史运行/等待态仍不显示“此运行回放 · 只读”标记。
      expect(screen.queryByText('此运行回放 · 只读')).not.toBeInTheDocument();
      unmount();
    }
  });

  it('历史非尾轮同样不渲染回退到此；当前 live 非历史 Run 三项仍显示并工作', async () => {
    const user = userEvent.setup();
    const historical = liveRun('run-historical', '第一轮历史问题', '2026-12-16T09:00:00Z', true);
    const live = liveRun('run-live', '第二轮当前问题', '2026-12-16T09:01:00Z', false);
    const state = runtimeReducer(createInitialState('session-t253'), { type: 'RUNS_LOADED', runs: [historical, live] });
    const callbacks = supersedeSpies();
    render(<ConversationStream state={state} supersede={callbacks} />);

    const historicalTurn = document.querySelector<HTMLElement>('[data-run-id="run-historical"]')!;
    expect(within(historicalTurn).queryByRole('button', { name: '回退到此' })).not.toBeInTheDocument();
    expect(within(historicalTurn).queryByRole('button', { name: '编辑并重跑' })).not.toBeInTheDocument();
    expect(within(historicalTurn).queryByRole('button', { name: '重新生成' })).not.toBeInTheDocument();

    const liveTurn = document.querySelector<HTMLElement>('[data-run-id="run-live"]')!;
    expect(within(liveTurn).getByRole('button', { name: '编辑并重跑' })).toBeEnabled();
    expect(within(liveTurn).getByRole('button', { name: '重新生成' })).toBeEnabled();
    expect(within(liveTurn).getByRole('button', { name: '回退到此' })).toBeEnabled();
    await user.click(within(liveTurn).getByRole('button', { name: '编辑并重跑' }));
    expect(callbacks.onEditTurn).toHaveBeenCalledWith('run-live', '第二轮当前问题');
    await user.click(within(liveTurn).getByRole('button', { name: '重新生成' }));
    expect(callbacks.onRegenerateTurn).toHaveBeenCalledWith('run-live');
    await user.click(within(liveTurn).getByRole('button', { name: '回退到此' }));
    const dialog = screen.getByRole('dialog', { name: '回退到此轮？' });
    await user.click(within(dialog).getByRole('button', { name: '回退' }));
    expect(callbacks.onRevertTurn).toHaveBeenCalledWith('run-live', '第二轮当前问题');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
