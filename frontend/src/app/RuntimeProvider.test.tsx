import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RuntimeProvider, useRuntimeContext } from './RuntimeProvider';
import { AppError } from '@/gateways/app-error';
import type { RuntimeDataSource } from '@/gateways/RuntimeDataSource';
import type { RunReplay, RunSummary, RuntimeEvent, ToolProgressPayload } from '@/domain/runtime/types';

const run: RunSummary = {
  runId: 'run-disconnected',
  sessionId: 'session-demo-001',
  requestId: 'request-disconnected',
  agentId: 'react-runtime',
  task: '调研运行时回补',
  status: 'CONNECTING',
};

const progressPayload: ToolProgressPayload = {
  runtimeEventId: 'runtime-fact-1',
  toolInvocationId: 'tool-deep-search-1',
  toolName: 'deep_search_tool',
  toolSequence: 1,
  stage: 'search_completed',
  status: 'completed',
  message: '已获得候选来源',
  presentationKind: 'deep_search.search_results.v1',
  presentationSchemaVersion: '1',
  presentationData: { sources: [] },
};

const progressEvent: RuntimeEvent<ToolProgressPayload> = {
  schemaVersion: 'v1',
  eventId: progressPayload.runtimeEventId,
  sequence: 2,
  eventType: 'TOOL_PROGRESS',
  occurredAt: '2026-08-05T08:00:00Z',
  sessionId: run.sessionId,
  runId: run.runId,
  requestId: run.requestId,
  agentId: run.agentId,
  payload: progressPayload,
};

const startedEvent: RuntimeEvent = {
  schemaVersion: 'v1',
  eventId: 'run-started-1',
  sequence: 1,
  eventType: 'RUN_STARTED',
  occurredAt: '2026-08-05T07:59:59Z',
  sessionId: run.sessionId,
  runId: run.runId,
  requestId: run.requestId,
  agentId: run.agentId,
  payload: { status: 'RUNNING', task: run.task },
};

const completedEvent: RuntimeEvent = {
  schemaVersion: 'v1',
  eventId: 'run-completed-1',
  sequence: 3,
  eventType: 'RUN_COMPLETED',
  occurredAt: '2026-08-05T08:00:02Z',
  sessionId: run.sessionId,
  runId: run.runId,
  requestId: run.requestId,
  agentId: run.agentId,
  payload: { status: 'COMPLETED', summary: '研究已完成' },
};

function replay(events: RuntimeEvent[]): RunReplay {
  return { run: { ...run, status: 'RUNNING', isHistorical: true }, events };
}

function createDataSource(overrides: Partial<RuntimeDataSource> = {}): RuntimeDataSource {
  return {
    listSessions: async () => ({ sessions: [], hasMore: false }),
    createSession: async () => ({ sessionId: 'session-created', title: '新建对话', updatedAt: '', runCount: 0 }),
    updateSession: async (sessionId, patch) => ({ sessionId, title: patch.title ?? '测试会话', updatedAt: '', runCount: 0 }),
    deleteSession: async (sessionId) => ({ sessionId, deleted: true, runCount: 0, fileCount: 0, artifactCount: 0 }),
    getConversation: async (sessionId) => ({
      session: { sessionId, title: '测试会话', updatedAt: '', runCount: 0 },
      replays: [],
      hasMore: false,
    }),
    listAgents: async () => [],
    startRun: async () => run,
    cancelRun: async (runId) => ({ runId, status: 'CANCELLING', accepted: true }),
    revertRun: async (runId) => ({ revertedRunIds: [runId], count: 1 }),
    subscribeRunEvents: async () => undefined,
    listRuns: async () => [],
    getRunReplay: async () => replay([]),
    ...overrides,
  };
}

function Probe() {
  const { state, startRun } = useRuntimeContext();
  const runState = state.runsById[run.runId];
  const events = state.eventsByRunId[run.runId] ?? [];
  const latestIssue = state.issues.at(-1)?.message ?? '';

  return (
    <>
      <button type="button" onClick={() => void startRun({ agentId: run.agentId, sessionId: run.sessionId, task: run.task })}>
        启动
      </button>
      <output data-testid="runtime-state">
        {`${runState?.status ?? 'MISSING'}|${state.streamState}|${events.length}|${events.map((event) => event.eventId).join(',')}|${latestIssue}`}
      </output>
    </>
  );
}

