import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationSnapshot, RunReplay, RunSummary, RuntimeEvent, UserInputRequest } from '@/domain/runtime/types';
import { AppError } from '@/gateways/app-error';
import type { RunEventAttachOptions, RuntimeDataSource, SessionFollowOptions } from '@/gateways/RuntimeDataSource';
import { QueryProvider } from '@/app/query/QueryProvider';
import { projectRuntimeOperations } from '@/domain/runtime/runtime-operation';
import { buildToolDetailModel } from '@/features/runtime-workspace/tool-detail/tool-detail-model';
import { deriveSessionUserInputs, selectActiveUserInput } from '@/features/conversation/user-input';
import type { SessionBridge } from './SessionProvider';
import { RunStreamProvider, useRunStreamContext } from './RunStreamProvider';

const run: RunSummary = {
  runId: 'run-1', sessionId: 's-1', requestId: 'req-1', agentId: 'agent-1', task: '任务', status: 'CONNECTING',
};

const started: RuntimeEvent = {
  schemaVersion: 'v1', eventId: 'e-1', sequence: 1, eventType: 'RUN_STARTED', occurredAt: '2026-12-02T00:00:00Z',
  sessionId: run.sessionId, runId: run.runId, requestId: run.requestId, agentId: run.agentId,
  payload: { status: 'RUNNING', task: run.task },
};

const completed: RuntimeEvent = {
  schemaVersion: 'v1', eventId: 'e-2', sequence: 2, eventType: 'RUN_COMPLETED', occurredAt: '2026-12-02T00:00:01Z',
  sessionId: run.sessionId, runId: run.runId, requestId: run.requestId, agentId: run.agentId,
  payload: { status: 'COMPLETED', summary: '完成' },
};

function replay(events: RuntimeEvent[]): RunReplay {
  return { run: { ...run, status: 'RUNNING', isHistorical: true }, events };
}

function createDataSource(overrides: Partial<RuntimeDataSource> = {}): RuntimeDataSource {
  return {
    listSessions: async () => ({ sessions: [], hasMore: false }),
    createSession: async () => ({ sessionId: 's-1', title: '', updatedAt: '', runCount: 0 }),
    updateSession: async (sessionId) => ({ sessionId, title: '', updatedAt: '', runCount: 0 }),
    deleteSession: async (sessionId) => ({ sessionId, deleted: true, runCount: 0, fileCount: 0, artifactCount: 0 }),
    getConversation: async () => ({ session: { sessionId: 's-1', title: '', updatedAt: '', runCount: 0 }, replays: [], hasMore: false }),
    listAgents: async () => [],
    startRun: async () => run,
    cancelRun: async (runId) => ({ runId, status: 'CANCELLING', accepted: true }),
    revertRun: async (runId) => ({ revertedRunIds: [runId], count: 1 }),
    subscribeRunEvents: async () => undefined,
    listRuns: async () => [run],
    getRunReplay: async () => replay([started, completed]),
    ...overrides,
  };
}

function Probe() {
  const ctx = useRunStreamContext();
  const ids = ctx.state.runIdsBySession['s-1'] ?? [];
  const events = ids.flatMap((runId) => ctx.state.eventsByRunId[runId] ?? []);
  const [startResult, setStartResult] = useState('');
  // T-116：用与 ChatPage 相同的投影验证“Run 不在快照时仍可得到 Dock 数据”。
  const snapshots = deriveSessionUserInputs(ids, ctx.state.runsById, ctx.state.eventsByRunId,
    ctx.userInputsByRequestId, {}, {}, new Set(), ctx.state.activeSessionId);
  const dock = selectActiveUserInput(ids, ctx.state.runsById, snapshots, ctx.state.activeSessionId);
  const pendingRequests = Object.values(ctx.userInputsByRequestId);
  const askOperation = ids.flatMap((runId) => projectRuntimeOperations(ctx.state.eventsByRunId[runId] ?? []))
    .find((operation) => operation.toolName === 'ask_user');
  const askModel = askOperation ? buildToolDetailModel(askOperation) : undefined;
  const askUserStatus = askModel?.askUser
    ? `${askModel.askUser.requestStatus ?? ''}:${askModel.askUser.answers.flatMap((item) => item.optionIds).join('+')}`
    : '';
  return <>
    <output data-testid="runs">{ids.join(',')}</output>
    <output data-testid="superseded">{ids.filter((runId) => ctx.state.runsById[runId]?.isSuperseded).join(',')}</output>
    <output data-testid="events">{`${events.map((event) => event.eventId).join(',')}|${ctx.state.runsById[run.runId]?.status ?? 'MISSING'}`}</output>
    <output data-testid="cancel">{`${String(ctx.cancellingRunIds.has(run.runId))}|${ctx.runsHasMore}`}</output>
    <output data-testid="cancel-errors">{Object.keys(ctx.cancelErrors).join(',')}</output>
    <output data-testid="stream">{ctx.state.streamState}</output>
    <output data-testid="start-result">{startResult}</output>
    <output data-testid="artifacts">{Object.keys(ctx.state.artifactsById).join(',')}</output>
    <output data-testid="draft">{Object.values(ctx.state.llmDraftsByInvocationId)
      .map((draft) => `${draft.llmInvocationId}:${draft.content}`).join(',')}</output>
    <output data-testid="issue">{ctx.state.issues.at(-1)?.message ?? ''}</output>
    <output data-testid="dock">{dock?.requestId ?? ''}</output>
    <output data-testid="pending-states">{pendingRequests.map((request) => `${request.requestId}:${request.status}`).join(',')}</output>
    <output data-testid="pending-ids">{pendingRequests.map((request) => request.requestId).join(',')}</output>
    <output data-testid="ask-user-status">{askUserStatus}</output>
    <button type="button" onClick={() => void ctx.refreshRuns()}>刷新</button>
    <button type="button" onClick={() => void ctx.loadReplay(run.runId)}>回放</button>
    <button type="button" onClick={() => void ctx.cancelRun(run.runId)}>停止</button>
    <button type="button" onClick={() => void ctx.startRun({ agentId: run.agentId, sessionId: run.sessionId, task: run.task })
      .then((result) => setStartResult(JSON.stringify(result)))}>启动</button>
    <button type="button" onClick={() => void ctx.startRun({
      agentId: run.agentId, sessionId: run.sessionId, task: run.task,
      supersedesRunId: 'run-0', supersedeMode: 'EDIT',
    }).then((result) => setStartResult(JSON.stringify(result)))}>编辑启动</button>
    <button type="button" onClick={() => {
      const pending = pendingRequests.find((request) => request.status === 'PENDING');
      if (!pending) return;
      void ctx.answerUserInput({ sessionId: pending.sessionId, runId: pending.runId, requestId: pending.requestId },
        { optionId: 'opt_1' });
    }}>作答</button>
  </>;
}

