import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RuntimeDataSource } from '@/gateways/RuntimeDataSource';
import { AppError } from '@/gateways/app-error';
import { QueryProvider } from '@/app/query/QueryProvider';
import { SessionProvider, useSessionContext } from './SessionProvider';

vi.mock('@/gateways/ConversationFileApi', () => ({
  conversationFileApi: { list: vi.fn(async () => [{ fileId: 'f-1' }, { fileId: 'f-2' }]) },
}));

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
    revertRun: async (runId) => ({ revertedRunIds: [runId], count: 1 }),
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
    sessionsError, sessionsErrorKind, selectSession, loadMoreSessions, searchSessions,
    refreshSessions, loadSessionDeletionImpact, sessionLifecycleEnabled,
  } = useSessionContext();
  const [impact, setImpact] = useState('IDLE');
  return <>
    <output data-testid="session-state">{`${sessionId}|${sessionViewState}`}</output>
    <output data-testid="sessions-error">{`${String(sessionsError)}|${sessionsErrorKind ?? 'NONE'}`}</output>
    <output data-testid="sessions">{sessions.map((session) => session.sessionId).join(',')}</output>
    <output data-testid="lifecycle">{String(sessionLifecycleEnabled)}</output>
    <output data-testid="impact">{impact}</output>
    <output data-testid="list">{`${sessionList.map((session) => session.sessionId).join(',')}|${String(sessionListActive)}|${String(sessionsHasMore)}`}</output>
    <button type="button" onClick={() => void selectSession('s-b')}>选择 B</button>
    <button type="button" onClick={() => void selectSession('s-a')}>选择 A</button>
    <button type="button" onClick={() => void loadMoreSessions()}>更多</button>
    <button type="button" onClick={() => void searchSessions('needle')}>搜索</button>
    <button type="button" onClick={() => void refreshSessions()}>刷新</button>
    <button type="button" onClick={() => {
      void loadSessionDeletionImpact('s-b').then((value) => setImpact(`${value.runCount}|${value.fileCount}|${value.artifactCount}`));
    }}>统计影响</button>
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

  it('切回已加载过的会话也先进入 LOADING，等最新快照对齐', async () => {
    let resolveReturn: ((value: Awaited<ReturnType<RuntimeDataSource['getConversation']>>) => void) | undefined;
    let calls = 0;
    const getConversation = vi.fn(async (sessionId: string) => {
      calls += 1;
      if (calls === 3) {
        return new Promise<Awaited<ReturnType<RuntimeDataSource['getConversation']>>>((resolve) => { resolveReturn = resolve; });
      }
      return { session: { sessionId, title: `会话 ${sessionId}`, updatedAt: '', runCount: 0 }, replays: [], hasMore: false };
    });
    renderProvider(createDataSource({ getConversation }), 's-b');

    await waitFor(() => expect(screen.getByTestId('session-state')).toHaveTextContent('s-b|READY'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '选择 A' })); });
    await waitFor(() => expect(screen.getByTestId('session-state')).toHaveTextContent('s-a|READY'));

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '选择 B' })); });
    await waitFor(() => expect(screen.getByTestId('session-state')).toHaveTextContent('s-b|LOADING'));
    await act(async () => {
      resolveReturn?.({ session: { sessionId: 's-b', title: 'B', updatedAt: '', runCount: 0 }, replays: [], hasMore: false });
    });
    await waitFor(() => expect(screen.getByTestId('session-state')).toHaveTextContent('s-b|READY'));
  });

  it('同会话重复选择不把已 READY 的页面闪回 LOADING', async () => {
    let resolveRefresh: ((value: Awaited<ReturnType<RuntimeDataSource['getConversation']>>) => void) | undefined;
    let calls = 0;
    const getConversation = vi.fn(async (sessionId: string) => {
      calls += 1;
      if (calls === 2) {
        return new Promise<Awaited<ReturnType<RuntimeDataSource['getConversation']>>>((resolve) => { resolveRefresh = resolve; });
      }
      return { session: { sessionId, title: 'B', updatedAt: '', runCount: 0 }, replays: [], hasMore: false };
    });
    renderProvider(createDataSource({ getConversation }), 's-b');
    await waitFor(() => expect(screen.getByTestId('session-state')).toHaveTextContent('s-b|READY'));

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '选择 B' })); });
    expect(screen.getByTestId('session-state')).toHaveTextContent('s-b|READY');
    expect(getConversation).toHaveBeenCalledTimes(2);
    await act(async () => {
      resolveRefresh?.({ session: { sessionId: 's-b', title: 'B', updatedAt: '', runCount: 0 }, replays: [], hasMore: false });
    });
    await waitFor(() => expect(screen.getByTestId('session-state')).toHaveTextContent('s-b|READY'));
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

  it('列表 401/403 暴露 AUTH，首页可据此要求重新登录', async () => {
    const listSessions = vi.fn().mockRejectedValue(new AppError({
      status: 403, code: 'FORBIDDEN', message: '没有权限', retryable: false,
    }));
    renderProvider(createDataSource({ listSessions }));

    await waitFor(() => expect(screen.getByTestId('sessions-error')).toHaveTextContent('true|AUTH'));
  });

  it('网络错误暴露 OFFLINE，5xx 暴露 SERVER', async () => {
    const network = vi.fn().mockRejectedValue(new AppError({
      status: 0, code: 'NETWORK_ERROR', message: '网络中断', retryable: true,
    }));
    const first = renderProvider(createDataSource({ listSessions: network }));
    await waitFor(() => expect(screen.getByTestId('sessions-error')).toHaveTextContent('true|OFFLINE'));
    first.unmount();

    const server = vi.fn().mockRejectedValue(new AppError({
      status: 500, code: 'INTERNAL', message: '服务异常', retryable: true,
    }));
    renderProvider(createDataSource({ listSessions: server }));
    await waitFor(() => expect(screen.getByTestId('sessions-error')).toHaveTextContent('true|SERVER'));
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

  it('D175：sessionLifecycle 能力切换后丢弃旧游标重新分页', async () => {
    let lifecycle = true;
    const listSessions = vi.fn(async (options?: { after?: string }) => ({
      sessions: options?.after ? [sessionB, sessionA] : [sessionB],
      nextCursor: options?.after ? undefined : 'cursor-1',
      hasMore: !options?.after,
      capabilities: { sessionLifecycle: lifecycle },
    }));
    renderProvider(createDataSource({ listSessions }));

    await waitFor(() => expect(screen.getByTestId('lifecycle')).toHaveTextContent('true'));
    await waitFor(() => expect(screen.getByTestId('list')).toHaveTextContent('s-b|false|true'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '更多' })); });
    await waitFor(() => expect(screen.getByTestId('list')).toHaveTextContent('s-b,s-a|false|false'));
    expect(listSessions).toHaveBeenNthCalledWith(2, { archived: false, after: 'cursor-1', limit: 20 });

    lifecycle = false;
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '刷新' })); });
    await waitFor(() => expect(screen.getByTestId('lifecycle')).toHaveTextContent('false'));
    await waitFor(() => expect(listSessions).toHaveBeenLastCalledWith({ archived: false, limit: 20 }));
    await waitFor(() => expect(listSessions).toHaveBeenCalledTimes(5));
    expect(listSessions).toHaveBeenLastCalledWith({ archived: false, limit: 20 });
    expect(screen.getByTestId('list')).toHaveTextContent('s-b|false|true');
  });

  it('D184：摘要已有 artifactCount 时删除影响统计不扫描 Replay', async () => {
    const getConversation = vi.fn(async () => ({ session: sessionB, replays: [], hasMore: false }));
    const listSessions = vi.fn(async () => ({
      sessions: [{ ...sessionB, runCount: 5, artifactCount: 3 }],
      hasMore: false,
    }));
    renderProvider(createDataSource({ listSessions, getConversation }));

    await waitFor(() => expect(screen.getByTestId('sessions')).toHaveTextContent('s-b'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '统计影响' })); });

    await waitFor(() => expect(screen.getByTestId('impact')).toHaveTextContent('5|2|3'));
    expect(getConversation).not.toHaveBeenCalled();
  });
});
