import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type {
  ConversationSnapshot, RunReplay, RunSummary, RuntimeEvent,
} from '@/domain/runtime/types';
import { AppError } from '@/gateways/app-error';
import type { RuntimeDataSource } from '@/gateways/RuntimeDataSource';
import type { SessionRunSummarySource } from '@/gateways/RuntimeEventApiDataSource';
import { QueryProvider } from '@/app/query/QueryProvider';
import { SessionProvider, useSessionContext, type SessionBridge } from './SessionProvider';
import { RunStreamProvider, useRunStreamContext } from './RunStreamProvider';

/** T-154：摘要端点与旧详情全量路径的共同测试数据源。 */
type SummarySource = RuntimeDataSource & SessionRunSummarySource;

const SESSION_ID = 's-1';

function summaryRun(index: number): RunSummary {
  const ordinal = String(index).padStart(3, '0');
  return {
    runId: `run-${ordinal}`,
    sessionId: SESSION_ID,
    requestId: `req-${ordinal}`,
    agentId: 'agent-1',
    task: `第 ${index} 轮任务`,
    status: 'COMPLETED',
    startedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
    finishedAt: new Date(Date.UTC(2026, 0, 1, 0, 1, index)).toISOString(),
    summary: `第 ${index} 轮结论`,
    isHistorical: true,
  };
}

function summaryPage(runs: RunSummary[]) {
  return {
    session: { sessionId: SESSION_ID, title: '长会话', updatedAt: '2026-01-01T00:00:00Z', runCount: runs.length },
    runs: runs.map((run) => ({
      runId: run.runId,
      sessionId: run.sessionId,
      requestId: run.requestId,
      agentId: run.agentId,
      task: run.task,
      status: run.status,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      summary: run.summary,
    })),
    hasMore: false,
  };
}

function replayFor(run: RunSummary, eventId = `event-${run.runId}`): RunReplay {
  const event: RuntimeEvent = {
    schemaVersion: 'v1',
    eventId,
    sequence: 1,
    eventType: 'RUN_COMPLETED',
    occurredAt: run.finishedAt ?? '2026-01-01T00:00:00Z',
    sessionId: run.sessionId,
    runId: run.runId,
    requestId: run.requestId,
    agentId: run.agentId,
    payload: { status: 'COMPLETED', summary: run.summary ?? '' },
  };
  return { run: { ...run, status: 'RUNNING', summary: undefined, isHistorical: true }, events: [event] };
}

function conversationSnapshot(runs: RunSummary[], title = '回退会话'): ConversationSnapshot {
  return {
    session: { sessionId: SESSION_ID, title, updatedAt: '2026-01-01T00:00:00Z', runCount: runs.length },
    replays: runs.map((run) => ({ ...replayFor(run, `fallback-${run.runId}`), run: { ...run, isHistorical: true } })),
    hasMore: false,
  };
}

function baseSource(overrides: Partial<SummarySource> = {}): SummarySource {
  return {
    listSessions: async () => ({ sessions: [], hasMore: false }),
    createSession: async () => ({ sessionId: SESSION_ID, title: '', updatedAt: '', runCount: 0 }),
    updateSession: async (sessionId) => ({ sessionId, title: '', updatedAt: '', runCount: 0 }),
    deleteSession: async (sessionId) => ({ sessionId, deleted: true, runCount: 0, fileCount: 0, artifactCount: 0 }),
    getConversation: async () => ({ session: { sessionId: SESSION_ID, title: '', updatedAt: '', runCount: 0 }, replays: [], hasMore: false }),
    listAgents: async () => [],
    startRun: async () => summaryRun(1),
    cancelRun: async (runId) => ({ runId, status: 'CANCELLING', accepted: true }),
    revertRun: async (runId) => ({ revertedRunIds: [runId], count: 1 }),
    subscribeRunEvents: async () => undefined,
    listRuns: async () => [],
    getRunReplay: async (runId) => replayFor(summaryRun(1), `event-${runId}`),
    ...overrides,
  };
}

function Probe() {
  const session = useSessionContext();
  const ctx = useRunStreamContext();
  const ids = ctx.state.runIdsBySession[SESSION_ID] ?? [];
  const eventIds = ids.flatMap((runId) => (ctx.state.eventsByRunId[runId] ?? []).map((event) => event.eventId));
  return <>
    <output data-testid="session-state">{session.sessionViewState}</output>
    <output data-testid="runs">{ids.length}</output>
    <output data-testid="summary-state">{ctx.sessionTurnSummaryState}</output>
    <output data-testid="hydration">{Object.entries(ctx.turnHydration)
      .map(([runId, state]) => `${runId}:${state}`).sort().join(',')}</output>
    <output data-testid="events">{eventIds.sort().join(',')}</output>
    <button type="button" onClick={() => { void ctx.hydrateTurn('run-001'); }}>hydrate-old</button>
  </>;
}

/** 组合根的最小子集：SessionProvider 的会话 id 驱动 RunStreamProvider。 */
function SessionHost({ dataSource, bridge }: { dataSource: SummarySource; bridge: { current: SessionBridge } }) {
  const session = useSessionContext();
  return <RunStreamProvider dataSource={dataSource} sessionId={session.sessionId} bridge={bridge}><Probe /></RunStreamProvider>;
}

function renderApp(dataSource: SummarySource, bridge: { current: SessionBridge }, strict = false) {
  const tree = <QueryProvider>
    <SessionProvider dataSource={dataSource} bridge={bridge} initialSessionId={SESSION_ID}>
      <SessionHost dataSource={dataSource} bridge={bridge} />
    </SessionProvider>
  </QueryProvider>;
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
}

