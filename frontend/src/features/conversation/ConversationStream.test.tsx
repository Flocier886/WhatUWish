import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createInitialState, runtimeReducer } from '@/domain/runtime/event-reducer';
import type { RuntimeEvent } from '@/domain/runtime/types';
import { projectRuntimeOperations } from '@/domain/runtime/runtime-operation';
import { historySuccessReplay } from '@/mocks/runtime-fixtures';
import { ConversationStream } from './ConversationStream';
import type { UserInputSnapshot } from './user-input';

function operationsFor(state: ReturnType<typeof createInitialState>) {
  const runId = historySuccessReplay.run.runId;
  return { [runId]: projectRuntimeOperations(state.eventsByRunId[runId] ?? [], state.artifactsById) };
}

describe('ConversationStream', () => {
  it('会话读取失败时显示原因，而不是空白欢迎页', () => {
    const state = runtimeReducer(createInitialState('controlled-session'), { type: 'ISSUE_REPORTED', issue: {
      id: 'conversation-1', sessionId: 'controlled-session', message: '无法加载此会话的历史记录。',
    } });
    render(<ConversationStream state={state} />);
    expect(screen.getByRole('alert')).toHaveTextContent('无法加载此会话的历史记录。');
    expect(screen.queryByText('有什么可以一起推进的吗？')).not.toBeInTheDocument();
  });

  it('在对话中展开工具结果，并通过统一 target 打开工作区详情', async () => {
    const state = runtimeReducer(createInitialState(), { type: 'REPLAY_LOADED', run: historySuccessReplay.run, events: historySuccessReplay.events });
    const onWorkspaceSelect = vi.fn();
    render(<ConversationStream state={state} operationsByRunId={operationsFor(state)} onWorkspaceSelect={onWorkspaceSelect} />);

    expect(screen.getByText(historySuccessReplay.run.task)).toBeInTheDocument();
    expect(screen.getByText(/已完成反馈汇总/)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: /搜索内容.*pattern=满意度/ }));
    expect(screen.getByText(/48 条反馈中发现 19 条/)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: '在工作区查看 搜索内容' }));
    expect(onWorkspaceSelect).toHaveBeenCalledWith({ kind: 'operation', runId: 'run-history-success', operationId: 'tool-history-1' });
    expect(screen.queryByText(/artifact:feedback-summary-july/)).not.toBeInTheDocument();
  });

  it('only renders messages belonging to the active session', () => {
    let state = runtimeReducer(createInitialState('session-empty'), { type: 'REPLAY_LOADED', run: historySuccessReplay.run, events: historySuccessReplay.events });
    state = runtimeReducer(state, { type: 'SESSION_SELECTED', sessionId: 'session-empty' });
    render(<ConversationStream state={state} />);
    expect(screen.getByRole('heading', { name: '有什么可以一起推进的吗？' })).toBeInTheDocument();
    expect(screen.queryByText(historySuccessReplay.run.task)).not.toBeInTheDocument();
  });

  it('renders one final answer even when process and final events all contain text', () => {
    const state = runtimeReducer(createInitialState(), { type: 'REPLAY_LOADED', run: historySuccessReplay.run, events: historySuccessReplay.events });
    render(<ConversationStream state={state} />);
    expect(screen.getAllByTestId('final-answer')).toHaveLength(1);
    expect(screen.queryByText(/我会先读取反馈目录/)).not.toBeInTheDocument();
    expect(screen.queryByText(/反馈集中在节奏/)).not.toBeInTheDocument();
  });

  it('终答可直接复制原文并显示结果', async () => {
    const user = userEvent.setup();
    const clipboardWrite = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    const state = runtimeReducer(createInitialState(), { type: 'REPLAY_LOADED', run: historySuccessReplay.run, events: historySuccessReplay.events });
    render(<ConversationStream state={state} />);
    await user.click(screen.getByRole('button', { name: '复制回答原文' }));
    expect(clipboardWrite).toHaveBeenCalledWith(expect.stringContaining('已完成反馈汇总'));
    expect(await screen.findByRole('status')).toHaveTextContent('已复制');
    clipboardWrite.mockRestore();
  });

  it('只为真实 Operation 和 Artifact 渲染可用详情入口', () => {
    const state = runtimeReducer(createInitialState(), { type: 'REPLAY_LOADED', run: historySuccessReplay.run, events: historySuccessReplay.events });
    render(<ConversationStream state={state} operationsByRunId={operationsFor(state)} />);
    expect(screen.getByRole('button', { name: '执行过程 1 项操作已完成' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByRole('button', { name: '查看文件详情 课程反馈聚合表.csv' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: '展开运行状态' })).not.toBeInTheDocument();
  });

  it('终态过程默认展示工具行，用户仍可收起整个过程', async () => {
    const state = runtimeReducer(createInitialState(), { type: 'REPLAY_LOADED', run: historySuccessReplay.run, events: historySuccessReplay.events });
    render(<ConversationStream state={state} operationsByRunId={operationsFor(state)} />);
    const toggle = screen.getByRole('button', { name: '执行过程 1 项操作已完成' });
    expect(screen.getByRole('button', { name: '在工作区查看 搜索内容' })).toBeInTheDocument();
    await userEvent.setup().click(toggle);
    expect(screen.queryByRole('button', { name: '在工作区查看 搜索内容' })).not.toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('renders the formal artifact delivery card for a historical replay', () => {
    const state = runtimeReducer(createInitialState(), {
      type: 'REPLAY_LOADED', run: historySuccessReplay.run,
      events: historySuccessReplay.events.map((event) => event.eventType === 'ARTIFACT_CREATED'
        ? { ...event, payload: { ...event.payload, previewSupported: true, downloadSupported: true, preview: { kind: 'markdown', schemaVersion: 'v1' } } }
        : event),
    });
    render(<ConversationStream state={state} />);
    expect(screen.getByRole('button', { name: '预览文件 课程反馈聚合表.csv' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '下载文件 课程反馈聚合表.csv' })).toBeInTheDocument();
  });

  it('为当前 Run 与 History Replay 复用同一文件卡入口', () => {
    const events = historySuccessReplay.events.map((event) => event.eventType === 'ARTIFACT_CREATED'
      ? { ...event, payload: { ...event.payload, previewSupported: true, downloadSupported: true, preview: { kind: 'markdown', schemaVersion: 'v1' } } }
      : event);
    const liveRun = { ...historySuccessReplay.run, status: 'RUNNING' as const, summary: undefined, isHistorical: false };
    let liveState = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run: liveRun });
    events.filter((event) => event.eventType !== 'RUN_COMPLETED').forEach((event) => { liveState = runtimeReducer(liveState, { type: 'EVENT_RECEIVED', event }); });
    const { unmount } = render(<ConversationStream state={liveState} />);
    expect(screen.getByRole('button', { name: '预览文件 课程反馈聚合表.csv' })).toBeInTheDocument();
    unmount();

    const replayState = runtimeReducer(createInitialState(), { type: 'REPLAY_LOADED', run: historySuccessReplay.run, events });
    render(<ConversationStream state={replayState} />);
    expect(screen.getByRole('button', { name: '预览文件 课程反馈聚合表.csv' })).toBeInTheDocument();
  });

  it('取消回放显示中性“已停止”，保留此前回答与产物，不显示失败或完成', () => {
    const cancelledEvent: RuntimeEvent = {
      schemaVersion: 'v1', eventId: 'run-cancelled-1', sequence: 6, eventType: 'RUN_CANCELLED',
      occurredAt: '2026-07-23T00:00:09Z', sessionId: historySuccessReplay.run.sessionId,
      runId: historySuccessReplay.run.runId, requestId: historySuccessReplay.run.requestId,
      agentId: historySuccessReplay.run.agentId, payload: { status: 'CANCELLED', message: '运行已由用户停止' },
    };
    const events = [
      ...historySuccessReplay.events
        .filter((event) => event.eventType !== 'RUN_COMPLETED')
        .map((event) => event.eventType === 'ARTIFACT_CREATED'
          ? { ...event, payload: { ...event.payload, previewSupported: true, downloadSupported: true, preview: { kind: 'markdown', schemaVersion: 'v1' } } }
          : event),
      cancelledEvent,
    ];
    const state = runtimeReducer(createInitialState(), {
      type: 'REPLAY_LOADED',
      run: { ...historySuccessReplay.run, status: 'CANCELLED', summary: undefined },
      events,
    });
    render(<ConversationStream state={state} operationsByRunId={operationsFor(state)} />);

    expect(screen.getByText('已停止')).toBeInTheDocument();
    expect(screen.getByText('已保留已完成的过程与产物')).toBeInTheDocument();
    expect(screen.queryByText('本次运行未能完成')).not.toBeInTheDocument();
    expect(screen.queryByText('回答已整理完成')).not.toBeInTheDocument();
    expect(screen.getByTestId('final-answer')).toHaveTextContent('反馈集中在节奏、作业反馈和案例关联度');
    expect(screen.getByRole('button', { name: '预览文件 课程反馈聚合表.csv' })).toBeInTheDocument();
  });

  it('REPLAY_LOADED 恢复的活跃 Run 仍显示 live 状态（跨路由不出现空档）', () => {
    const run = { ...historySuccessReplay.run, status: 'RUNNING' as const, summary: undefined, finishedAt: undefined };
    const started = historySuccessReplay.events.find((event) => event.eventType === 'RUN_STARTED')!;
    const state = runtimeReducer(createInitialState(run.sessionId), { type: 'REPLAY_LOADED', run, events: [started] });
    expect(state.runsById[run.runId].isHistorical).toBe(true);
    render(<ConversationStream state={state} />);
    expect(screen.getByRole('status')).toHaveTextContent('正在分析你的问题');
  });

  it('待启动消息按阶段文案展示，并带附件名与状态而非 fileId', () => {
    render(<ConversationStream state={createInitialState('session-pending')} pendingRun={{
      task: '读取附件并总结', stage: 'uploading-attachments',
      attachments: [{ name: 'acceptance-notes.txt', status: '上传中' }],
    }} />);
    expect(screen.getByTestId('pending-run')).toBeInTheDocument();
    expect(screen.getByTestId('pending-run-status')).toHaveTextContent('正在上传附件…');
    expect(screen.getByText('acceptance-notes.txt')).toBeInTheDocument();
    expect(screen.getByText('上传中')).toBeInTheDocument();
    expect(screen.queryByText(/file-|fileId/i)).not.toBeInTheDocument();
  });

  it('shows active feedback before the first model response arrives', () => {
    const run = { ...historySuccessReplay.run, status: 'RUNNING' as const, summary: undefined, isHistorical: false };
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: historySuccessReplay.events[0] });
    render(<ConversationStream state={state} />);
    expect(screen.getByRole('status')).toHaveTextContent('正在分析你的问题');
    expect(screen.getByTestId('final-answer')).toHaveTextContent('正在生成回答');
  });

  it('运行中的过程组默认展开并原位展示当前工具', () => {
    const run = { ...historySuccessReplay.run, status: 'RUNNING' as const, summary: undefined, isHistorical: false };
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    historySuccessReplay.events
      .filter((event) => event.eventType !== 'RUN_COMPLETED')
      .forEach((event) => { state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event }); });
    const operations = operationsFor(state);
    const current = operations[run.runId][0];
    operations[run.runId] = [{ ...current, state: 'RUNNING' }];
    render(<ConversationStream state={state} operationsByRunId={operations} />);
    expect(screen.getByRole('button', { name: /正在执行任务.*正在搜索内容/ })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: '在工作区查看 搜索内容' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('正在');
  });

  describe('HITL 暂停标记', () => {
    const hitlRun = {
      runId: 'run-hitl', sessionId: 'session-hitl', requestId: 'request-hitl', agentId: 'react-runtime',
      task: '统计本月新增用户', status: 'WAITING_USER_INPUT' as const,
      startedAt: '2026-12-01T08:00:00Z', finishedAt: '2026-12-01T08:00:10Z', isHistorical: false,
    };
    const waitingEvent: RuntimeEvent = {
      schemaVersion: 'v1', eventId: 'hitl-waiting', sequence: 1, eventType: 'RUN_WAITING_USER_INPUT',
      occurredAt: '2026-12-01T08:00:10Z', sessionId: hitlRun.sessionId, runId: hitlRun.runId,
      requestId: hitlRun.requestId, agentId: hitlRun.agentId,
      payload: {
        status: 'WAITING_USER_INPUT', message: '等待用户回答', requestId: 'ui_1', kind: 'QUESTION',
        question: '要用哪个口径统计本月新增用户？', options: [{ id: 'opt_1', label: '按注册时间' }], allowFreeText: true,
      },
    };
    const snapshot: UserInputSnapshot = {
      requestId: 'ui_1', runId: hitlRun.runId, sessionId: hitlRun.sessionId, kind: 'QUESTION',
      question: '要用哪个口径统计本月新增用户？', options: [{ id: 'opt_1', label: '按注册时间' }],
      allowFreeText: true, status: 'PENDING', loadState: 'READY', submitting: false,
    };
    const waitingState = () => {
      let state = runtimeReducer(createInitialState(hitlRun.sessionId), {
        type: 'RUN_CREATED', run: { ...hitlRun, status: 'CONNECTING', finishedAt: undefined },
      });
      state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: waitingEvent });
      return state;
    };

    it('等待时只显示暂停标记与问题摘要，回答动作指回下方 Dock', async () => {
      const onFocusUserInput = vi.fn();
      render(<ConversationStream state={waitingState()} userInputsByRunId={{ [hitlRun.runId]: snapshot }}
        onFocusUserInput={onFocusUserInput} />);

      expect(screen.getByText('Agent 已暂停，等待你回答')).toBeInTheDocument();
      expect(screen.getByText('要用哪个口径统计本月新增用户？')).toBeInTheDocument();
      expect(screen.queryByRole('radio')).not.toBeInTheDocument();
      await userEvent.setup().click(screen.getByRole('button', { name: '在下方回答' }));
      expect(onFocusUserInput).toHaveBeenCalled();
    });

    it('已回答且续跑已创建时显示完成事实，不再写“正在继续”', () => {
      render(<ConversationStream state={waitingState()} userInputsByRunId={{
        [hitlRun.runId]: {
          ...snapshot, status: 'ANSWERED', answerOptionId: 'opt_1',
          resumeRequestId: 'resume_1', resumeRunId: 'run-resumed',
        },
      }} onFocusUserInput={vi.fn()} />);

      expect(screen.getByText('已回答：按注册时间')).toBeInTheDocument();
      expect(screen.getByText('回答已提交，后续运行已开始。')).toBeInTheDocument();
      expect(screen.queryByText(/正在继续/)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '在下方回答' })).not.toBeInTheDocument();
      expect(screen.getByText('查看问题与回答')).toBeInTheDocument();
    });

    it('answer 已保存但 resume 未完成时提供“继续运行”，不重复回答', async () => {
      const onResumeUserInput = vi.fn();
      render(<ConversationStream state={waitingState()} userInputsByRunId={{
        [hitlRun.runId]: { ...snapshot, status: 'ANSWERED', answerOptionId: 'opt_1', resumeRequestId: 'resume_1' },
      }} onFocusUserInput={vi.fn()} onResumeUserInput={onResumeUserInput} />);

      expect(screen.getByText('回答已保存，运行没有继续。')).toBeInTheDocument();
      await userEvent.setup().click(screen.getByRole('button', { name: '继续运行' }));
      expect(onResumeUserInput).toHaveBeenCalledWith(hitlRun.runId, 'ui_1');
      expect(screen.queryByRole('button', { name: '提交回答' })).not.toBeInTheDocument();
    });

    it('停止回放不把内部占位文本当作模型正文', () => {
      let state = runtimeReducer(waitingState(), { type: 'EVENT_RECEIVED', event: {
        ...waitingEvent, eventId: 'llm-placeholder', sequence: 2, eventType: 'LLM_RESPONSE',
        payload: { llmInvocationId: 'llm-placeholder', text: '历史记录未保存可展示的模型文本。', scene: 'react-think' },
      } });
      state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: {
        ...waitingEvent, eventId: 'hitl-cancelled', sequence: 3, eventType: 'RUN_CANCELLED',
        payload: { status: 'CANCELLED', message: '用户停止' },
      } });
      render(<ConversationStream state={state} userInputsByRunId={{
        [hitlRun.runId]: { ...snapshot, status: 'CANCELLED' },
      }} />);
      expect(screen.queryByText('历史记录未保存可展示的模型文本。')).not.toBeInTheDocument();
      expect(screen.getByText('该问题已随运行停止')).toBeInTheDocument();
    });

    it('源 Run 停止后暂停标记显示只读问题与选项，不再提供回答入口', () => {
      const state = runtimeReducer(waitingState(), { type: 'EVENT_RECEIVED', event: {
        ...waitingEvent, eventId: 'hitl-cancelled', sequence: 2, eventType: 'RUN_CANCELLED',
        payload: { status: 'CANCELLED', message: '用户停止' },
      } });
      render(<ConversationStream state={state} userInputsByRunId={{
        [hitlRun.runId]: { ...snapshot, status: 'CANCELLED' },
      }} />);
      expect(screen.getByText('该问题已随运行停止')).toBeInTheDocument();
      expect(screen.getByTestId('user-input-history')).toHaveTextContent('要用哪个口径统计本月新增用户？');
      expect(screen.getByTestId('user-input-history')).toHaveTextContent('按注册时间');
      expect(screen.queryByRole('button', { name: '在下方回答' })).not.toBeInTheDocument();
      expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    });

    it('未知 kind 安全降级为普通问题标记，不渲染计划审批交互', () => {
      render(<ConversationStream state={waitingState()} userInputsByRunId={{
        [hitlRun.runId]: { ...snapshot, kind: 'PLAN_APPROVAL' },
      }} onFocusUserInput={vi.fn()} />);
      expect(screen.getByText('Agent 已暂停，等待你回答')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /批准/ })).not.toBeInTheDocument();
    });
  });
});