function SessionProbe() {
  const { state, sessionViewState, createSession } = useRuntimeContext();
  return <><button type="button" onClick={() => void createSession()}>创建文件会话</button>
    <output data-testid="active-session">{`${state.activeSessionId}|${sessionViewState}`}</output></>;
}

function CreateSessionProbe() {
  const { state, sessionViewState, createSession } = useRuntimeContext();
  const [created, setCreated] = useState('NONE');
  return <>
    <button type="button" onClick={() => { void createSession().then((sessionId) => setCreated(sessionId ?? 'NONE')); }}>创建并返回</button>
    <output data-testid="created-session">{created}</output>
    <output data-testid="create-active">{`${state.activeSessionId}|${sessionViewState}`}</output>
  </>;
}

function StartRunProbe() {
  const { startRun } = useRuntimeContext();
  const [result, setResult] = useState('IDLE');
  return <>
    <button type="button" onClick={() => {
      void startRun({ agentId: 'agent-1', sessionId: '', task: '新任务' }).then((value) =>
        setResult(`${value.ok}|${value.sessionId ?? ''}|${value.runId ?? ''}`));
    }}>新建运行</button>
    <output data-testid="start-result">{result}</output>
  </>;
}

function SelectSessionProbe({ sessionId }: { sessionId: string }) {
  const { state, sessionViewState, selectSession } = useRuntimeContext();
  return <>
    <button type="button" onClick={() => void selectSession(sessionId)}>选择会话</button>
    <output data-testid="session-view">{`${state.activeSessionId}|${sessionViewState}`}</output>
  </>;
}

function SessionOrderProbe() {
  const { sessions } = useRuntimeContext();
  return <output data-testid="session-order">{sessions.map((session) => session.sessionId).join(',')}</output>;
}

function SessionPagingProbe() {
  const { sessions, sessionsHasMore, loadMoreSessions } = useRuntimeContext();
  return <><button type="button" onClick={() => void loadMoreSessions()}>更多会话</button>
    <output data-testid="session-page">{sessions.map((session) => session.sessionId).join(',')}|{String(sessionsHasMore)}</output></>;
}

function CancelProbe({ runId }: { runId: string }) {
  const { state, startRun, cancelRun, cancellingRunIds, cancelErrors } = useRuntimeContext();
  const [result, setResult] = useState('IDLE');
  return <>
    <button type="button" onClick={() => { void startRun({ agentId: run.agentId, sessionId: run.sessionId, task: run.task }); }}>启动</button>
    <button type="button" onClick={() => {
      void cancelRun(runId).then((value) => setResult(`${value.ok}|${value.accepted}|${value.status ?? ''}`));
    }}>停止</button>
    <output data-testid="cancel-state">
      {`${state.runsById[runId]?.status ?? 'MISSING'}|${String(cancellingRunIds.has(runId))}|${String(Boolean(cancelErrors[runId]))}|${result}`}
    </output>
  </>;
}

function UnstoppableProbe({ runId }: { runId: string }) {
  const { state, startRun, cancelRun, cancellingRunIds, unstoppableRunIds, cancelErrors } = useRuntimeContext();
  return <>
    <button type="button" onClick={() => { void startRun({ agentId: run.agentId, sessionId: run.sessionId, task: run.task }); }}>启动孤儿</button>
    <button type="button" onClick={() => { void cancelRun(runId); }}>再次停止</button>
    <output data-testid="unstoppable-state">
      {`${state.runsById[runId]?.status ?? 'MISSING'}|${String(cancellingRunIds.has(runId))}|${String(unstoppableRunIds.has(runId))}|${String(Boolean(cancelErrors[runId]))}`}
    </output>
  </>;
}

let stableTreeMounts = 0;

