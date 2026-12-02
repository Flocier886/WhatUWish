import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RunReplay, RunSummary, RuntimeEvent } from '@/domain/runtime/types';
import { AppError } from '@/gateways/app-error';
import type { RunEventAttachOptions, RuntimeDataSource } from '@/gateways/RuntimeDataSource';
import { QueryProvider } from '@/app/query/QueryProvider';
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
  return <>
    <output data-testid="runs">{ids.join(',')}</output>
    <output data-testid="events">{`${events.map((event) => event.eventId).join(',')}|${ctx.state.runsById[run.runId]?.status ?? 'MISSING'}`}</output>
    <output data-testid="cancel">{`${String(ctx.cancellingRunIds.has(run.runId))}|${ctx.runsHasMore}`}</output>
    <output data-testid="stream">{ctx.state.streamState}</output>
    <output data-testid="artifacts">{Object.keys(ctx.state.artifactsById).join(',')}</output>
    <output data-testid="issue">{ctx.state.issues.at(-1)?.message ?? ''}</output>
    <button type="button" onClick={() => void ctx.refreshRuns()}>刷新</button>
    <button type="button" onClick={() => void ctx.loadReplay(run.runId)}>回放</button>
    <button type="button" onClick={() => void ctx.cancelRun(run.runId)}>停止</button>
    <button type="button" onClick={() => void ctx.startRun({ agentId: run.agentId, sessionId: run.sessionId, task: run.task })}>启动</button>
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
});
