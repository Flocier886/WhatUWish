import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type PropsWithChildren } from 'react';
import { isAppError } from '@/gateways/app-error';

/**
 * T-16 默认重试：只重试一次，且仅网络错误/5xx。
 * 4xx（含 401/403/404）立即失败，交给现有页面与 Auth 处理。
 */
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (failureCount >= 1) return false;
  if (isAppError(error)) return error.status === 0 || error.status >= 500;
  // fetch 抛出的 TypeError/DOMException 没有 AppError 包装；按网络错误重试一次。
  return true;
}

/** 列表查询统一缓存策略：15s stale、5min 回收、焦点切换不重拉。 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        gcTime: 5 * 60_000,
        retry: shouldRetryQuery,
        refetchOnWindowFocus: false,
      },
    },
  });
}

/** 查询层只服务列表等只读数据；Run 事件流仍由 RunStreamProvider/reducer 持有。 */
export function QueryProvider({ children, client }: PropsWithChildren<{ client?: QueryClient }>) {
  const [queryClient] = useState(() => client ?? createQueryClient());
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
