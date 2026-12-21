import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import type { PropsWithChildren } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { RuntimeDataSource } from '@/gateways/RuntimeDataSource';
import { AppError } from '@/gateways/app-error';
import { QueryProvider, shouldRetryQuery } from './QueryProvider';
import { useSessionListQuery } from './useSessionListQuery';

const filters = { q: '', archived: false, limit: 20 };

function createDataSource(overrides: Partial<RuntimeDataSource> = {}): RuntimeDataSource {
  return {
    listSessions: async () => ({ sessions: [], hasMore: false }),
    createSession: async () => ({ sessionId: 's-1', title: '', updatedAt: '', runCount: 0 }),
    updateSession: async (sessionId) => ({ sessionId, title: '', updatedAt: '', runCount: 0 }),
    deleteSession: async (sessionId) => ({ sessionId, deleted: true, runCount: 0, fileCount: 0, artifactCount: 0 }),
    getConversation: async (sessionId) => ({ session: { sessionId, title: '', updatedAt: '', runCount: 0 }, replays: [], hasMore: false }),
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

/** 测试用短重试延迟，避免等待默认指数退避。 */
function createTestClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 15_000, gcTime: 300_000, retry: shouldRetryQuery, retryDelay: 0, refetchOnWindowFocus: false },
    },
  });
}

function wrapper(client = createTestClient()) {
  return function Wrapper({ children }: PropsWithChildren) {
    return <QueryProvider client={client}>{children}</QueryProvider>;
  };
}

describe('查询层', () => {
  it('同一筛选的并发查询只发一次请求', async () => {
    const listSessions = vi.fn(async () => ({ sessions: [], hasMore: false }));
    const source = createDataSource({ listSessions });
    const client = createTestClient();

    const first = renderHook(() => useSessionListQuery(source, filters), { wrapper: wrapper(client) });
    const second = renderHook(() => useSessionListQuery(source, filters), { wrapper: wrapper(client) });

    await waitFor(() => expect(first.result.current.isSuccess).toBe(true));
    await waitFor(() => expect(second.result.current.isSuccess).toBe(true));
    expect(listSessions).toHaveBeenCalledTimes(1);
  });

  it('网络/5xx 只重试一次，4xx 不重试', async () => {
    const listSessions = vi.fn()
      .mockRejectedValueOnce(new AppError({ status: 500, code: 'INTERNAL', message: '服务异常', retryable: false }))
      .mockRejectedValueOnce(new AppError({ status: 503, code: 'UPSTREAM_UNAVAILABLE', message: '暂不可用', retryable: true }));
    const wrapper500 = wrapper(createTestClient());
    const failing = renderHook(() => useSessionListQuery(createDataSource({ listSessions }), filters), { wrapper: wrapper500 });

    await waitFor(() => expect(failing.result.current.isError).toBe(true), { timeout: 3000 });
    expect(listSessions).toHaveBeenCalledTimes(2);

    const notFound = vi.fn(async () => {
      throw new AppError({ status: 404, code: 'NOT_FOUND', message: '不存在', retryable: false });
    });
    const wrapper404 = wrapper(createTestClient());
    const missing = renderHook(() => useSessionListQuery(createDataSource({ listSessions: notFound }), filters), { wrapper: wrapper404 });

    await waitFor(() => expect(missing.result.current.isError).toBe(true), { timeout: 3000 });
    expect(notFound).toHaveBeenCalledTimes(1);
  });

  it('staleTime 内重新挂载复用缓存，不重复请求', async () => {
    const listSessions = vi.fn(async () => ({ sessions: [], hasMore: false }));
    const source = createDataSource({ listSessions });
    const client = createTestClient();
    const options = { wrapper: wrapper(client) };

    const first = renderHook(() => useSessionListQuery(source, filters), options);
    await waitFor(() => expect(first.result.current.isSuccess).toBe(true));
    first.unmount();

    const second = renderHook(() => useSessionListQuery(source, filters), options);
    await waitFor(() => expect(second.result.current.isSuccess).toBe(true));
    expect(listSessions).toHaveBeenCalledTimes(1);
  });

  it('D175：能力代次变化后丢弃旧游标，从无 after 的首屏重新分页', async () => {
    const listSessions = vi.fn(async (options?: { after?: string }) => ({
      sessions: options?.after
        ? [{ sessionId: 's-2', title: '第二页', updatedAt: '', runCount: 0 }]
        : [{ sessionId: 's-1', title: '首屏', updatedAt: '', runCount: 0 }],
      nextCursor: options?.after ? undefined : 'cursor-v1',
      hasMore: !options?.after,
    }));
    const source = createDataSource({ listSessions });
    const client = createTestClient();
    let generation = 0;
    const { result, rerender } = renderHook(
      () => useSessionListQuery(source, filters, { lifecycleGeneration: generation }),
      { wrapper: wrapper(client) },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    await waitFor(() => expect(result.current.hasNextPage).toBe(true));
    await act(async () => { await result.current.fetchNextPage(); });
    await waitFor(() => expect(listSessions).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));
    expect(listSessions).toHaveBeenNthCalledWith(2, { archived: false, after: 'cursor-v1', limit: 20 });

    generation = 1;
    rerender();
    await waitFor(() => expect(listSessions).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(result.current.isFetching).toBe(false));
    expect(listSessions).toHaveBeenLastCalledWith({ archived: false, limit: 20 });
    expect(result.current.data?.pages).toHaveLength(1);
    expect(result.current.data?.pages[0].sessions.map((session) => session.sessionId)).toEqual(['s-1']);
  });

  it('重试策略只接受网络/5xx', () => {
    expect(shouldRetryQuery(0, new AppError({ status: 0, code: 'NETWORK_ERROR', message: '断网' }))).toBe(true);
    expect(shouldRetryQuery(0, new AppError({ status: 503, code: 'UPSTREAM_UNAVAILABLE', message: '5xx' }))).toBe(true);
    expect(shouldRetryQuery(0, new AppError({ status: 404, code: 'NOT_FOUND', message: '404' }))).toBe(false);
    expect(shouldRetryQuery(0, new AppError({ status: 401, code: 'AUTH_REQUIRED', message: '401' }))).toBe(false);
    expect(shouldRetryQuery(1, new AppError({ status: 503, code: 'UPSTREAM_UNAVAILABLE', message: '5xx' }))).toBe(false);
  });
});