describe('RunStreamProvider', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('独立挂载后刷新 Run 列表并按 replay 注入事件', async () => {
    render(<QueryProvider><RunStreamProvider dataSource={createDataSource()} sessionId="s-1"><Probe /></RunStreamProvider></QueryProvider>);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '刷新' })); });
    await waitFor(() => expect(screen.getByTestId('runs')).toHaveTextContent('run-1'));

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '回放' })); });
    await waitFor(() => expect(screen.getByTestId('events')).toHaveTextContent('e-1,e-2|COMPLETED'));
  });

  it('停止请求进入正在停止，终态由事件收敛', async () => {
    let emit: ((event: RuntimeEvent) => void) | undefined;
    const source = createDataSource({
      subscribeRunEvents: async (_runId, listener) => { emit = listener; },
    });
    render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1"><Probe /></RunStreamProvider></QueryProvider>);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '启动' })); });
    await waitFor(() => expect(screen.getByTestId('runs')).toHaveTextContent('run-1'));

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '停止' })); });
    await waitFor(() => expect(screen.getByTestId('cancel')).toHaveTextContent('true'));

    act(() => { emit?.({
      schemaVersion: 'v1', eventId: 'e-cancel', sequence: 2, eventType: 'RUN_CANCELLED', occurredAt: '2026-12-02T00:00:02Z',
      sessionId: run.sessionId, runId: run.runId, requestId: run.requestId, agentId: run.agentId,
      payload: { status: 'CANCELLED', message: '用户停止' },
    }); });

    await waitFor(() => expect(screen.getByTestId('events')).toHaveTextContent('|CANCELLED'));
    await waitFor(() => expect(screen.getByTestId('cancel')).toHaveTextContent('false'));
  });

  it('D193：Run 进入终态后清理旧停止错误，不再滞留到后续操作', async () => {
    let emit: ((event: RuntimeEvent) => void) | undefined;
    const source = createDataSource({
      cancelRun: async () => { throw new Error('停止请求失败'); },
      subscribeRunEvents: async (_runId, listener) => { emit = listener; },
    });
    render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1"><Probe /></RunStreamProvider></QueryProvider>);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '启动' })); });
    await waitFor(() => expect(screen.getByTestId('runs')).toHaveTextContent('run-1'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '停止' })); });
    await waitFor(() => expect(screen.getByTestId('cancel-errors')).toHaveTextContent('run-1'));

    act(() => { emit?.({
      schemaVersion: 'v1', eventId: 'e-cancel-after-error', sequence: 2, eventType: 'RUN_CANCELLED',
      occurredAt: '2026-12-02T00:00:02Z', sessionId: run.sessionId, runId: run.runId,
      requestId: run.requestId, agentId: run.agentId, payload: { status: 'CANCELLED', message: '用户停止' },
    }); });

    await waitFor(() => expect(screen.getByTestId('events')).toHaveTextContent('|CANCELLED'));
    await waitFor(() => expect(screen.getByTestId('cancel-errors')).toHaveTextContent(''));
  });

  it('D193：会话切换后不保留旧会话的停止错误', async () => {
    const source = createDataSource({ cancelRun: async () => { throw new Error('停止请求失败'); } });
    const view = render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1"><Probe /></RunStreamProvider></QueryProvider>);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '启动' })); });
    await waitFor(() => expect(screen.getByTestId('runs')).toHaveTextContent('run-1'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '停止' })); });
    await waitFor(() => expect(screen.getByTestId('cancel-errors')).toHaveTextContent('run-1'));

    view.rerender(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-2"><Probe /></RunStreamProvider></QueryProvider>);
    await waitFor(() => expect(screen.getByTestId('cancel-errors')).toHaveTextContent(''));
  });

  it('startRun 遇到 409 RUN_IN_PROGRESS 返回 conflict 与安全文案', async () => {
    const source = createDataSource({
      startRun: async () => {
        throw new AppError({
          status: 409, code: 'CONFLICT', message: '当前会话已有运行中的任务，请等待完成或先停止',
          details: { activeRunId: 'run-active', activeSessionId: 's-1' },
        });
      },
    });
    render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1"><Probe /></RunStreamProvider></QueryProvider>);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '启动' })); });

    await waitFor(() => expect(screen.getByTestId('start-result')).toHaveTextContent('"conflict"'));
    expect(screen.getByTestId('start-result')).toHaveTextContent('"activeRunId":"run-active"');
    expect(screen.getByTestId('start-result')).toHaveTextContent('"activeSessionId":"s-1"');
    expect(screen.getByTestId('issue')).toHaveTextContent('当前会话已有运行中的任务，请等待完成或先停止');
  });

  it('普通 409 或网络错误不返回 conflict', async () => {
    const plainConflict = createDataSource({
      startRun: async () => { throw new AppError({ status: 409, code: 'CONFLICT', message: '状态已变化' }); },
    });
    const view = render(<QueryProvider><RunStreamProvider dataSource={plainConflict} sessionId="s-1"><Probe /></RunStreamProvider></QueryProvider>);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '启动' })); });
    await waitFor(() => expect(screen.getByTestId('start-result')).toHaveTextContent('"ok":false'));
    expect(screen.getByTestId('start-result')).not.toHaveTextContent('"conflict"');
    view.unmount();

    const network = createDataSource({
      startRun: async () => { throw new AppError({ status: 0, code: 'NETWORK_ERROR', message: '网络中断', retryable: true }); },
    });
    render(<QueryProvider><RunStreamProvider dataSource={network} sessionId="s-1"><Probe /></RunStreamProvider></QueryProvider>);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '启动' })); });
    await waitFor(() => expect(screen.getByTestId('start-result')).toHaveTextContent('"ok":false'));
    expect(screen.getByTestId('start-result')).not.toHaveTextContent('"conflict"');
  });

  it('409 RUN_ALREADY_SUPERSEDED 是权威确认：隐藏目标旧轮，不返回 conflict', async () => {
    const oldRun: RunSummary = {
      ...run, runId: 'run-0', requestId: 'req-0', status: 'COMPLETED', task: '旧任务', isHistorical: true,
    };
    const source = createDataSource({
      listRuns: async () => [oldRun, run],
      startRun: async () => {
        throw new AppError({ status: 409, code: 'RUN_ALREADY_SUPERSEDED', message: '该运行已被替代，请刷新后查看' });
      },
    });
    render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1"><Probe /></RunStreamProvider></QueryProvider>);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '刷新' })); });
    await waitFor(() => expect(screen.getByTestId('runs')).toHaveTextContent('run-0,run-1'));
    expect(screen.getByTestId('superseded')).toBeEmptyDOMElement();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '编辑启动' })); });
    await waitFor(() => expect(screen.getByTestId('start-result')).toHaveTextContent('"ok":false'));
    expect(screen.getByTestId('start-result')).not.toHaveTextContent('"conflict"');
    expect(screen.getByTestId('superseded')).toHaveTextContent('run-0');
  });

  afterEach(() => { vi.useRealTimers(); });

  const replayStarted: RuntimeEvent = { ...started, eventId: 'history:run-1:started' };
  const replayCompleted: RuntimeEvent = { ...completed, eventId: 'history:run-1:completed' };
  const waiting: RuntimeEvent = {
    ...started, eventId: 'e-wait', sequence: 2, eventType: 'RUN_WAITING_USER_INPUT',
    payload: { status: 'WAITING_USER_INPUT', message: '等待用户补充信息' },
  };

  it('非终态断线后先 replay 对齐，再带 replay 最后 eventId 重连并去重', async () => {
    vi.useFakeTimers();
    let attachOptions: RunEventAttachOptions | undefined;
    const attachRunEvents = vi.fn(async (_runId: string, listener: (event: RuntimeEvent) => void, options: RunEventAttachOptions) => {
      attachOptions = options;
      listener(replayStarted);
      listener(replayCompleted);
    });
    const getRunReplay = vi.fn(async () => replay([replayStarted]));
    const source = createDataSource({
      getRunReplay,
      attachRunEvents,
      subscribeRunEvents: async (_runId, listener) => {
        listener(started);
        throw new Error('connection closed');
      },
    });
    render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1"><Probe /></RunStreamProvider></QueryProvider>);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '启动' })); });
    expect(screen.getByTestId('stream')).toHaveTextContent('RECONNECTING');

    await act(async () => { await vi.advanceTimersByTimeAsync(500); });

    expect(getRunReplay).toHaveBeenCalledWith(run.runId);
    expect(attachRunEvents).toHaveBeenCalledTimes(1);
    expect(attachOptions?.lastEventId).toBe('history:run-1:started');
    expect(attachOptions?.run?.runId).toBe(run.runId);
    // replay 对齐后，续流补发的同一 eventId 不再产生第二份事件。
    expect(screen.getByTestId('events')).toHaveTextContent('history:run-1:started,history:run-1:completed|COMPLETED');
    expect(screen.getByTestId('runs')).toHaveTextContent('run-1');
  });

  it('连续 5 次重连失败后回退 replay + 轮询，并展示回退文案', async () => {
    vi.useFakeTimers();
    const attachRunEvents = vi.fn(async () => {
      throw new AppError({ status: 0, code: 'NETWORK_ERROR', message: '连接中断', retryable: true, action: 'RETRY' });
    });
    const getRunReplay = vi.fn(async () => replay([replayStarted]));
    const source = createDataSource({
      getRunReplay,
      attachRunEvents,
      subscribeRunEvents: async (_runId, listener) => {
        listener(started);
        throw new Error('connection closed');
      },
    });
    render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1"><Probe /></RunStreamProvider></QueryProvider>);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '启动' })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(7600); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });

    expect(attachRunEvents).toHaveBeenCalledTimes(5);
    expect(screen.getByTestId('stream')).toHaveTextContent('REPLAY_FALLBACK');
    expect(screen.getByTestId('issue')).toHaveTextContent('实时连接不可用，正在通过历史回放跟踪运行。');
    expect(getRunReplay).toHaveBeenCalled();
  });

  it('页面隐藏暂停重连；可见后立即 replay 对齐并重连', async () => {
    vi.useFakeTimers();
    let visibility: DocumentVisibilityState = 'hidden';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    try {
      let attachOptions: RunEventAttachOptions | undefined;
      const attachRunEvents = vi.fn(async (_runId: string, listener: (event: RuntimeEvent) => void, options: RunEventAttachOptions) => {
        attachOptions = options;
        listener(replayCompleted);
      });
      const getRunReplay = vi.fn(async () => replay([replayStarted]));
      const source = createDataSource({
        getRunReplay,
        attachRunEvents,
        subscribeRunEvents: async (_runId, listener) => {
          listener(started);
          throw new Error('connection closed');
        },
      });
      render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1"><Probe /></RunStreamProvider></QueryProvider>);

      await act(async () => { fireEvent.click(screen.getByRole('button', { name: '启动' })); });
      await act(async () => { await vi.advanceTimersByTimeAsync(600); });

      expect(getRunReplay).not.toHaveBeenCalled();
      expect(attachRunEvents).not.toHaveBeenCalled();
      expect(screen.getByTestId('stream')).toHaveTextContent('RECONNECTING');

      visibility = 'visible';
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });

      expect(getRunReplay).toHaveBeenCalledTimes(1);
      expect(attachRunEvents).toHaveBeenCalledTimes(1);
      expect(attachOptions?.lastEventId).toBe('history:run-1:started');
    } finally {
      Reflect.deleteProperty(document, 'visibilityState');
    }
  });

  it('终态事件后连接异常不再重连', async () => {
    const getRunReplay = vi.fn(async () => replay([]));
    const attachRunEvents = vi.fn(async () => undefined);
    const source = createDataSource({
      getRunReplay,
      attachRunEvents,
      subscribeRunEvents: async (_runId, listener) => {
        listener(started);
        listener(completed);
        throw new Error('connection closed');
      },
    });
    render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1"><Probe /></RunStreamProvider></QueryProvider>);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '启动' })); });

    await waitFor(() => expect(screen.getByTestId('events')).toHaveTextContent('e-1,e-2|COMPLETED'));
    expect(screen.getByTestId('stream')).toHaveTextContent('IDLE');
    expect(getRunReplay).not.toHaveBeenCalled();
    expect(attachRunEvents).not.toHaveBeenCalled();
  });

  it('HITL 等待态视为终态停止重连，保留 Dock 所需状态', async () => {
    const getRunReplay = vi.fn(async () => replay([]));
    const attachRunEvents = vi.fn(async () => undefined);
    const source = createDataSource({
      getRunReplay,
      attachRunEvents,
      subscribeRunEvents: async (_runId, listener) => {
        listener(started);
        listener(waiting);
        throw new Error('connection closed');
      },
    });
    render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1"><Probe /></RunStreamProvider></QueryProvider>);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '启动' })); });

    await waitFor(() => expect(screen.getByTestId('events')).toHaveTextContent('e-1,e-wait|WAITING_USER_INPUT'));
    expect(getRunReplay).not.toHaveBeenCalled();
    expect(attachRunEvents).not.toHaveBeenCalled();
  });

  const snapshotOf = (replayData: RunReplay): ConversationSnapshot => ({
    session: { sessionId: 's-1', title: '', updatedAt: '', runCount: 1 },
    replays: [replayData],
    hasMore: false,
  });

  it('新页面 replay 后自动 attach 一次，cursor 用 replay 最后 eventId，首帧 sequence 接上', async () => {
    const historyStarted: RuntimeEvent = { ...started, eventId: 'history:run-1:3', sequence: 3 };
    const historyResponse: RuntimeEvent = {
      ...started, eventId: 'history:run-1:4', sequence: 4, eventType: 'LLM_RESPONSE',
      payload: { llmInvocationId: 'llm-replay', text: '已完成前半段' },
    };
    const replayData: RunReplay = {
      run: { ...run, status: 'RUNNING', isHistorical: true },
      events: [historyStarted, historyResponse],
    };
    let attachOptions: RunEventAttachOptions | undefined;
    let attachListener: ((event: RuntimeEvent) => void) | undefined;
    const receivedSequences: number[] = [];
    const attachRunEvents = vi.fn((_runId: string, listener: (event: RuntimeEvent) => void, options: RunEventAttachOptions) => {
      attachOptions = options;
      attachListener = (event) => { receivedSequences.push(event.sequence); listener(event); };
      return new Promise<void>(() => undefined);
    });
    const getRunReplay = vi.fn(async () => replayData);
    const source = createDataSource({ getRunReplay, attachRunEvents });
    const bridge = { current: {} as SessionBridge };
    render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1" bridge={bridge}><Probe /></RunStreamProvider></QueryProvider>);
    await waitFor(() => expect(bridge.current.onConversationLoaded).toBeTypeOf('function'));

    act(() => bridge.current.onConversationLoaded?.(snapshotOf(replayData)));
    await waitFor(() => expect(attachRunEvents).toHaveBeenCalledTimes(1));

    expect(attachOptions?.lastEventId).toBe('history:run-1:4');
    expect(attachOptions?.run?.runId).toBe(run.runId);
    expect(receivedSequences).toEqual([]);

    const liveDelta: RuntimeEvent = {
      ...started, eventId: 'live:run-1:5', sequence: 5, eventType: 'LLM_STREAM_DELTA',
      payload: {
        schemaVersion: 'llm.stream_delta.v1', llmInvocationId: 'llm-live',
        channel: 'content', chunkIndex: 2, text: '继续增长',
      },
    };
    act(() => attachListener?.(liveDelta));

    // 首帧 sequence = replay 最大 sequence（4）+ 1；chunkIndex=2 作为新基线继续增长。
    expect(receivedSequences[0]).toBe(5);
    await waitFor(() => expect(screen.getByTestId('draft')).toHaveTextContent('llm-live:继续增长'));

    // 同一页面重复 replay 不得重复 attach。
    act(() => bridge.current.onConversationLoaded?.(snapshotOf(replayData)));
    await waitFor(() => expect(attachRunEvents).toHaveBeenCalledTimes(1));
  });

  it('同一 Run 的并发 attach 触发只发一次请求', async () => {
    let visibility: DocumentVisibilityState = 'hidden';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    let resolveReplay: ((value: RunReplay) => void) | undefined;
    const getRunReplay = vi.fn(() => new Promise<RunReplay>((resolve) => { resolveReplay = resolve; }));
    const attachRunEvents = vi.fn(() => new Promise<void>(() => undefined));
    const source = createDataSource({
      getRunReplay,
      attachRunEvents,
      subscribeRunEvents: async (_runId, listener) => {
        listener(started);
        throw new Error('connection closed');
      },
    });
    render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1"><Probe /></RunStreamProvider></QueryProvider>);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '启动' })); });
    await waitFor(() => expect(screen.getByTestId('stream')).toHaveTextContent('RECONNECTING'));

    visibility = 'visible';
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(getRunReplay).toHaveBeenCalledTimes(1));
    await act(async () => { resolveReplay?.(replay([replayStarted])); });
    await waitFor(() => expect(attachRunEvents).toHaveBeenCalledTimes(1));
  });

  it('replay 已终态时不发起 attach', async () => {
    const historyCompleted: RuntimeEvent = { ...completed, eventId: 'history:run-1:completed', sequence: 2 };
    const replayData: RunReplay = {
      run: { ...run, status: 'COMPLETED', isHistorical: true },
      events: [{ ...started, eventId: 'history:run-1:started', sequence: 1 }, historyCompleted],
    };
    const attachRunEvents = vi.fn();
    const source = createDataSource({ getRunReplay: async () => replayData, attachRunEvents });
    const bridge = { current: {} as SessionBridge };
    render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1" bridge={bridge}><Probe /></RunStreamProvider></QueryProvider>);
    await waitFor(() => expect(bridge.current.onConversationLoaded).toBeTypeOf('function'));

    act(() => bridge.current.onConversationLoaded?.(snapshotOf(replayData)));
    await waitFor(() => expect(screen.getByTestId('events')).toHaveTextContent('COMPLETED'));
    expect(attachRunEvents).not.toHaveBeenCalled();
  });

  it('首次 attach 失败直接回退 replay 轮询，不进入无限重连', async () => {
    const replayData: RunReplay = { run: { ...run, status: 'RUNNING' }, events: [{ ...started, eventId: 'history:run-1:started', sequence: 3 }] };
    const attachRunEvents = vi.fn(async () => {
      throw new AppError({ status: 0, code: 'NETWORK_ERROR', message: '连接中断', retryable: true, action: 'RETRY' });
    });
    const getRunReplay = vi.fn(async () => replayData);
    const source = createDataSource({ getRunReplay, attachRunEvents });
    const bridge = { current: {} as SessionBridge };
    render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1" bridge={bridge}><Probe /></RunStreamProvider></QueryProvider>);
    await waitFor(() => expect(bridge.current.onConversationLoaded).toBeTypeOf('function'));

    act(() => bridge.current.onConversationLoaded?.(snapshotOf(replayData)));
    await waitFor(() => expect(screen.getByTestId('stream')).toHaveTextContent('REPLAY_FALLBACK'));

    expect(attachRunEvents).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('issue')).toHaveTextContent('实时连接不可用，正在通过历史回放跟踪运行。');
  });

  it('cursor 忽略 replay 中的 live-only delta', async () => {
    const persisted: RuntimeEvent = {
      ...started, eventId: 'history:run-1:5', sequence: 5, eventType: 'LLM_RESPONSE',
      payload: { llmInvocationId: 'llm-1', text: '正文' },
    };
    const liveOnlyDelta: RuntimeEvent = {
      ...started, eventId: 'live:run-1:6', sequence: 6, eventType: 'LLM_STREAM_DELTA',
      payload: { schemaVersion: 'llm.stream_delta.v1', llmInvocationId: 'llm-2', channel: 'content', chunkIndex: 1, text: 'x' },
    };
    const replayData: RunReplay = {
      run: { ...run, status: 'RUNNING' },
      events: [{ ...started, eventId: 'history:run-1:4', sequence: 4 }, persisted, liveOnlyDelta],
    };
    let attachOptions: RunEventAttachOptions | undefined;
    const attachRunEvents = vi.fn((_runId: string, _listener: (event: RuntimeEvent) => void, options: RunEventAttachOptions) => {
      attachOptions = options;
      return new Promise<void>(() => undefined);
    });
    const source = createDataSource({ getRunReplay: async () => replayData, attachRunEvents });
    const bridge = { current: {} as SessionBridge };
    render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1" bridge={bridge}><Probe /></RunStreamProvider></QueryProvider>);
    await waitFor(() => expect(bridge.current.onConversationLoaded).toBeTypeOf('function'));

    act(() => bridge.current.onConversationLoaded?.(snapshotOf(replayData)));
    await waitFor(() => expect(attachRunEvents).toHaveBeenCalledTimes(1));
    expect(attachOptions?.lastEventId).toBe('history:run-1:5');
  });

  it('切会话 abort 旧会话的 live 连接', async () => {
    const replayData: RunReplay = { run: { ...run, status: 'RUNNING' }, events: [{ ...started, eventId: 'history:run-1:started', sequence: 3 }] };
    let attachOptions: RunEventAttachOptions | undefined;
    const attachRunEvents = vi.fn((_runId: string, _listener: (event: RuntimeEvent) => void, options: RunEventAttachOptions) => {
      attachOptions = options;
      return new Promise<void>(() => undefined);
    });
    const source = createDataSource({ getRunReplay: async () => replayData, attachRunEvents });
    const bridge = { current: {} as SessionBridge };
    const view = render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1" bridge={bridge}><Probe /></RunStreamProvider></QueryProvider>);
    await waitFor(() => expect(bridge.current.onConversationLoaded).toBeTypeOf('function'));
    act(() => bridge.current.onConversationLoaded?.(snapshotOf(replayData)));
    await waitFor(() => expect(attachRunEvents).toHaveBeenCalledTimes(1));
    expect(attachOptions?.signal.aborted).toBe(false);

    view.rerender(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-2" bridge={bridge}><Probe /></RunStreamProvider></QueryProvider>);
    await waitFor(() => expect(attachOptions?.signal.aborted).toBe(true));
  });

  it('续流补发不重复工具卡与产物卡', async () => {
    vi.useFakeTimers();
    const tool: RuntimeEvent = {
      ...started, eventId: 'history:run-1:tool', sequence: 2, eventType: 'TOOL_STARTED',
      payload: { toolInvocationId: 'tool-1', toolName: 'deep_search_tool', status: 'RUNNING' },
    };
    const artifact: RuntimeEvent = {
      ...started, eventId: 'history:run-1:artifact', sequence: 3, eventType: 'ARTIFACT_CREATED',
      payload: { artifactId: 'artifact-1', reference: 'artifact:1', name: '报告.md', artifactType: 'report', visibility: 'VISIBLE' },
    };
    const done: RuntimeEvent = { ...replayCompleted, sequence: 4 };
    const attachRunEvents = vi.fn(async (_runId: string, listener: (event: RuntimeEvent) => void) => {
      // 模拟服务端补发已在 replay 中出现的事实。
      listener(tool);
      listener(artifact);
      listener(done);
    });
    const source = createDataSource({
      getRunReplay: async () => replay([replayStarted, tool, artifact]),
      attachRunEvents,
      subscribeRunEvents: async (_runId, listener) => {
        listener(started);
        throw new Error('connection closed');
      },
    });
    render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1"><Probe /></RunStreamProvider></QueryProvider>);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '启动' })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });

    expect(screen.getByTestId('events')).toHaveTextContent('history:run-1:started,history:run-1:tool,history:run-1:artifact,history:run-1:completed|COMPLETED');
    expect(screen.getByTestId('artifacts')).toHaveTextContent('artifact-1');
  });

  describe('T-116 会话级待答问题', () => {
    const emptySnapshot: ConversationSnapshot = {
      session: { sessionId: 's-1', title: '', updatedAt: '', runCount: 0 },
      replays: [],
      hasMore: false,
    };
    const orphanRequest: UserInputRequest = {
      requestId: 'ui_orphan', runId: 'run-orphan', sessionId: 's-1', kind: 'QUESTION',
      question: '继续分析这个会话吗？', options: [{ id: 'opt_1', label: '继续' }],
      allowFreeText: true, status: 'PENDING',
    };

    it('会话加载后查询一次；Run 不在快照时仍生成 Dock 投影', async () => {
      const listPendingUserInputs = vi.fn(async () => [orphanRequest]);
      const source = createDataSource({ listPendingUserInputs });
      const bridge = { current: {} as SessionBridge };
      render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1" bridge={bridge}><Probe /></RunStreamProvider></QueryProvider>);
      await waitFor(() => expect(bridge.current.onConversationLoaded).toBeTypeOf('function'));

      act(() => bridge.current.onConversationLoaded?.(emptySnapshot));

      await waitFor(() => expect(listPendingUserInputs).toHaveBeenCalledWith('s-1'));
      expect(listPendingUserInputs).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(screen.getByTestId('dock')).toHaveTextContent('ui_orphan'));
      // 不用会话级请求伪造 Run：当前 Run 列表仍为空。
      expect(screen.getByTestId('runs').textContent).toBe('');
      expect(screen.getByTestId('pending-states')).toHaveTextContent('ui_orphan:PENDING');
    });

    it('Run 不在快照时回答→resume→新 Run；后续查询不覆盖已回答记录', async () => {
      const listPendingUserInputs = vi.fn(async () => [orphanRequest]);
      const resumed: RunSummary = {
        runId: 'run-resumed', sessionId: 's-1', requestId: 'resume_1', agentId: 'agent-1', task: '', status: 'CONNECTING',
      };
      const source = createDataSource({
        listPendingUserInputs,
        answerUserInput: async (_sessionId, requestId) => ({ requestId, status: 'ANSWERED', resumeRequestId: 'resume_1' }),
        resumeUserInput: async () => resumed,
      });
      const bridge = { current: {} as SessionBridge };
      render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1" bridge={bridge}><Probe /></RunStreamProvider></QueryProvider>);
      await waitFor(() => expect(bridge.current.onConversationLoaded).toBeTypeOf('function'));
      act(() => bridge.current.onConversationLoaded?.(emptySnapshot));
      await waitFor(() => expect(screen.getByTestId('dock')).toHaveTextContent('ui_orphan'));

      await act(async () => { fireEvent.click(screen.getByRole('button', { name: '作答' })); });

      await waitFor(() => expect(screen.getByTestId('runs')).toHaveTextContent('run-resumed'));
      await waitFor(() => expect(screen.getByTestId('pending-states')).toHaveTextContent('ui_orphan:ANSWERED'));

      // 再次加载同会话：旧的 PENDING 结果不得把已回答记录覆盖回去。
      act(() => bridge.current.onConversationLoaded?.(emptySnapshot));
      await waitFor(() => expect(listPendingUserInputs).toHaveBeenCalledTimes(2));
      expect(screen.getByTestId('pending-states')).toHaveTextContent('ui_orphan:ANSWERED');
      expect(screen.getByTestId('pending-states')).not.toHaveTextContent('ui_orphan:PENDING');
    });

    it('T-179 回答成功后重新水合源 Run，检查器读到 ANSWERED 与实际答案', async () => {
      const askRun: RunSummary = { ...run, runId: 'run-ask', status: 'WAITING_USER_INPUT', isHistorical: true };
      const pendingRequest: UserInputRequest = {
        requestId: 'ui_ask', runId: askRun.runId, sessionId: 's-1', kind: 'QUESTION',
        question: '继续吗？', options: [{ id: 'opt_1', label: '继续' }],
        allowFreeText: true, status: 'PENDING',
      };
      const askResult = (requestStatus: 'PENDING' | 'ANSWERED') => JSON.stringify({
        kind: 'QUESTION',
        questions: [{ id: 'q1', question: '继续吗？', options: [{ id: 'opt_1', label: '继续' }], multiSelect: false, allowOther: true }],
        answers: requestStatus === 'ANSWERED' ? [{ questionId: 'q1', optionIds: ['opt_1'] }] : [],
        requestStatus,
      });
      const replayFor = (requestStatus: 'PENDING' | 'ANSWERED'): RunReplay => ({
        run: askRun,
        events: [
          { ...started, runId: askRun.runId, eventId: `ask-${requestStatus}`, sequence: 2, eventType: 'TOOL_RESULT',
            payload: { toolInvocationId: 'tool-ask', toolName: 'ask_user', status: 'SUCCEEDED', stepNo: 1,
              argumentsSummary: 'questions=[{"question":"继续吗？"}]', resultSummary: '提问：继续 · 等待回答',
              observation: '', toolResult: askResult(requestStatus) } },
          { ...started, runId: askRun.runId, eventId: `waiting-${requestStatus}`, sequence: 3,
            eventType: 'RUN_WAITING_USER_INPUT', payload: { status: 'WAITING_USER_INPUT', message: '等待用户回答',
              requestId: 'ui_ask', kind: 'QUESTION', question: '继续吗？', options: [{ id: 'opt_1', label: '继续' }],
              allowFreeText: true } },
        ],
      });
      let answered = false;
      const getRunReplay = vi.fn(async (runId: string) => {
        if (runId !== askRun.runId) return replay([started, completed]);
        return replayFor(answered ? 'ANSWERED' : 'PENDING');
      });
      const resumed: RunSummary = {
        runId: 'run-resumed', sessionId: 's-1', requestId: 'resume_1', agentId: 'agent-1', task: '', status: 'CONNECTING',
      };
      const source = createDataSource({
        getRunReplay,
        listPendingUserInputs: async () => [pendingRequest],
        answerUserInput: async (_sessionId, requestId) => {
          answered = true;
          return { requestId, status: 'ANSWERED', resumeRequestId: 'resume_1' };
        },
        resumeUserInput: async () => resumed,
      });
      const bridge = { current: {} as SessionBridge };
      render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1" bridge={bridge}><Probe /></RunStreamProvider></QueryProvider>);
      await waitFor(() => expect(bridge.current.onConversationLoaded).toBeTypeOf('function'));
      act(() => bridge.current.onConversationLoaded?.(snapshotOf(replayFor('PENDING'))));
      await waitFor(() => expect(screen.getByTestId('ask-user-status')).toHaveTextContent('PENDING:'));

      await act(async () => { fireEvent.click(screen.getByRole('button', { name: '作答' })); });

      await waitFor(() => expect(screen.getByTestId('ask-user-status')).toHaveTextContent('ANSWERED:opt_1'));
      expect(getRunReplay).toHaveBeenCalledWith(askRun.runId);
    });

    it('T-179 回答失败时不伪造已回答，检查器保持真实 PENDING', async () => {
      const askRun: RunSummary = { ...run, runId: 'run-ask', status: 'WAITING_USER_INPUT', isHistorical: true };
      const pendingRequest: UserInputRequest = {
        requestId: 'ui_ask', runId: askRun.runId, sessionId: 's-1', kind: 'QUESTION',
        question: '继续吗？', options: [{ id: 'opt_1', label: '继续' }],
        allowFreeText: true, status: 'PENDING',
      };
      const pendingReplay: RunReplay = {
        run: askRun,
        events: [{ ...started, runId: askRun.runId, eventId: 'ask-pending', sequence: 2, eventType: 'TOOL_RESULT',
          payload: { toolInvocationId: 'tool-ask', toolName: 'ask_user', status: 'SUCCEEDED', stepNo: 1,
            argumentsSummary: 'questions=[{"question":"继续吗？"}]', resultSummary: '提问：继续 · 等待回答',
            observation: '', toolResult: JSON.stringify({ questions: [{ id: 'q1', question: '继续吗？',
              options: [{ id: 'opt_1', label: '继续' }], multiSelect: false, allowOther: true }], answers: [], requestStatus: 'PENDING' }) } }],
      };
      const getRunReplay = vi.fn(async (runId: string) => (runId === askRun.runId ? pendingReplay : replay([started, completed])));
      const source = createDataSource({
        getRunReplay,
        listPendingUserInputs: async () => [pendingRequest],
        answerUserInput: async () => { throw new AppError({ status: 0, code: 'NETWORK_ERROR', message: '网络连接中断', retryable: true }); },
      });
      const bridge = { current: {} as SessionBridge };
      render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1" bridge={bridge}><Probe /></RunStreamProvider></QueryProvider>);
      await waitFor(() => expect(bridge.current.onConversationLoaded).toBeTypeOf('function'));
      act(() => bridge.current.onConversationLoaded?.(snapshotOf(pendingReplay)));
      await waitFor(() => expect(screen.getByTestId('ask-user-status')).toHaveTextContent('PENDING:'));

      await act(async () => { fireEvent.click(screen.getByRole('button', { name: '作答' })); });

      await waitFor(() => expect(screen.getByTestId('pending-states')).toHaveTextContent('ui_ask:PENDING'));
      expect(screen.getByTestId('ask-user-status')).toHaveTextContent('PENDING:');
      expect(getRunReplay).not.toHaveBeenCalledWith(askRun.runId);
    });

    it('切换会话后丢弃旧会话的待答响应', async () => {
      let resolvePending: ((requests: UserInputRequest[]) => void) | undefined;
      const listPendingUserInputs = vi.fn(() => new Promise<UserInputRequest[]>((resolve) => { resolvePending = resolve; }));
      const source = createDataSource({ listPendingUserInputs });
      const bridge = { current: {} as SessionBridge };
      const view = render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1" bridge={bridge}><Probe /></RunStreamProvider></QueryProvider>);
      await waitFor(() => expect(bridge.current.onConversationLoaded).toBeTypeOf('function'));
      act(() => bridge.current.onConversationLoaded?.(emptySnapshot));
      await waitFor(() => expect(listPendingUserInputs).toHaveBeenCalledTimes(1));

      view.rerender(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-2" bridge={bridge}><Probe /></RunStreamProvider></QueryProvider>);
      act(() => bridge.current.onSessionSelected?.('s-2'));
      await act(async () => { resolvePending?.([orphanRequest]); });

      await waitFor(() => expect(screen.getByTestId('pending-ids').textContent).toBe(''));
      expect(screen.getByTestId('dock').textContent).toBe('');
    });

    it('待答查询失败只记录 issue，不阻塞会话正文', async () => {
      const listPendingUserInputs = vi.fn(async () => {
        throw new AppError({ status: 502, code: 'UPSTREAM_UNAVAILABLE', message: '待答服务不可用', retryable: true });
      });
      const source = createDataSource({ listPendingUserInputs });
      const bridge = { current: {} as SessionBridge };
      const replayData: RunReplay = {
        run: { ...run, status: 'COMPLETED', isHistorical: true },
        events: [{ ...started, eventId: 'history:run-1:started', sequence: 1 }, { ...completed, eventId: 'history:run-1:completed', sequence: 2 }],
      };
      render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1" bridge={bridge}><Probe /></RunStreamProvider></QueryProvider>);
      await waitFor(() => expect(bridge.current.onConversationLoaded).toBeTypeOf('function'));

      act(() => bridge.current.onConversationLoaded?.(snapshotOf(replayData)));

      await waitFor(() => expect(screen.getByTestId('issue')).toHaveTextContent('无法读取会话的待回答问题'));
      // 正文仍由会话快照正常渲染，失败没有把页面打成错误态。
      expect(screen.getByTestId('events')).toHaveTextContent('history:run-1:started,history:run-1:completed|COMPLETED');
      expect(screen.getByTestId('dock').textContent).toBe('');
    });
  });

  describe('会话级跟随流', () => {
    const setVisible = () => {
      const descriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState');
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      return () => {
        if (descriptor) Object.defineProperty(document, 'visibilityState', descriptor);
        else Reflect.deleteProperty(document, 'visibilityState');
      };
    };

    it('回到前台时接入会话跟随，发现其它标签的活跃 Run 并合并/去重事件，切会话 abort', async () => {
      vi.useFakeTimers();
      const restoreVisibility = setVisible();
      try {
        let captured: { listener: (event: RuntimeEvent) => void; options: SessionFollowOptions; onCursor?: (id: string) => void } | undefined;
        const getRunReplay = vi.fn(async () => replay([started, completed]));
        const followSessionEvents = vi.fn((_sessionId: string, listener: (event: RuntimeEvent) => void, options: SessionFollowOptions, onCursor?: (id: string) => void) => {
          captured = { listener, options, onCursor };
          return new Promise<void>((resolve) => {
            options.signal.addEventListener('abort', () => resolve(), { once: true });
          });
        });
        const source = createDataSource({ followSessionEvents, getRunReplay });
        const view = render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1"><Probe /></RunStreamProvider></QueryProvider>);
        expect(followSessionEvents).not.toHaveBeenCalled();

        await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
        expect(followSessionEvents).toHaveBeenCalledTimes(1);
        expect(followSessionEvents.mock.calls[0][0]).toBe('s-1');

        const remoteStarted: RuntimeEvent = {
          ...started, runId: 'run-remote', requestId: 'req-remote', eventId: 'live-start', sequence: 1,
          occurredAt: '2026-12-18T00:00:00Z',
        };
        const remoteDone: RuntimeEvent = {
          ...completed, runId: 'run-remote', requestId: 'req-remote', eventId: 'live-done', sequence: 2,
          occurredAt: '2026-12-18T00:00:01Z',
        };
        await act(async () => {
          captured?.options.onTarget?.('run-remote');
          captured?.onCursor?.('9');
          captured?.listener(remoteStarted);
          captured?.listener(remoteStarted);
        });
        expect(screen.getByTestId('runs')).toHaveTextContent('run-remote');
        expect(screen.getByTestId('events')).toHaveTextContent('live-start|');
        // follow 接管期间不做 replay 轮询。
        await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
        expect(getRunReplay).not.toHaveBeenCalled();

        await act(async () => { captured?.listener(remoteDone); });
        expect(screen.getByTestId('events')).toHaveTextContent('live-start,live-done|');
        expect(screen.getByTestId('stream')).toHaveTextContent('IDLE');

        await act(async () => {
          view.rerender(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-2"><Probe /></RunStreamProvider></QueryProvider>);
        });
        expect(captured?.options.signal.aborted).toBe(true);
      } finally {
        restoreVisibility();
        vi.useRealTimers();
      }
    });

    it('同 Run 已由 per-run 流接管时，follow 目标到达立即中止且忽略其事件', async () => {
      const restoreVisibility = setVisible();
      try {
        let followOptions: SessionFollowOptions | undefined;
        let followListener: ((event: RuntimeEvent) => void) | undefined;
        const followSessionEvents = vi.fn((_sessionId: string, listener: (event: RuntimeEvent) => void, options: SessionFollowOptions) => {
          followListener = listener;
          followOptions = options;
          return new Promise<void>((resolve) => {
            options.signal.addEventListener('abort', () => resolve(), { once: true });
          });
        });
        const subscribeRunEvents = vi.fn(async () => new Promise<void>(() => undefined));
        const source = createDataSource({ followSessionEvents, subscribeRunEvents });
        render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1"><Probe /></RunStreamProvider></QueryProvider>);

        await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
        expect(followSessionEvents).toHaveBeenCalledTimes(1);

        await act(async () => { fireEvent.click(screen.getByRole('button', { name: '启动' })); });
        await waitFor(() => expect(subscribeRunEvents).toHaveBeenCalledTimes(1));

        await act(async () => { followOptions?.onTarget?.(run.runId); });
        expect(followOptions?.signal.aborted).toBe(true);

        await act(async () => { followListener?.({ ...started, eventId: 'follow-copy', sequence: 1 }); });
        expect(screen.getByTestId('events')).not.toHaveTextContent('follow-copy');
      } finally {
        restoreVisibility();
      }
    });

    it('会话打开加载到活跃 Run 时接入 follow；断线先 replay 对齐再带游标重连并去重', async () => {
      vi.useFakeTimers();
      try {
        const historyStarted: RuntimeEvent = { ...started, eventId: 'history:run-1:started', sequence: 1 };
        const liveStarted: RuntimeEvent = {
          ...started, eventId: 'live-start', sequence: 2, occurredAt: '2026-12-18T00:00:02Z',
        };
        const liveDone: RuntimeEvent = {
          ...completed, eventId: 'live-done', sequence: 2, occurredAt: '2026-12-18T00:00:03Z',
        };
        const replayData: RunReplay = { run: { ...run, status: 'RUNNING', isHistorical: true }, events: [historyStarted] };
        const getRunReplay = vi.fn(async () => replayData);
        const calls: Array<{ options: SessionFollowOptions; listener: (event: RuntimeEvent) => void }> = [];
        const followSessionEvents = vi.fn(async (_sessionId: string, listener: (event: RuntimeEvent) => void, options: SessionFollowOptions) => {
          calls.push({ options, listener });
          if (calls.length === 1) {
            options.onTarget?.(run.runId);
            listener(liveStarted);
            throw new AppError({ status: 0, code: 'NETWORK_ERROR', message: '连接中断', retryable: true });
          }
          options.onTarget?.(run.runId);
          listener(liveDone);
        });
        const source = createDataSource({ followSessionEvents, getRunReplay });
        const bridge = { current: {} as SessionBridge };
        render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1" bridge={bridge}><Probe /></RunStreamProvider></QueryProvider>);
        expect(bridge.current.onConversationLoaded).toBeTypeOf('function');

        await act(async () => {
          bridge.current.onConversationLoaded?.(snapshotOf(replayData));
          await vi.advanceTimersByTimeAsync(0);
        });
        expect(followSessionEvents).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('stream')).toHaveTextContent('RECONNECTING');
        expect(screen.getByTestId('issue')).toHaveTextContent('连接中断，正在重新连接…');

        await act(async () => { await vi.advanceTimersByTimeAsync(500); });
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });

        expect(getRunReplay).toHaveBeenCalledWith(run.runId);
        expect(followSessionEvents).toHaveBeenCalledTimes(2);
        expect(calls[1]?.options.lastEventId).toBe('history:run-1:started');
        expect(screen.getByTestId('events')).toHaveTextContent('history:run-1:started,live-done|COMPLETED');
        expect(screen.getByTestId('stream')).toHaveTextContent('IDLE');
      } finally {
        vi.useRealTimers();
      }
    });

    it('会话跟随 404（无可跟随 Run）静默结束，不重试也不报错', async () => {
      const restoreVisibility = setVisible();
      try {
        const followSessionEvents = vi.fn(async () => {
          throw new AppError({ status: 404, code: 'NOT_FOUND', message: '会话不存在或已被删除', retryable: false });
        });
        const source = createDataSource({ followSessionEvents });
        render(<QueryProvider><RunStreamProvider dataSource={source} sessionId="s-1"><Probe /></RunStreamProvider></QueryProvider>);

        await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
        await waitFor(() => expect(followSessionEvents).toHaveBeenCalledTimes(1));
        expect(screen.getByTestId('issue').textContent).toBe('');
        expect(screen.getByTestId('stream')).toHaveTextContent('IDLE');
      } finally {
        restoreVisibility();
      }
    });
  });
});
