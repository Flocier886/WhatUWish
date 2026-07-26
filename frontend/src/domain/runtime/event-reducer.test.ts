import { describe, expect, it } from 'vitest';
import { createInitialState, runtimeReducer, sanitizeArtifact } from './event-reducer';
import type { RunSummary, RuntimeEvent } from './types';

const run: RunSummary = { runId: 'run-test', sessionId: 'session-test', requestId: 'request-test', agentId: 'agent-test', task: '测试任务', status: 'RUNNING' };
const makeEvent = (sequence: number, eventType: RuntimeEvent['eventType'], payload: RuntimeEvent['payload']): RuntimeEvent => ({ schemaVersion: 'v1', eventId: `event-${sequence}`, sequence, eventType, occurredAt: '2026-07-23T00:00:00Z', sessionId: run.sessionId, runId: run.runId, requestId: run.requestId, agentId: run.agentId, payload });

describe('runtimeReducer', () => {
  it('按 sequence 排序并按 eventId 去重', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    const later = makeEvent(2, 'LLM_RESPONSE', { llmInvocationId: 'llm-2', text: '第二个事件' });
    const earlier = makeEvent(1, 'RUN_STARTED', { status: 'RUNNING', task: run.task });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: later });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: earlier });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: earlier });
    expect(state.eventsByRunId[run.runId].map((item) => item.sequence)).toEqual([1, 2]);
  });

  it('终态后忽略新增的普通事件', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: makeEvent(1, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成' }) });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: makeEvent(2, 'LLM_RESPONSE', { llmInvocationId: 'late', text: '不应追加' }) });
    expect(state.runsById[run.runId].status).toBe('COMPLETED');
    expect(state.eventsByRunId[run.runId]).toHaveLength(1);
  });

  it('过滤 artifact 的路径和存储实现字段', () => {
    const artifact = sanitizeArtifact({ artifactId: 'artifact-1', reference: 'artifact:safe', name: '报告.md', artifactType: 'report', visibility: 'VISIBLE', storageRef: '/private/file', storageKey: 'private-key' } as never);
    expect(artifact).toMatchObject({ artifactId: 'artifact-1', reference: 'artifact:safe' });
    expect(artifact).not.toHaveProperty('storageRef');
    expect(artifact).not.toHaveProperty('storageKey');
  });
});
