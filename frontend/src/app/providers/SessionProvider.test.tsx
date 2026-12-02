import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RuntimeDataSource } from '@/gateways/RuntimeDataSource';
import { QueryProvider } from '@/app/query/QueryProvider';
import { SessionProvider, useSessionContext } from './SessionProvider';

const sessionA = { sessionId: 's-a', title: 'A', updatedAt: '2026-12-01T00:00:00Z', runCount: 1 };
const sessionB = { sessionId: 's-b', title: 'B', updatedAt: '2026-12-02T00:00:00Z', runCount: 2 };

function createDataSource(overrides: Partial<RuntimeDataSource> = {}): RuntimeDataSource {
  return {
    listSessions: async () => ({ sessions: [sessionB, sessionA], hasMore: false }),
    createSession: async () => ({ sessionId: 's-new', title: '新建对话', updatedAt: '', runCount: 0 }),
    updateSession: async (sessionId, patch) => ({ sessionId, title: patch.title ?? '测试会话', updatedAt: '', runCount: 0 }),
    deleteSession: async (sessionId) => ({ sessionId, deleted: true, runCount: 0, fileCount: 0, artifactCount: 0 }),
    getConversation: async (sessionId) => ({
      session: { sessionId, title: `会话 ${sessionId}`, updatedAt: '', runCount: 0 },
      replays: [],
      hasMore: false,
    }),
    listAgents: async () => [],
    startRun: async () => { throw new Error('not used'); },
    cancelRun: async (runId) => ({ runId, status: 'CANCELLING', accepted: true }),
    subscribeRunEvents: async () => undefined,
    listRuns: async () => [],
    getRunReplay: async () => { throw new Error('not used'); },
    ...overrides,
  };
}

function renderProvider(source: RuntimeDataSource, initialSessionId = '') {
  return render(<QueryProvider><SessionProvider dataSource={source} initialSessionId={initialSessionId}><Probe /></SessionProvider></QueryProvider>);
}

function Probe() {
  const {
    sessionId, sessionViewState, sessions, sessionList, sessionListActive, sessionsHasMore,
    selectSession, loadMoreSessions, searchSessions,
  } = useSessionContext();
  return <>
    <output data-testid="session-state">{`${sessionId}|${sessionViewState}`}</output>
    <output data-testid="sessions">{sessions.map((session) => session.sessionId).join(',')}</output>
    <output data-testid="list">{`${sessionList.map((session) => session.sessionId).join(',')}|${String(sessionListActive)}|${String(sessionsHasMore)}`}</output>
    <button type="button" onClick={() => void selectSession('s-b')}>选择 B</button>
    <button type="button" onClick={() => void loadMoreSessions()}>更多</button>
    <button type="button" onClick={() => void searchSessions('needle')}>搜索</button>
  </>;
}

describe('SessionProvider', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('独立挂载后加载会话列表，切换会话时 hydration 到 READY', async () => {
    const getConversation = vi.fn(async (sessionId: string) => ({
      session: { sessionId, title: 'B', updatedAt: '', runCount: 0 },
      replays: [],
      hasMore: false,
    }));
    renderProvider(createDataSource({ getConversation }));

    await waitFor(() => expect(screen.getByTestId('sessions')).toHaveTextContent('s-b,s-a'));
    expect(screen.getByTestId('session-state')).toHaveTextContent('|IDLE');

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '选择 B' })); });

    await waitFor(() => expect(screen.getByTestId('session-state')).toHaveTextContent('s-b|READY'));
    expect(getConversation).toHaveBeenCalledWith('s-b');
  });

  it('会话分页按游标追加并去重', async () => {
    const listSessions = vi.fn()
      .mockResolvedValueOnce({ sessions: [sessionB], nextCursor: 'cursor-1', hasMore: true })
      .mockResolvedValueOnce({ sessions: [sessionB, sessionA], hasMore: false });
    renderProvider(createDataSource({ listSessions }));

    await waitFor(() => expect(screen.getByTestId('list')).toHaveTextContent('s-b|false|true'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '更多' })); });

    await waitFor(() => expect(screen.getByTestId('list')).toHaveTextContent('s-b,s-a|false|false'));
    expect(listSessions).toHaveBeenNthCalledWith(2, { archived: false, after: 'cursor-1', limit: 20 });
  });

  it('搜索视图独立于默认列表', async () => {
    const listSessions = vi.fn(async (options?: { q?: string }) => (options?.q
      ? { sessions: [sessionA], hasMore: false }
      : { sessions: [sessionB], hasMore: false }));
    renderProvider(createDataSource({ listSessions }));

    await waitFor(() => expect(screen.getByTestId('list')).toHaveTextContent('s-b|false|false'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '搜索' })); });

    await waitFor(() => expect(screen.getByTestId('list')).toHaveTextContent('s-a|true|false'));
    expect(listSessions).toHaveBeenLastCalledWith({ q: 'needle', archived: false, limit: 20 });
  });
});
