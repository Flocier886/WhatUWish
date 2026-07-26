import { describe, expect, it } from 'vitest';
import { createLiveReplay, historySuccessReplay } from '@/mocks/runtime-fixtures';
import type { RunSummary } from '@/domain/runtime/types';
import { deriveRunPresentation } from './run-presentation';

describe('deriveRunPresentation', () => {
  it('merges ReAct, Summary, and completed result into one final-answer slot', () => {
    const presentation = deriveRunPresentation(historySuccessReplay.events, historySuccessReplay.run);

    expect(presentation.finalText).toBe(historySuccessReplay.run.summary);
    expect(presentation.finalEventId).toBeUndefined();
    expect(presentation.processCount).toBe(2);
    expect(presentation.phase).toBe('COMPLETED');
  });

  it('uses the latest model response as the only temporary final answer while running', () => {
    const run: RunSummary = {
      runId: 'run-live', sessionId: 'session-live', requestId: 'request-live', agentId: 'react-runtime',
      task: 'stream presentation test', status: 'RUNNING', startedAt: '2026-07-25T00:00:00Z',
    };
    const replay = createLiveReplay(run, false);
    const presentation = deriveRunPresentation(replay.events.slice(0, 4), run);

    expect(presentation.finalText).toContain('资料可用');
    expect(presentation.finalEventId).toBe('evt-run-live-4');
    expect(presentation.isStreaming).toBe(true);
    expect(presentation.activities).toHaveLength(1);
  });

  it('keeps a disclosure only for tool observations', () => {
    const run: RunSummary = {
      runId: 'run-detail', sessionId: 'session-detail', requestId: 'request-detail', agentId: 'react-runtime',
      task: 'activity detail test', status: 'COMPLETED', summary: 'complete',
    };
    const presentation = deriveRunPresentation(createLiveReplay(run, false).events, run);

    expect(presentation.activities.find((activity) => activity.kind === 'TOOL')?.detail).toBeTruthy();
    expect(presentation.activities.find((activity) => activity.kind === 'ARTIFACT')?.detail).toBeUndefined();
  });
});
