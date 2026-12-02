import { useQuery, type QueryClient } from '@tanstack/react-query';
import type { RunSummary } from '@/domain/runtime/types';
import type { RuntimeDataSource } from '@/gateways/RuntimeDataSource';
import { queryKeys } from './queryKeys';

/**
 * Run 摘要列表查询。事件流不进入缓存：查询只提供 RUNS_LOADED 的摘要，
 * 实时状态仍由 reducer 按事件收敛。
 */
export function useRunsQuery(
  dataSource: RuntimeDataSource,
  sessionId: string,
  options: { enabled?: boolean } = {},
) {
  return useQuery<RunSummary[]>({
    queryKey: queryKeys.runs.bySession(sessionId),
    queryFn: () => dataSource.listRuns(sessionId),
    enabled: Boolean(sessionId) && (options.enabled ?? true),
  });
}

/**
 * 显式刷新：强制向服务端取最新 Run 摘要（staleTime=0），
 * 用于刷新按钮与 409/404 后的状态对齐；仍写入同一查询缓存。
 */
export function fetchRuns(queryClient: QueryClient, dataSource: RuntimeDataSource, sessionId: string): Promise<RunSummary[]> {
  return queryClient.fetchQuery({
    queryKey: queryKeys.runs.bySession(sessionId),
    queryFn: () => dataSource.listRuns(sessionId),
    staleTime: 0,
  });
}
