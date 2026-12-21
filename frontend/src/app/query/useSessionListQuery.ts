import { useInfiniteQuery, type InfiniteData } from '@tanstack/react-query';
import type { SessionPage, SessionSummary } from '@/domain/runtime/types';
import type { ListSessionsOptions, RuntimeDataSource } from '@/gateways/RuntimeDataSource';
import { queryKeys } from './queryKeys';

export const SESSION_PAGE_SIZE = 20;

export interface SessionListFilters {
  q: string;
  archived: boolean;
  limit: number;
}

/** 按后端游标分页；筛选条件进入 queryKey，同一筛选在 staleTime 内只请求一次。 */
export function useSessionListQuery(
  dataSource: RuntimeDataSource,
  filters: SessionListFilters,
  options: { enabled?: boolean; lifecycleGeneration?: number } = {},
) {
  return useInfiniteQuery({
    queryKey: queryKeys.sessions.list(filters, options.lifecycleGeneration ?? 0),
    queryFn: ({ pageParam }) => {
      const params: ListSessionsOptions = { archived: filters.archived, limit: filters.limit };
      if (filters.q) params.q = filters.q;
      if (pageParam) params.after = pageParam;
      return dataSource.listSessions(params);
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasMore && last.nextCursor ? last.nextCursor : undefined),
    enabled: options.enabled ?? true,
  });
}

/** 合并所有已加载页并按 sessionId 去重；保持后端返回顺序。 */
export function flattenSessionPages(data?: InfiniteData<SessionPage>): SessionSummary[] {
  if (!data) return [];
  const seen = new Set<string>();
  const sessions: SessionSummary[] = [];
  data.pages.forEach((page) => {
    page.sessions.forEach((session) => {
      if (seen.has(session.sessionId)) return;
      seen.add(session.sessionId);
      sessions.push(session);
    });
  });
  return sessions;
}

/** 取最近一页声明的能力；旧后端不返回时保持 undefined，不擅自开启生命周期。 */
export function sessionPageCapabilities(data?: InfiniteData<SessionPage>): SessionPage['capabilities'] {
  if (!data) return undefined;
  for (let index = data.pages.length - 1; index >= 0; index -= 1) {
    const capabilities = data.pages[index].capabilities;
    if (capabilities) return capabilities;
  }
  return undefined;
}
