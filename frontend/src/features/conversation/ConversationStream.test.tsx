import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createInitialState, runtimeReducer } from '@/domain/runtime/event-reducer';
import { historySuccessReplay } from '@/mocks/runtime-fixtures';
import { ConversationStream } from './ConversationStream';

describe('ConversationStream', () => {
  it('renders tool observation on an explicit, functional detail control', async () => {
    const state = runtimeReducer(createInitialState(), {
      type: 'REPLAY_LOADED',
      run: historySuccessReplay.run,
      events: historySuccessReplay.events,
    });

    render(<ConversationStream state={state} />);

    expect(screen.getByText(historySuccessReplay.run.task)).toBeInTheDocument();
    expect(screen.getByText(/已完成反馈汇总/)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: '展开工具详情' }));
    expect(screen.getByText(/48 条反馈中发现 19 条/)).toBeInTheDocument();
    expect(screen.queryByText(/run-history-success/)).not.toBeInTheDocument();
    expect(screen.queryByText(/artifact:feedback-summary-july/)).not.toBeInTheDocument();
  });

  it('only renders messages belonging to the active session', () => {
    let state = runtimeReducer(createInitialState('session-empty'), {
      type: 'REPLAY_LOADED',
      run: historySuccessReplay.run,
      events: historySuccessReplay.events,
    });
    state = runtimeReducer(state, { type: 'SESSION_SELECTED', sessionId: 'session-empty' });

    render(<ConversationStream state={state} />);

    expect(screen.getByRole('heading', { name: '有什么可以一起推进的吗？' })).toBeInTheDocument();
    expect(screen.queryByText(historySuccessReplay.run.task)).not.toBeInTheDocument();
  });

  it('renders one final answer even when process and final events all contain text', () => {
    const state = runtimeReducer(createInitialState(), {
      type: 'REPLAY_LOADED',
      run: historySuccessReplay.run,
      events: historySuccessReplay.events,
    });

    render(<ConversationStream state={state} />);

    expect(screen.getAllByTestId('final-answer')).toHaveLength(1);
    expect(screen.queryByText(/我会先读取反馈目录/)).not.toBeInTheDocument();
    expect(screen.queryByText(/反馈集中在节奏/)).not.toBeInTheDocument();
  });

  it('does not render inert expand buttons for status and artifact activities', () => {
    const state = runtimeReducer(createInitialState(), {
      type: 'REPLAY_LOADED',
      run: historySuccessReplay.run,
      events: historySuccessReplay.events,
    });

    render(<ConversationStream state={state} />);

    expect(screen.getAllByRole('button', { name: '展开工具详情' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: '展开运行状态' })).not.toBeInTheDocument();
  });

  it('shows active feedback before the first model response arrives', () => {
    const run = { ...historySuccessReplay.run, status: 'RUNNING' as const, summary: undefined, isHistorical: false };
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: historySuccessReplay.events[0] });

    render(<ConversationStream state={state} />);

    expect(screen.getByRole('status')).toHaveTextContent('正在分析你的问题');
    expect(screen.getByTestId('final-answer')).toHaveTextContent('正在生成回答');
  });
});
