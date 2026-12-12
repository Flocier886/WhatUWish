import type { RunSummary, RuntimeConsoleState } from './types';

export const selectActiveRun = (state: RuntimeConsoleState) => state.selectedRunId ? state.runsById[state.selectedRunId] : undefined;
export const selectActiveEvents = (state: RuntimeConsoleState) => state.selectedRunId ? state.eventsByRunId[state.selectedRunId] ?? [] : [];
/**
 * 当前会话的有序 Run 列表（按 startedAt 升序，稳定排序）。
 *
 * `runIdsBySession` 的插入顺序不可作为展示顺序：历史快照是后插（升序），
 * 而本页新建 Run 是前插（RUN_CREATED）。所有“画面/导航/当前轮”消费者必须
 * 走同一选择器，不能各自排序或直接使用 id 数组。
 */
export const selectSessionRuns = (
  state: Pick<RuntimeConsoleState, 'activeSessionId' | 'runIdsBySession' | 'runsById'>,
  sessionId = state.activeSessionId,
) => (state.runIdsBySession[sessionId] ?? [])
  .map((runId) => state.runsById[runId])
  .filter((run): run is RunSummary => Boolean(run))
  .sort((left, right) => (left.startedAt ?? '').localeCompare(right.startedAt ?? ''));