function StableTreeProbe() {
  // 实例编号：Provider 树重建会得到新的编号，用于证明切会话没有整体卸载。
  const instance = useRef(0);
  if (instance.current === 0) instance.current = ++stableTreeMounts;
  const { state, sessionViewState, selectSession } = useRuntimeContext();
  return <>
    <button type="button" onClick={() => void selectSession('session-demo-001')}>切换会话</button>
    <output data-testid="stable-tree">{`${instance.current}|${state.activeSessionId}|${sessionViewState}`}</output>
  </>;
}

function RunPagingProbe() {
  const { state, runsHasMore, loadEarlierRuns } = useRuntimeContext();
  const ids = state.runIdsBySession[state.activeSessionId] ?? [];
  return <><button type="button" onClick={() => void loadEarlierRuns()}>更早记录</button>
    <output data-testid="run-page">{ids.join(',')}|{String(runsHasMore)}</output></>;
}

describe('RuntimeProvider', () => {
  beforeEach(() => {
    window.localStorage.removeItem('runtime-active-session-id');
    window.sessionStorage.removeItem('runtime-active-session-id');
  });

  it('没有 URL 指定会话时不会自动打开最近会话', async () => {
    window.localStorage.removeItem('runtime-active-session-id');
    window.sessionStorage.removeItem('runtime-active-session-id');
    const getConversation = vi.fn(async (sessionId: string) => ({ session: {
      sessionId, title: '最近会话', updatedAt: '2026-07-25T12:00:00Z', runCount: 0,
    }, replays: [], hasMore: false }));
    const source = createDataSource({
      listSessions: async () => ({ sessions: [
        { sessionId: 'recent', title: '最近会话', updatedAt: '2026-11-14T12:00:00Z', runCount: 1 },
      ], hasMore: false }),
      getConversation,
    });
    render(<RuntimeProvider dataSource={source}><SessionOrderProbe /></RuntimeProvider>);
    await waitFor(() => expect(screen.getByTestId('session-order')).toHaveTextContent('recent'));
    expect(getConversation).not.toHaveBeenCalled();
  });

  it('刷新恢复上次会话时不会把侧栏列表覆盖成单条', async () => {
    window.localStorage.setItem('runtime-active-session-id', 'active-session');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const source = createDataSource({
      listSessions: async () => ({ sessions: [
        { sessionId: 'recent-a', title: 'A', updatedAt: '2026-11-20T00:00:00Z', runCount: 1 },
        { sessionId: 'recent-b', title: 'B', updatedAt: '2026-11-19T00:00:00Z', runCount: 1 },
      ], hasMore: false }),
      getConversation: async (sessionId) => {
        await gate;
        return { session: { sessionId, title: '上次会话', updatedAt: '2026-11-21T00:00:00Z', runCount: 1 }, replays: [], hasMore: false };
      },
    });
    try {
      render(<RuntimeProvider dataSource={source}><SessionOrderProbe /></RuntimeProvider>);
      await waitFor(() => expect(screen.getByTestId('session-order')).toHaveTextContent('recent-a,recent-b'));
      await act(async () => { release(); });
      await waitFor(() => expect(screen.getByTestId('session-order')).toHaveTextContent('active-session,recent-a,recent-b'));
    } finally {
      window.localStorage.removeItem('runtime-active-session-id');
    }
  });

  it('createSession 返回新会话 id 并进入 READY', async () => {
    window.localStorage.removeItem('runtime-active-session-id');
    window.sessionStorage.removeItem('runtime-active-session-id');
    render(<RuntimeProvider dataSource={createDataSource()}><CreateSessionProbe /></RuntimeProvider>);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '创建并返回' })); });

    await waitFor(() => expect(screen.getByTestId('created-session')).toHaveTextContent('session-created'));
    await waitFor(() => expect(screen.getByTestId('create-active')).toHaveTextContent('session-created|READY'));
  });

  it('startRun 返回新会话与 Run，供首页更新 URL', async () => {
    window.localStorage.removeItem('runtime-active-session-id');
    window.sessionStorage.removeItem('runtime-active-session-id');
    render(<RuntimeProvider dataSource={createDataSource()}><StartRunProbe /></RuntimeProvider>);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '新建运行' })); });

    await waitFor(() => expect(screen.getByTestId('start-result')).toHaveTextContent('true|session-created|run-disconnected'));
  });

  it('会话不存在时 sessionViewState 为 NOT_FOUND 且保留 URL 对应会话', async () => {
    window.localStorage.removeItem('runtime-active-session-id');
    window.sessionStorage.removeItem('runtime-active-session-id');
    const source = createDataSource({
      getConversation: async () => { throw new Error('未找到请求的会话。'); },
    });
    render(<RuntimeProvider dataSource={source}><SelectSessionProbe sessionId="missing-session" /></RuntimeProvider>);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '选择会话' })); });

    await waitFor(() => expect(screen.getByTestId('session-view')).toHaveTextContent('missing-session|NOT_FOUND'));
  });

  it('普通加载失败是 ERROR，而不是 NOT_FOUND', async () => {
    window.localStorage.removeItem('runtime-active-session-id');
    window.sessionStorage.removeItem('runtime-active-session-id');
    const source = createDataSource({
      getConversation: async () => { throw new Error('network unavailable'); },
    });
    render(<RuntimeProvider dataSource={source}><SelectSessionProbe sessionId="session-demo-001" /></RuntimeProvider>);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '选择会话' })); });

    await waitFor(() => expect(screen.getByTestId('session-view')).toHaveTextContent('session-demo-001|ERROR'));
  });

  it('刷新重建 Provider 后恢复本标签页选中的文件会话', async () => {
    window.sessionStorage.removeItem('runtime-active-session-id');
    window.localStorage.removeItem('runtime-active-session-id');
    const source = createDataSource();
    const first = render(<RuntimeProvider dataSource={source}><SessionProbe /></RuntimeProvider>);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '创建文件会话' })); });
    await waitFor(() => expect(screen.getByTestId('active-session')).toHaveTextContent('session-created'));
    await act(async () => { first.unmount(); });
    await act(async () => { render(<RuntimeProvider dataSource={source}><SessionProbe /></RuntimeProvider>); });
    expect(screen.getByTestId('active-session')).toHaveTextContent('session-created');
    window.sessionStorage.removeItem('runtime-active-session-id');
    window.localStorage.removeItem('runtime-active-session-id');
  });

  it('新标签页恢复正在执行的 Run，并持续回放到终态', async () => {
    window.localStorage.setItem('runtime-active-session-id', run.sessionId);
    const getRunReplay = vi.fn(async () => ({ run: { ...run, status: 'COMPLETED' as const, isHistorical: true }, events: [progressEvent, completedEvent] }));
    const source = createDataSource({
      getConversation: async (sessionId) => ({
        session: { sessionId, title: '搜索测试', updatedAt: '', runCount: 1 },
        replays: [{ run: { ...run, status: 'RUNNING', isHistorical: true }, events: [progressEvent] }],
        hasMore: false,
      }),
      getRunReplay,
    });
    try {
      render(<RuntimeProvider dataSource={source}><Probe /></RuntimeProvider>);
      await waitFor(() => expect(screen.getByTestId('runtime-state')).toHaveTextContent('RUNNING'));
      await waitFor(() => expect(screen.getByTestId('runtime-state')).toHaveTextContent('COMPLETED|IDLE|2|runtime-fact-1,run-completed-1'), { timeout: 3500 });
      expect(getRunReplay).toHaveBeenCalledWith(run.runId);
    } finally {
      window.localStorage.removeItem('runtime-active-session-id');
    }
  });

  it('SSE 异常后以包含终态的 Replay 原子回补已提交的 Progress', async () => {
    const getRunReplay = vi.fn(async () => replay([progressEvent, completedEvent]));
    const dataSource = createDataSource({
      getRunReplay,
      subscribeRunEvents: async (_runId, listener) => {
        listener(startedEvent);
        listener(progressEvent);
        throw new Error('connection closed');
      },
    });

    render(<RuntimeProvider dataSource={dataSource}><Probe /></RuntimeProvider>);
    fireEvent.click(screen.getByRole('button', { name: '启动' }));

    await waitFor(() => {
      expect(screen.getByTestId('runtime-state')).toHaveTextContent('COMPLETED|IDLE|2|runtime-fact-1,run-completed-1');
    });
    expect(getRunReplay).toHaveBeenCalledTimes(1);
  });

  it('回补后仍未终态时转为持续回放', async () => {
    const dataSource = createDataSource({
      getRunReplay: async () => replay([progressEvent]),
      subscribeRunEvents: async (_runId, listener) => {
        listener(startedEvent);
        throw new Error('connection closed');
      },
    });

    render(<RuntimeProvider dataSource={dataSource}><Probe /></RuntimeProvider>);
    fireEvent.click(screen.getByRole('button', { name: '启动' }));

    await waitFor(() => {
      expect(screen.getByTestId('runtime-state')).toHaveTextContent('RUNNING|REPLAY_FALLBACK|1|runtime-fact-1|实时连接不可用，正在通过历史回放跟踪运行。');
    });
  });

  it('回补失败时保留断开前已经展示的 Progress', async () => {
    const dataSource = createDataSource({
      getRunReplay: async () => { throw new Error('history unavailable'); },
      subscribeRunEvents: async (_runId, listener) => {
        listener(startedEvent);
        listener(progressEvent);
        throw new Error('connection closed');
      },
    });

    render(<RuntimeProvider dataSource={dataSource}><Probe /></RuntimeProvider>);
    fireEvent.click(screen.getByRole('button', { name: '启动' }));

    await waitFor(() => {
      expect(screen.getByTestId('runtime-state')).toHaveTextContent('RUNNING|ERROR|2|run-started-1,runtime-fact-1|运行输出连接已断开，且无法回补已提交的过程。');
    });
  });

  it('主动取消订阅时不发起历史回补', async () => {
    const getRunReplay = vi.fn(async () => replay([]));
    const subscribeRunEvents = vi.fn((_runId: string, _listener: (event: RuntimeEvent) => void, signal: AbortSignal) => new Promise<void>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
    }));
    const { unmount } = render(<RuntimeProvider dataSource={createDataSource({ getRunReplay, subscribeRunEvents })}><Probe /></RuntimeProvider>);
    fireEvent.click(screen.getByRole('button', { name: '启动' }));

    await waitFor(() => expect(subscribeRunEvents).toHaveBeenCalledTimes(1));
    unmount();

    await waitFor(() => expect(getRunReplay).not.toHaveBeenCalled());
  });

  it('会话列表按游标追加下一页并去重', async () => {
    const listSessions = vi.fn()
      .mockResolvedValueOnce({ sessions: [{ sessionId: 'recent', title: '最近', updatedAt: '2026-11-14T12:00:00Z', runCount: 1 }], nextCursor: 'cursor-1', hasMore: true })
      .mockResolvedValueOnce({ sessions: [
        { sessionId: 'recent', title: '最近', updatedAt: '2026-11-14T12:00:00Z', runCount: 1 },
        { sessionId: 'older', title: '更早', updatedAt: '2026-11-01T12:00:00Z', runCount: 0 },
      ], hasMore: false });
    render(<RuntimeProvider dataSource={createDataSource({ listSessions })}><SessionPagingProbe /></RuntimeProvider>);

    await waitFor(() => expect(screen.getByTestId('session-page')).toHaveTextContent('recent'));
    expect(screen.getByTestId('session-page')).toHaveTextContent('|true');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '更多会话' })); });

    await waitFor(() => expect(screen.getByTestId('session-page')).toHaveTextContent('older'));
    expect(screen.getByTestId('session-page')).toHaveTextContent('|false');
    const page = screen.getByTestId('session-page').textContent ?? '';
    expect(page.match(/recent/g)).toHaveLength(1);
    expect(listSessions).toHaveBeenNthCalledWith(2, { archived: false, after: 'cursor-1', limit: 20 });
  });

  it('停止受理后保持“正在停止”，收到 RUN_CANCELLED 才进入终态', async () => {
    const user = userEvent.setup();
    let emit: ((event: RuntimeEvent) => void) | undefined;
    const cancelRun = vi.fn(async (runId: string) => ({ runId, status: 'CANCELLING' as const, accepted: true }));
    const source = createDataSource({
      cancelRun,
      subscribeRunEvents: async (_runId, listener) => { emit = listener; },
    });
    render(<RuntimeProvider dataSource={source}><CancelProbe runId={run.runId} /></RuntimeProvider>);

    await user.click(screen.getByRole('button', { name: '启动' }));
    await waitFor(() => expect(screen.getByTestId('cancel-state').textContent).toBe('CONNECTING|false|false|IDLE'));
    await user.click(screen.getByRole('button', { name: '停止' }));
    await waitFor(() => expect(screen.getByTestId('cancel-state').textContent).toBe('CONNECTING|true|false|true|true|CANCELLING'));

    act(() => {
      emit?.({
        schemaVersion: 'v1', eventId: 'cancel-event-1', sequence: 1, eventType: 'RUN_CANCELLED',
        occurredAt: '2026-11-29T00:00:00Z', sessionId: run.sessionId, runId: run.runId,
        requestId: run.requestId, agentId: run.agentId,
        payload: { status: 'CANCELLED', message: '用户已停止运行' },
      });
    });

    await waitFor(() => expect(screen.getByTestId('cancel-state').textContent).toBe('CANCELLED|false|false|true|true|CANCELLING'));
  });

  it('停止失败恢复按钮并保留 AppError，不把 Run 本地改成终态', async () => {
    const user = userEvent.setup();
    const failure = new AppError({
      status: 409, code: 'RUN_NOT_CANCELLABLE', message: '该运行已经结束，无需停止。',
      retryable: false, action: 'BACK', traceId: 'trace-cancel-409',
    });
    const cancelRun = vi.fn().mockRejectedValue(failure);
    render(<RuntimeProvider dataSource={createDataSource({ cancelRun, getRunReplay: async () => ({ run, events: [] }) })}><CancelProbe runId={run.runId} /></RuntimeProvider>);

    await user.click(screen.getByRole('button', { name: '启动' }));
    await waitFor(() => expect(screen.getByTestId('cancel-state').textContent).toBe('CONNECTING|false|false|IDLE'));
    await user.click(screen.getByRole('button', { name: '停止' }));

    await waitFor(() => expect(screen.getByTestId('cancel-state').textContent).toBe('RUNNING|false|true|false|false|'));
  });

  it('409 后标记为不可停止但保留 RUNNING，重复请求不会锁死或伪造终态', async () => {
    const user = userEvent.setup();
    const cancelRun = vi.fn().mockRejectedValue(new AppError({
      status: 409, code: 'RUN_NOT_CANCELLABLE', message: '该运行已经结束，无需停止。',
      retryable: false, action: 'BACK', traceId: 'trace-orphan-409',
    }));
    render(<RuntimeProvider dataSource={createDataSource({ cancelRun, getRunReplay: async () => ({ run, events: [] }) })}><UnstoppableProbe runId={run.runId} /></RuntimeProvider>);

    await user.click(screen.getByRole('button', { name: '启动孤儿' }));
    await waitFor(() => expect(screen.getByTestId('unstoppable-state').textContent).toBe('CONNECTING|false|false|false'));
    await user.click(screen.getByRole('button', { name: '再次停止' }));
    await waitFor(() => expect(screen.getByTestId('unstoppable-state').textContent).toBe('RUNNING|false|true|true'));

    await user.click(screen.getByRole('button', { name: '再次停止' }));
    await waitFor(() => expect(cancelRun).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('unstoppable-state').textContent).toBe('RUNNING|false|true|true');
  });

  it('重复点击停止保持幂等请求，终态前持续显示正在停止', async () => {
    const user = userEvent.setup();
    const cancelRun = vi.fn(async (runId: string) => ({ runId, status: 'CANCELLING' as const, accepted: true }));
    render(<RuntimeProvider dataSource={createDataSource({ cancelRun })}><CancelProbe runId={run.runId} /></RuntimeProvider>);

    await user.click(screen.getByRole('button', { name: '启动' }));
    await waitFor(() => expect(screen.getByTestId('cancel-state')).toHaveTextContent('CONNECTING|false'));
    await user.click(screen.getByRole('button', { name: '停止' }));
    await waitFor(() => expect(cancelRun).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole('button', { name: '停止' }));

    await waitFor(() => expect(cancelRun).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('cancel-state').textContent).toContain('CONNECTING|true');
  });

  it('accepted=false 时通过权威回放对账终态，而不是本地伪造', async () => {
    const user = userEvent.setup();
    const cancelRun = vi.fn(async (runId: string) => ({ runId, status: 'COMPLETED' as const, accepted: false }));
    const getRunReplay = vi.fn(async () => ({
      run: { ...run, status: 'COMPLETED' as const },
      events: [completedEvent],
    }));
    render(<RuntimeProvider dataSource={createDataSource({ cancelRun, getRunReplay })}><CancelProbe runId={run.runId} /></RuntimeProvider>);

    await user.click(screen.getByRole('button', { name: '启动' }));
    await waitFor(() => expect(screen.getByTestId('cancel-state')).toHaveTextContent('CONNECTING|false'));
    await user.click(screen.getByRole('button', { name: '停止' }));

    await waitFor(() => expect(screen.getByTestId('cancel-state').textContent).toBe('COMPLETED|false|false|true|false|COMPLETED'));
    expect(getRunReplay).toHaveBeenCalledWith(run.runId);
  });

  it('SSE 断开不会自动调用停止', async () => {
    const user = userEvent.setup();
    const cancelRun = vi.fn(async (runId: string) => ({ runId, status: 'CANCELLING' as const, accepted: true }));
    const subscribeRunEvents = vi.fn(async () => { throw new Error('connection closed'); });
    render(<RuntimeProvider dataSource={createDataSource({ cancelRun, subscribeRunEvents })}><CancelProbe runId={run.runId} /></RuntimeProvider>);

    await user.click(screen.getByRole('button', { name: '启动' }));
    await waitFor(() => expect(subscribeRunEvents).toHaveBeenCalled());
    await new Promise((resolve) => { window.setTimeout(resolve, 30); });

    expect(cancelRun).not.toHaveBeenCalled();
  });

  it('会话详情加载更早记录时前插且不重复', async () => {
    // 本用例依赖活动会话来自 URL/存储，显式写入避免依赖其它用例的残留状态。
    window.localStorage.setItem('runtime-active-session-id', run.sessionId);
    const newer = { ...run, runId: 'run-newer', requestId: 'request-newer', startedAt: '2026-08-05T08:00:00Z' };
    const older = { ...run, runId: 'run-older', requestId: 'request-older', startedAt: '2026-08-05T07:00:00Z' };
    const getConversation = vi.fn()
      .mockResolvedValueOnce({
        session: { sessionId: run.sessionId, title: '分页会话', updatedAt: '', runCount: 2 },
        replays: [{ run: { ...newer, status: 'COMPLETED' as const, isHistorical: true }, events: [] }],
        nextCursor: 'run-cursor-1', hasMore: true,
      })
      .mockResolvedValueOnce({
        session: { sessionId: run.sessionId, title: '分页会话', updatedAt: '', runCount: 2 },
        replays: [{ run: { ...older, status: 'COMPLETED' as const, isHistorical: true }, events: [] }],
        hasMore: false,
      });
    render(<RuntimeProvider dataSource={createDataSource({ getConversation })}><RunPagingProbe /></RuntimeProvider>);

    await waitFor(() => expect(screen.getByTestId('run-page')).toHaveTextContent('run-newer|true'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '更早记录' })); });

    await waitFor(() => expect(screen.getByTestId('run-page')).toHaveTextContent('run-older,run-newer|false'));
    expect(getConversation).toHaveBeenNthCalledWith(2, run.sessionId, 'run-cursor-1');
  });

  it('切换会话不重建 Provider 树，兼容 facade 同步更新 activeSessionId', async () => {
    window.localStorage.removeItem('runtime-active-session-id');
    window.sessionStorage.removeItem('runtime-active-session-id');
    render(<RuntimeProvider dataSource={createDataSource()}><StableTreeProbe /></RuntimeProvider>);

    const instanceId = (screen.getByTestId('stable-tree').textContent ?? '').split('|')[0];
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '切换会话' })); });

    await waitFor(() => expect(screen.getByTestId('stable-tree')).toHaveTextContent(`${instanceId}|session-demo-001|READY`));
  });
});
