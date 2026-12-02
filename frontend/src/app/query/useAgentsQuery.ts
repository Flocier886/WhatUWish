import { useQuery } from '@tanstack/react-query';
import type { AgentSummary } from '@/domain/runtime/types';
import type { RuntimeDataSource } from '@/gateways/RuntimeDataSource';
import { queryKeys } from './queryKeys';

/** Agent 目录只读查询；刷新由 refetch/invalidate 显式触发。 */
export function useAgentsQuery(dataSource: RuntimeDataSource) {
  return useQuery<AgentSummary[]>({
    queryKey: queryKeys.agents.list(),
    queryFn: () => dataSource.listAgents(),
  });
}
