import { describe, expect, it } from 'vitest';
import { createInitialState, runtimeReducer } from './event-reducer';
import { selectSessionRuns } from './selectors';
import type { RunSummary } from './types';

const sessionId = 'session-order';

function run(runId: string, startedAt: string): RunSummary {
  return {
    runId,
    sessionId,
    requestId: `request-${runId}`,
    agentId: 'agent-order',
    task: `任务 ${runId}`,
    status: 'COMPLETED',
    startedAt,
    finishedAt: startedAt,
    isHistorical: true,
  };
}

describe('selectSessionRuns', () => {
  it('历史快照升序加载后新建 Run 前插：展示顺序仍按 startedAt，最新一轮在最后', () => {
    const oldest = run('run-oldest', '2026-12-01T09:00:01.000Z');
    const historicalNewer = run('run-historical-newer', '2026-12-01T09:00:02.000Z');
    const live = run('run-live', '2026-12-12T10:00:00.000Z');

    let state = createInitialState(sessionId);
    state = runtimeReducer(state, { type: 'RUNS_LOADED', runs: [oldest, historicalNewer] });
    // RUN_CREATED 会把新 Run 插到 id 数组头部，这是缺陷触发点。
    state = runtimeReducer(state, { type: 'RUN_CREATED', run: { ...live, status: 'RUNNING', isHistorical: false } });

    expect(state.runIdsBySession[sessionId]).toEqual(['run-live', 'run-oldest', 'run-historical-newer']);
    expect(selectSessionRuns(state, sessionId).map((item) => item.runId))
      .toEqual(['run-oldest', 'run-historical-newer', 'run-live']);
  });

  it('startedAt 相同保持原有插入顺序（稳定排序）', () => {
    const first = run('run-a', '2026-12-01T09:00:00.000Z');
    const second = run('run-b', '2026-12-01T09:00:00.000Z');

    let state = createInitialState(sessionId);
    state = runtimeReducer(state, { type: 'RUNS_LOADED', runs: [first, second] });

    expect(selectSessionRuns(state, sessionId).map((item) => item.runId)).toEqual(['run-a', 'run-b']);
  });
});