describe('T-154 应用层：摘要优先 hydration 与按需回放', () => {
  it('打开 50 Run 会话只发 1 次摘要、0 次详情、水合最近 8 个；跳旧回合 1 次且重复不重发', async () => {
    const runs = Array.from({ length: 50 }, (_, index) => summaryRun(index + 1));
    const getSessionRunSummaries = vi.fn(async () => summaryPage(runs));
    const getRunReplay = vi.fn(async (runId: string) => replayFor(runs.find((run) => run.runId === runId)!));
    const getConversation = vi.fn(async () => conversationSnapshot([]));
    const source = baseSource({ listSessionRunSummaries: getSessionRunSummaries, getRunReplay, getConversation });
    const bridge: { current: SessionBridge } = { current: {} };

    renderApp(source, bridge);

    await waitFor(() => expect(screen.getByTestId('summary-state')).toHaveTextContent('READY'));
    expect(screen.getByTestId('session-state')).toHaveTextContent('READY');
    expect(screen.getByTestId('runs')).toHaveTextContent('50');
    expect(getSessionRunSummaries).toHaveBeenCalledTimes(1);
    expect(getConversation).not.toHaveBeenCalled();
    await waitFor(() => expect(getRunReplay).toHaveBeenCalledTimes(8));
    // 只水合最近 8 个（run-043..run-050），旧回合保持摘要。
    expect(getRunReplay.mock.calls.map(([runId]) => runId).sort())
      .toEqual(Array.from({ length: 8 }, (_, index) => `run-${String(index + 43).padStart(3, '0')}`));
    expect(screen.getByTestId('hydration')).toHaveTextContent('run-001:summary');
    expect(screen.getByTestId('hydration')).toHaveTextContent('run-050:ready');
    expect(screen.getByTestId('events')).not.toHaveTextContent('event-run-001');

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'hydrate-old' })); });
    await waitFor(() => expect(getRunReplay).toHaveBeenCalledTimes(9));
    expect(getRunReplay.mock.calls.at(-1)?.[0]).toBe('run-001');
    await waitFor(() => expect(screen.getByTestId('hydration')).toHaveTextContent('run-001:ready'));

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'hydrate-old' })); });
    // 已 ready 命中缓存：不重复请求。
    expect(getRunReplay).toHaveBeenCalledTimes(9);
    expect(screen.getByTestId('events')).toHaveTextContent('event-run-001');
  });

  it('StrictMode 双执行 effect 仍只请求 1 次摘要、0 次详情、最多水合 8 个 Run', async () => {
    const runs = Array.from({ length: 12 }, (_, index) => summaryRun(index + 1));
    const getSessionRunSummaries = vi.fn(async () => summaryPage(runs));
    const getRunReplay = vi.fn(async (runId: string) => replayFor(runs.find((run) => run.runId === runId)!));
    const getConversation = vi.fn(async () => conversationSnapshot([]));
    const source = baseSource({ listSessionRunSummaries: getSessionRunSummaries, getRunReplay, getConversation });
    const bridge: { current: SessionBridge } = { current: {} };

    renderApp(source, bridge, true);

    await waitFor(() => expect(screen.getByTestId('summary-state')).toHaveTextContent('READY'));
    expect(getSessionRunSummaries).toHaveBeenCalledTimes(1);
    expect(getConversation).not.toHaveBeenCalled();
    await waitFor(() => expect(getRunReplay).toHaveBeenCalledTimes(8));
  });

  it('摘要端点 404 时回退旧详情全量路径 1 次，并直接装配事件', async () => {
    const runs = [summaryRun(1), summaryRun(2)];
    const getSessionRunSummaries = vi.fn(async () => {
      throw new AppError({ status: 404, code: 'NOT_FOUND', message: '未找到该会话历史', retryable: false });
    });
    const getRunReplay = vi.fn(async (runId: string) => replayFor(summaryRun(1), `event-${runId}`));
    const getConversation = vi.fn(async () => conversationSnapshot(runs));
    const source = baseSource({ listSessionRunSummaries: getSessionRunSummaries, getRunReplay, getConversation });
    const bridge: { current: SessionBridge } = { current: {} };

    renderApp(source, bridge);

    await waitFor(() => expect(screen.getByTestId('summary-state')).toHaveTextContent('UNAVAILABLE'));
    expect(screen.getByTestId('session-state')).toHaveTextContent('READY');
    expect(getSessionRunSummaries).toHaveBeenCalledTimes(1);
    expect(getConversation).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('runs')).toHaveTextContent('2');
    expect(screen.getByTestId('events')).toHaveTextContent('fallback-run-001,fallback-run-002');
    expect(screen.getByTestId('hydration')).toHaveTextContent('run-001:ready');
    expect(getRunReplay).not.toHaveBeenCalled();
  });

  it('摘要与详情都 404 时深链会话进入 NOT_FOUND，不空屏', async () => {
    const getSessionRunSummaries = vi.fn(async () => {
      throw new AppError({ status: 404, code: 'NOT_FOUND', message: '未找到该会话历史', retryable: false });
    });
    const getConversation = vi.fn(async () => {
      throw new AppError({ status: 404, code: 'NOT_FOUND', message: '会话不存在或已删除', retryable: false });
    });
    const source = baseSource({ listSessionRunSummaries: getSessionRunSummaries, getConversation });
    const bridge: { current: SessionBridge } = { current: {} };

    renderApp(source, bridge);

    await waitFor(() => expect(screen.getByTestId('session-state')).toHaveTextContent('NOT_FOUND'));
    expect(getSessionRunSummaries).toHaveBeenCalledTimes(1);
    expect(getConversation).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('runs')).toHaveTextContent('0');
  });
});
