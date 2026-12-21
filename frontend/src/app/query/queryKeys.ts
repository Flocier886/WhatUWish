/** T-16 冻结查询键；列表查询的筛选条件作为 key 的一部分，切换筛选即切换缓存。 */
export const queryKeys = {
  sessions: {
    all: ['sessions'] as const,
    // D175：能力代次进入 key；能力切换后旧游标/缓存页不再复用。
    list: (filters: { q: string; archived: boolean; limit: number }, lifecycleGeneration = 0) =>
      ['sessions', 'list', filters, lifecycleGeneration] as const,
  },
  agents: {
    all: ['agents'] as const,
    list: () => ['agents', 'list'] as const,
  },
  runs: {
    all: ['runs'] as const,
    bySession: (sessionId: string) => ['runs', sessionId] as const,
  },
};
