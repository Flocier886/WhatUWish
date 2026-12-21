import { describe, expect, it } from 'vitest';
import { createInitialState, runtimeReducer, sanitizeArtifact } from './event-reducer';
import { selectSessionRuns } from './selectors';
import type { RunSummary, RuntimeEvent } from './types';

const run: RunSummary = { runId: 'run-test', sessionId: 'session-test', requestId: 'request-test', agentId: 'agent-test', task: '测试任务', status: 'RUNNING' };
const makeEvent = (sequence: number, eventType: RuntimeEvent['eventType'], payload: RuntimeEvent['payload']): RuntimeEvent => ({ schemaVersion: 'v1', eventId: `event-${sequence}`, sequence, eventType, occurredAt: '2026-07-23T00:00:00Z', sessionId: run.sessionId, runId: run.runId, requestId: run.requestId, agentId: run.agentId, payload });

describe('runtimeReducer', () => {
  it('RUN_DISCOVERED 只补缺失 Run，不改变选中轮或已有快照', () => {
    let state = runtimeReducer(createInitialState('session-test'), { type: 'RUN_DISCOVERED', run });
    expect(state.runsById[run.runId]).toEqual(run);
    expect(state.runIdsBySession[run.sessionId]).toEqual([run.runId]);
    expect(state.selectedRunId).toBeUndefined();

    state = runtimeReducer(state, { type: 'RUN_DISCOVERED', run: { ...run, task: '不应覆盖' } });
    expect(state.runsById[run.runId].task).toBe(run.task);
  });

  it('按 sequence 排序并按 eventId 去重', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    const later = makeEvent(2, 'LLM_RESPONSE', { llmInvocationId: 'llm-2', text: '第二个事件' });
    const earlier = makeEvent(1, 'RUN_STARTED', { status: 'RUNNING', task: run.task });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: later });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: earlier });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: earlier });
    expect(state.eventsByRunId[run.runId].map((item) => item.sequence)).toEqual([1, 2]);
  });

  it('RUN_CANCELLED 是独立终态：不写 error/summary，进入 IDLE 并忽略后续事件', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: makeEvent(1, 'RUN_CANCELLED', { status: 'CANCELLED', message: '用户已停止运行' }) });

    expect(state.runsById[run.runId]).toMatchObject({
      status: 'CANCELLED',
      finishedAt: '2026-07-23T00:00:00Z',
    });
    expect(state.runsById[run.runId].error).toBeUndefined();
    expect(state.runsById[run.runId].summary).toBeUndefined();
    expect(state.streamState).toBe('IDLE');

    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: makeEvent(2, 'LLM_RESPONSE', { llmInvocationId: 'late', text: '取消后到达' }) });
    expect(state.eventsByRunId[run.runId]).toHaveLength(1);
    expect(state.runsById[run.runId].status).toBe('CANCELLED');
  });

  it('取消时清除未持久化的 Report 草稿', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: makeEvent(1, 'REPORT_CONTENT_DELTA', {
      schemaVersion: 'report.content_delta.v1', toolInvocationId: 'report-1', toolName: 'report_tool', outputType: 'markdown', chunkIndex: 1, content: '草稿',
    }) });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: makeEvent(2, 'RUN_CANCELLED', { status: 'CANCELLED', message: '用户已停止运行' }) });

    expect(state.reportDraftsByToolInvocationId).toEqual({});
  });

  it('终态后忽略新增的普通事件', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: makeEvent(1, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成' }) });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: makeEvent(2, 'LLM_RESPONSE', { llmInvocationId: 'late', text: '不应追加' }) });
    expect(state.runsById[run.runId].status).toBe('COMPLETED');
    expect(state.eventsByRunId[run.runId]).toHaveLength(1);
  });

  it('过滤 artifact 的路径和存储实现字段', () => {
    const artifact = sanitizeArtifact({ artifactId: 'artifact-1', reference: 'artifact:safe', name: '报告.md', artifactType: 'report', visibility: 'VISIBLE', sourceStage: 'deep_search_tool', accessState: 'AVAILABLE', previewSupported: true, downloadSupported: true, preview: { kind: 'future-json', schemaVersion: 'v7', content: 'secret nested body', previewUrl: 'https://persistent.example/preview', storageRef: '/private/nested', path: 'C:\\private' }, storageRef: '/private/file', storageKey: 'private-key', downloadUrl: 'https://persistent.example/file', content: 'secret body' } as never, 'run-1');
    expect(artifact).toMatchObject({ artifactId: 'artifact-1', reference: 'artifact:safe', runId: 'run-1', sourceStage: 'deep_search_tool', accessState: 'AVAILABLE', previewSupported: true, downloadSupported: true, preview: { kind: 'future-json', schemaVersion: 'v7' } });
    expect(artifact).not.toHaveProperty('storageRef');
    expect(artifact).not.toHaveProperty('storageKey');
    expect(artifact).not.toHaveProperty('downloadUrl');
    expect(artifact).not.toHaveProperty('content');
    expect(artifact.preview).toEqual({ kind: 'future-json', schemaVersion: 'v7' });
    expect(artifact.preview).not.toHaveProperty('content');
    expect(artifact.preview).not.toHaveProperty('previewUrl');
    expect(artifact.preview).not.toHaveProperty('storageRef');
    expect(artifact.preview).not.toHaveProperty('path');
  });

  it('保留 ArtifactViewV1 白名单字段，并递归剔除敏感键', () => {
    const artifact = sanitizeArtifact({
      artifactId: 'artifact-view', reference: 'artifact:view', name: '报告.md', artifactType: 'report', visibility: 'VISIBLE',
      view: {
        schemaVersion: 'artifact.view.v1', artifactId: 'artifact-view', reference: 'artifact:view', name: '报告.md',
        artifactType: 'report', mimeType: 'text/markdown', size: 42, summary: '摘要', visibility: 'VISIBLE', primary: true,
        relativePath: 'reports/final.md',
        access: { state: 'AVAILABLE', missingReason: null, missingMessage: null, storageKey: 'secret' },
        preview: { kind: 'markdown', schemaVersion: 'v1', params: { page: 1, label: 'ok', nested: { path: '/x' }, storageKey: 'k' } },
        capabilities: { preview: true, download: true },
        provenance: { sourceType: 'tool', toolInvocationId: 'tool-1', stepNo: 2, stage: 'final', content: 'secret' },
        storageKey: 'private-key', downloadUrl: 'https://persistent.example/file', path: '/private',
      },
    } as never, 'run-1');

    expect(artifact.view).toMatchObject({
      artifactId: 'artifact-view',
      name: '报告.md',
      primary: true,
      relativePath: 'reports/final.md',
      access: { state: 'AVAILABLE', missingReason: null, missingMessage: null },
      preview: { kind: 'markdown', schemaVersion: 'v1', params: { page: 1, label: 'ok' } },
      capabilities: { preview: true, download: true },
      provenance: { sourceType: 'tool', toolInvocationId: 'tool-1', stepNo: 2, stage: 'final' },
    });
    expect(artifact.view).not.toHaveProperty('storageKey');
    expect(artifact.view).not.toHaveProperty('downloadUrl');
    expect(artifact.view).not.toHaveProperty('path');
    expect(artifact.view).not.toHaveProperty('content');
  });

  it('丢弃结构无效的 view，不影响扁平字段', () => {
    const artifact = sanitizeArtifact({
      artifactId: 'artifact-1', reference: 'artifact:safe', name: '报告.md', artifactType: 'report', visibility: 'VISIBLE',
      view: { artifactId: 'artifact-1', name: '报告.md', access: { state: 'UNKNOWN' } },
    } as never, 'run-1');

    expect(artifact.view).toBeUndefined();
    expect(artifact).toMatchObject({ artifactId: 'artifact-1', reference: 'artifact:safe' });
  });

  it('丢弃结构无效的 preview descriptor', () => {
    expect(sanitizeArtifact({ artifactId: 'artifact-1', preview: { kind: 'markdown', schemaVersion: '../v1' } } as never).preview).toBeUndefined();
    expect(sanitizeArtifact({ artifactId: 'artifact-1', preview: { kind: 'markdown' } } as never).preview).toBeUndefined();
    expect(sanitizeArtifact({ artifactId: 'artifact-1', preview: 'markdown/v1' } as never).preview).toBeUndefined();
  });

  it('T-134：保留 view.createdAt 字符串，非字符串或超长值丢弃', () => {
    const baseView = {
      artifactId: 'artifact-time', reference: 'artifact:time', name: '报告.md', artifactType: 'report',
      visibility: 'VISIBLE', access: { state: 'AVAILABLE' }, preview: { kind: 'markdown', schemaVersion: 'v1' },
    };
    const payload = (view: unknown) => ({
      artifactId: 'artifact-time', reference: 'artifact:time', name: '报告.md', artifactType: 'report',
      visibility: 'VISIBLE', accessState: 'AVAILABLE', previewSupported: true, downloadSupported: true,
      view,
    });

    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    state = runtimeReducer(state, {
      type: 'EVENT_RECEIVED',
      event: makeEvent(1, 'ARTIFACT_CREATED', payload({ ...baseView, createdAt: '2026-12-12T10:00:00Z' }) as never),
    });
    const stored = state.artifactsById['artifact-time'];
    expect((stored.view as { createdAt?: string } | undefined)?.createdAt).toBe('2026-12-12T10:00:00Z');
    expect(stored).toMatchObject({
      artifactId: 'artifact-time',
      reference: 'artifact:time',
      name: '报告.md',
      artifactType: 'report',
      visibility: 'VISIBLE',
      accessState: 'AVAILABLE',
    });
    expect(stored.view).toMatchObject({
      artifactId: 'artifact-time',
      name: '报告.md',
      access: { state: 'AVAILABLE' },
      preview: { kind: 'markdown', schemaVersion: 'v1' },
    });

    const invalidValues: unknown[] = [123, { iso: '2026-12-12T10:00:00Z' }, ['2026-12-12'], 'x'.repeat(65)];
    invalidValues.forEach((createdAt) => {
      const artifact = sanitizeArtifact(payload({ ...baseView, createdAt }) as never, 'run-1');
      expect((artifact.view as { createdAt?: string } | undefined)?.createdAt).toBeUndefined();
      expect(artifact.view).toMatchObject({ artifactId: 'artifact-time', name: '报告.md', access: { state: 'AVAILABLE' } });
    });
  });

  it('T-166：只转发受控的 previewUnavailable，非法值不进入视图', () => {
    const baseView = {
      artifactId: 'artifact-oversize', name: 'oversize.mp3', artifactType: 'file',
      visibility: 'VISIBLE', access: { state: 'AVAILABLE' },
      preview: null, capabilities: { preview: false, download: true },
    };
    const valid = sanitizeArtifact({
      artifactId: 'artifact-oversize', name: 'oversize.mp3', visibility: 'VISIBLE',
      view: { ...baseView, previewUnavailable: { reason: 'OVERSIZE', size: 34603018, limit: 33554432 } },
    } as never, 'run-1');
    expect(valid.view).toMatchObject({
      previewUnavailable: { reason: 'OVERSIZE', size: 34603018, limit: 33554432 },
    });

    const invalid: unknown[] = [
      { reason: 'OTHER', size: 100, limit: 50 },
      { reason: 'OVERSIZE', size: 0, limit: 50 },
      { reason: 'OVERSIZE', size: 100, limit: -1 },
      { reason: 'OVERSIZE', size: Number.POSITIVE_INFINITY, limit: 50 },
      { reason: 'OVERSIZE', size: 100, limit: '50' },
    ];
    invalid.forEach((previewUnavailable) => {
      const artifact = sanitizeArtifact({
        artifactId: 'artifact-oversize', name: 'oversize.mp3', visibility: 'VISIBLE',
        view: { ...baseView, previewUnavailable },
      } as never, 'run-1');
      expect(artifact.view).not.toHaveProperty('previewUnavailable');
    });
  });

  it('按持久化 runtimeEventId 对同一 Rich Progress 去重', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    const progress = makeEvent(1, 'TOOL_PROGRESS', {
      runtimeEventId: 'runtime-fact-1',
      toolInvocationId: 'tool-1',
      toolName: 'deep_search_tool',
      stage: 'search_completed',
      status: 'completed',
      message: '已获得候选来源',
      presentationKind: 'deep_search.search_results.v1',
      presentationSchemaVersion: '1',
      presentationData: { sources: [] },
    });
    progress.eventId = 'runtime-fact-1';

    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: progress });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: { ...progress, sequence: 2 } });

    expect(state.eventsByRunId[run.runId]).toHaveLength(1);
    expect(state.eventsByRunId[run.runId][0].eventId).toBe('runtime-fact-1');
  });

  it('保留 Image Runtime 阶段事实但不把图片正文、上游 URL、prompt 或 locator 写入 Artifact 状态', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    const image = makeEvent(1, 'ARTIFACT_CREATED', {
      artifactId: 'image-1', reference: 'artifact:image-1', name: 'generated.png', artifactType: 'image',
      mimeType: 'image/png', visibility: 'VISIBLE', accessState: 'AVAILABLE', previewSupported: true,
      downloadSupported: true, preview: { kind: 'image', schemaVersion: 'v1' },
      prompt: 'secret prompt', storageKey: 'private/key', storageRef: 'private/ref', url: 'https://upstream.example/image',
      base64: 'data:image/png;base64,secret', content: 'image bytes',
    } as never);
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: image });

    const stored = state.artifactsById['image-1'];
    expect(stored.preview).toEqual({ kind: 'image', schemaVersion: 'v1' });
    expect(JSON.stringify(stored)).not.toContain('secret prompt');
    expect(JSON.stringify(stored)).not.toContain('private/key');
    expect(JSON.stringify(stored)).not.toContain('upstream.example');
    expect(JSON.stringify(stored)).not.toContain('base64');
  });

  it('安全接收 TOOL_STARTED 并丢弃扩展字段', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    const started = makeEvent(1, 'TOOL_STARTED', {
      toolInvocationId: ' tool-1 ',
      toolName: ' skill_view ',
      status: 'RUNNING',
      association: 'PERSISTED',
      argumentsSummary: ' path=/workspace/report.md ',
      storageKey: 'private/object',
      requestPayload: { secret: 'must-not-survive' },
    } as never);

    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: started });

    expect(state.eventsByRunId[run.runId][0].payload).toEqual({
      toolInvocationId: 'tool-1',
      toolName: 'skill_view',
      status: 'RUNNING',
      association: 'PERSISTED',
      argumentsSummary: 'path=/workspace/report.md',
    });
    expect(JSON.stringify(state.eventsByRunId[run.runId][0])).not.toContain('must-not-survive');
    expect(JSON.stringify(state.eventsByRunId[run.runId][0])).not.toContain('private/object');
  });

  it('拒绝结构无效的 TOOL_STARTED 并标记数据不完整', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    state = runtimeReducer(state, {
      type: 'EVENT_RECEIVED',
      event: makeEvent(1, 'TOOL_STARTED', { toolInvocationId: 'tool-1', toolName: 'skill_view', status: 'SUCCEEDED' } as never),
    });

    expect(state.eventsByRunId[run.runId]).toEqual([]);
    expect(state.runsById[run.runId].dataIncomplete).toBe(true);
    expect(state.issues.at(-1)?.message).toContain('工具开始事件');
  });

  it('仅在 Live 中按工具调用归并 Report 草稿，并在终态或回放时清除', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    const chunk = (sequence: number, chunkIndex: number, content: string) => makeEvent(sequence, 'REPORT_CONTENT_DELTA', {
      schemaVersion: 'report.content_delta.v1', toolInvocationId: 'report-1', toolName: 'report_tool', outputType: 'html', chunkIndex, content,
    });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: chunk(1, 1, '<h1>') });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: chunk(2, 1, '重复') });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: chunk(3, 2, '报告</h1>') });

    expect(state.reportDraftsByToolInvocationId['report-1']).toMatchObject({ outputType: 'html', lastChunkIndex: 2, content: '<h1>报告</h1>' });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: makeEvent(4, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成' }) });
    expect(state.reportDraftsByToolInvocationId).toEqual({});

    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: chunk(5, 3, '终态后不可见') });
    state = runtimeReducer(state, { type: 'REPLAY_LOADED', run: { ...run, status: 'COMPLETED' }, events: [] });
    expect(state.reportDraftsByToolInvocationId).toEqual({});
  });

  it('本页面创建的 Run 经 replay/列表对齐后仍不带“回放 · 只读”身份', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    expect(state.runsById[run.runId].isHistorical).toBe(false);

    state = runtimeReducer(state, { type: 'REPLAY_LOADED', run: { ...run, status: 'COMPLETED', isHistorical: true }, events: [] });
    expect(state.runsById[run.runId].isHistorical).toBe(false);

    state = runtimeReducer(state, { type: 'RUNS_LOADED', runs: [{ ...run, status: 'COMPLETED', isHistorical: true }] });
    expect(state.runsById[run.runId].isHistorical).toBe(false);

    // 新页面只从 replay 恢复时，仍必须是历史回放。
    const restored = runtimeReducer(createInitialState(), { type: 'REPLAY_LOADED', run: { ...run, status: 'COMPLETED', isHistorical: true }, events: [] });
    expect(restored.runsById[run.runId].isHistorical).toBe(true);
  });

  it('回放缺少终态事件时以 Run 摘要终态为准，避免等待态被误显示为 RUNNING', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    state = runtimeReducer(state, { type: 'REPLAY_LOADED', run: { ...run, status: 'WAITING_USER_INPUT' }, events: [] });

    expect(state.runsById[run.runId].status).toBe('WAITING_USER_INPUT');
    expect(state.streamState).toBe('IDLE');
  });

  it('RUNS_LOADED 快照缺少 summary 时保留已持久化的 COMPLETED 摘要', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: makeEvent(1, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '已完成：生成报告' }) });
    state = runtimeReducer(state, { type: 'RUNS_LOADED', runs: [{ ...run, status: 'COMPLETED' }] });

    expect(state.runsById[run.runId]).toMatchObject({ status: 'COMPLETED', summary: '已完成：生成报告' });
  });

  it('REPLAY_LOADED 缺少终态事件且快照无 summary 时保留已持久化的 COMPLETED 摘要', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: makeEvent(1, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '已完成：生成报告' }) });
    state = runtimeReducer(state, { type: 'REPLAY_LOADED', run: { ...run, status: 'COMPLETED' }, events: [] });

    expect(state.runsById[run.runId]).toMatchObject({
      status: 'COMPLETED',
      summary: '已完成：生成报告',
      finishedAt: '2026-07-23T00:00:00Z',
    });
    expect(state.streamState).toBe('IDLE');
  });

  it('REPLAY_LOADED 缺少 RUN_FAILED 终态事件时用 run.error.message 回退摘要', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    const message = '已达到本次运行步数上限，任务尚未完成。已完成的结果已保留。';
    state = runtimeReducer(state, {
      type: 'REPLAY_LOADED',
      run: { ...run, status: 'FAILED', error: { code: 'MAX_STEPS_REACHED', message } },
      events: [makeEvent(1, 'RUN_STARTED', { status: 'RUNNING', task: run.task })],
    });

    expect(state.runsById[run.runId]).toMatchObject({
      status: 'FAILED',
      summary: message,
      error: { code: 'MAX_STEPS_REACHED', message },
    });
    expect(state.runsById[run.runId].finishedAt).toBeUndefined();
    expect(state.streamState).toBe('IDLE');
  });

  it('非终态 REPLAY_LOADED 不误显示旧 COMPLETED 摘要', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: makeEvent(1, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '旧摘要' }) });
    state = runtimeReducer(state, { type: 'REPLAY_LOADED', run: { ...run, status: 'RUNNING' }, events: [] });

    expect(state.runsById[run.runId].status).toBe('RUNNING');
    expect(state.runsById[run.runId].summary).toBeUndefined();
    expect(state.runsById[run.runId].finishedAt).toBeUndefined();
  });

  it('REPLAY_FALLBACK 下的非终态 replay 轮询保持回退状态，不被事件重置为 STREAMING', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    state = runtimeReducer(state, { type: 'STREAM_STATE_CHANGED', state: 'REPLAY_FALLBACK', message: '实时连接不可用' });
    state = runtimeReducer(state, {
      type: 'REPLAY_LOADED',
      run: { ...run, status: 'RUNNING' },
      events: [makeEvent(1, 'RUN_STARTED', { status: 'RUNNING', task: run.task })],
    });

    expect(state.streamState).toBe('REPLAY_FALLBACK');
    expect(state.runsById[run.runId].status).toBe('RUNNING');
  });

  it('REPLAY_FALLBACK 下 replay 事件带终态时转为 IDLE', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    state = runtimeReducer(state, { type: 'STREAM_STATE_CHANGED', state: 'REPLAY_FALLBACK', message: '实时连接不可用' });
    state = runtimeReducer(state, {
      type: 'REPLAY_LOADED',
      run: { ...run, status: 'RUNNING' },
      events: [makeEvent(1, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成' })],
    });

    expect(state.streamState).toBe('IDLE');
    expect(state.runsById[run.runId].status).toBe('COMPLETED');
  });

  it('非回退状态的 REPLAY_LOADED 不会被强行改成 REPLAY_FALLBACK', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    state = runtimeReducer(state, {
      type: 'REPLAY_LOADED',
      run: { ...run, status: 'RUNNING' },
      events: [makeEvent(1, 'RUN_STARTED', { status: 'RUNNING', task: run.task })],
    });

    expect(state.streamState).toBe('STREAMING');
    expect(state.streamState).not.toBe('REPLAY_FALLBACK');
  });

  it('RECONNECTING 下的非终态 replay 轮询保持重连状态，不被事件重置为 STREAMING', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    state = runtimeReducer(state, { type: 'STREAM_STATE_CHANGED', state: 'RECONNECTING', message: '连接中断' });
    state = runtimeReducer(state, {
      type: 'REPLAY_LOADED',
      run: { ...run, status: 'RUNNING' },
      events: [makeEvent(1, 'RUN_STARTED', { status: 'RUNNING', task: run.task })],
    });

    expect(state.streamState).toBe('RECONNECTING');
    expect(state.runsById[run.runId].status).toBe('RUNNING');
  });

  it('RECONNECTING 下 replay 事件带终态时转为 IDLE', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    state = runtimeReducer(state, { type: 'STREAM_STATE_CHANGED', state: 'RECONNECTING', message: '连接中断' });
    state = runtimeReducer(state, {
      type: 'REPLAY_LOADED',
      run: { ...run, status: 'RUNNING' },
      events: [makeEvent(1, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成' })],
    });

    expect(state.streamState).toBe('IDLE');
    expect(state.runsById[run.runId].status).toBe('COMPLETED');
  });

  it('非重连/非回退状态的 REPLAY_LOADED 不会被强行改成 RECONNECTING', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    state = runtimeReducer(state, {
      type: 'REPLAY_LOADED',
      run: { ...run, status: 'RUNNING' },
      events: [makeEvent(1, 'RUN_STARTED', { status: 'RUNNING', task: run.task })],
    });

    expect(state.streamState).toBe('STREAMING');
    expect(state.streamState).not.toBe('RECONNECTING');
    expect(state.streamState).not.toBe('REPLAY_FALLBACK');
  });

  it('断线时丢弃未持久化的 Report 草稿', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: makeEvent(1, 'REPORT_CONTENT_DELTA', {
      schemaVersion: 'report.content_delta.v1', toolInvocationId: 'report-1', toolName: 'report_tool', outputType: 'markdown', chunkIndex: 1, content: '草稿',
    }) });

    state = runtimeReducer(state, { type: 'STREAM_STATE_CHANGED', state: 'ERROR', message: '连接中断' });

    expect(state.reportDraftsByToolInvocationId).toEqual({});
  });
});

describe('T-11 LLM live stream drafts', () => {
  const liveRun: RunSummary = { ...run, status: 'RUNNING' };
  const setup = () => runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run: liveRun });
  const delta = (
    sequence: number,
    chunkIndex: number,
    text: string,
    channel: 'content' | 'reasoning' = 'content',
    llmInvocationId = 'llm-stream-1',
  ) => makeEvent(sequence, 'LLM_STREAM_DELTA', {
    schemaVersion: 'llm.stream_delta.v1',
    llmInvocationId,
    stepNo: 2,
    scene: channel === 'content' ? 'react_tool_ask' : 'llm_reasoning',
    channel,
    chunkIndex,
    text,
  });
  const finalResponse = (sequence: number, text: string, llmInvocationId = 'llm-stream-1') =>
    makeEvent(sequence, 'LLM_RESPONSE', { llmInvocationId, stepNo: 2, scene: 'react_tool_ask', text });
  const finalReasoning = (sequence: number, text: string, llmInvocationId = 'llm-stream-1') =>
    makeEvent(sequence, 'LLM_REASONING', { llmInvocationId, stepNo: 2, scene: 'llm_reasoning', text });
  const receive = (
    state: ReturnType<typeof createInitialState>,
    event: RuntimeEvent,
    allowLlmBaseline = false,
  ) => runtimeReducer(state, { type: 'EVENT_RECEIVED', event, allowLlmBaseline });

  it('空白 delta 原样追加，不 trim、不跳过', () => {
    let state = setup();
    state = receive(state, delta(1, 1, ' '));
    state = receive(state, delta(2, 2, '\n'));
    state = receive(state, delta(3, 3, '\t'));
    state = receive(state, delta(4, 4, 'A  B'));

    const draft = state.llmDraftsByInvocationId['llm-stream-1'];
    expect(draft.content).toBe(' \n\tA  B');
    expect(draft.lastChunkIndex.content).toBe(4);
  });

  it('重复与回退 chunkIndex 静默丢弃', () => {
    let state = setup();
    state = receive(state, delta(1, 1, 'A'));
    state = receive(state, delta(2, 3, 'C'));
    state = receive(state, delta(3, 2, 'B'));
    state = receive(state, delta(4, 2, '重复'));
    state = receive(state, delta(5, 1, '回退'));

    expect(state.llmDraftsByInvocationId['llm-stream-1'].content).toBe('ABC');
    expect(state.issues).toEqual([]);
  });

  it('乱序分片按 chunkIndex 缓冲后再按序合并', () => {
    let state = setup();
    state = receive(state, delta(1, 3, 'C'));
    expect(state.llmDraftsByInvocationId['llm-stream-1'].content).toBe('');

    state = receive(state, delta(2, 1, 'A'));
    expect(state.llmDraftsByInvocationId['llm-stream-1'].content).toBe('A');

    state = receive(state, delta(3, 2, 'B'));
    expect(state.llmDraftsByInvocationId['llm-stream-1'].content).toBe('ABC');
    expect(state.llmDraftsByInvocationId['llm-stream-1'].lastChunkIndex.content).toBe(3);
  });

  it('最终 LLM_RESPONSE 清理草稿并标记 final，迟到 delta 不重建', () => {
    let state = setup();
    state = receive(state, delta(1, 1, '草稿'));
    state = receive(state, finalResponse(2, '权威全文'));

    expect(state.llmDraftsByInvocationId['llm-stream-1']).toBeUndefined();
    expect(state.llmFinalChannelsByInvocationId['llm-stream-1']).toMatchObject({ runId: liveRun.runId, content: true });

    state = receive(state, delta(3, 2, '迟到'));
    expect(state.llmDraftsByInvocationId['llm-stream-1']).toBeUndefined();
    expect(state.eventsByRunId[liveRun.runId].some((event) => event.eventType === 'LLM_STREAM_DELTA')).toBe(false);
  });

  it('最终事件正文为空时删除草稿，不保留最后一个 token', () => {
    let state = setup();
    state = receive(state, delta(1, 1, '草稿'));
    state = receive(state, finalResponse(2, ''));

    expect(state.llmDraftsByInvocationId['llm-stream-1']).toBeUndefined();
    expect(state.llmFinalChannelsByInvocationId['llm-stream-1'].content).toBe(true);
  });

  it('一个 channel 终态后保留另一 channel 草稿', () => {
    let state = setup();
    state = receive(state, delta(1, 1, '正文草稿'));
    state = receive(state, delta(2, 1, '思考草稿', 'reasoning'));
    state = receive(state, finalResponse(3, '权威正文'));

    expect(state.llmDraftsByInvocationId['llm-stream-1']).toMatchObject({ content: '', reasoning: '思考草稿' });
    state = receive(state, finalReasoning(4, '权威思考'));
    expect(state.llmDraftsByInvocationId['llm-stream-1']).toBeUndefined();
  });

  it('LLM_REASONING 替换 reasoning 草稿并阻止迟到 reasoning delta', () => {
    let state = setup();
    state = receive(state, delta(1, 1, '思考中', 'reasoning'));
    state = receive(state, finalReasoning(2, '最终思考'));

    expect(state.llmDraftsByInvocationId['llm-stream-1']).toBeUndefined();
    state = receive(state, delta(3, 2, '迟到思考', 'reasoning'));
    expect(state.llmDraftsByInvocationId['llm-stream-1']).toBeUndefined();
  });

  it('RUN_COMPLETED 清理草稿不归档；RUN_FAILED/CANCELLED 归档已收部分并停止增长', () => {
    let completed = setup();
    completed = receive(completed, delta(1, 1, '未完成草稿'));
    completed = receive(completed, makeEvent(2, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成' }));
    expect(completed.llmDraftsByInvocationId).toEqual({});
    expect(completed.llmArchivedDraftsByRunId[liveRun.runId]).toBeUndefined();

    let failed = setup();
    failed = receive(failed, delta(1, 1, '失败前部分'));
    failed = receive(failed, makeEvent(2, 'RUN_FAILED', { status: 'FAILED', errorMessage: '失败' }));
    expect(failed.llmDraftsByInvocationId).toEqual({});
    expect(failed.llmArchivedDraftsByRunId[liveRun.runId][0].content).toBe('失败前部分');
    failed = receive(failed, delta(3, 2, '终态后迟到'));
    expect(failed.llmDraftsByInvocationId).toEqual({});

    let cancelled = setup();
    cancelled = receive(cancelled, delta(1, 1, '停止前部分'));
    cancelled = receive(cancelled, makeEvent(2, 'RUN_CANCELLED', { status: 'CANCELLED', message: '已停止' }));
    expect(cancelled.llmArchivedDraftsByRunId[liveRun.runId][0].content).toBe('停止前部分');
  });

  it('未知 payload schemaVersion 拒绝并记录，不进入 reducer', () => {
    let state = setup();
    state = receive(state, makeEvent(1, 'LLM_STREAM_DELTA', {
      schemaVersion: 'llm.stream_delta.v2', llmInvocationId: 'llm-stream-1', channel: 'content', chunkIndex: 1, text: '未来版本',
    } as never));

    expect(state.llmDraftsByInvocationId).toEqual({});
    expect(state.eventsByRunId[liveRun.runId]).toEqual([]);
    expect(state.issues.at(-1)?.message).toContain('未知版本的 LLM 流式增量');
    expect(state.runsById[liveRun.runId].dataIncomplete).toBeUndefined();
  });

  it('scene 按 channel 派生，始终是 react_tool_ask / llm_reasoning', () => {
    let state = setup();
    state = receive(state, delta(1, 1, '正文', 'content', 'llm-content'));
    state = receive(state, delta(2, 1, '思考', 'reasoning', 'llm-reasoning'));

    expect(state.llmDraftsByInvocationId['llm-content'].scene).toBe('react_tool_ask');
    expect(state.llmDraftsByInvocationId['llm-reasoning'].scene).toBe('llm_reasoning');
  });

  it('delta 不写入 eventsByRunId，因此不会进入 timeline / replay 投影', () => {
    let state = setup();
    state = receive(state, delta(1, 1, '只用于草稿'));

    expect(state.eventsByRunId[liveRun.runId]).toEqual([]);
    expect(state.llmDraftsByInvocationId['llm-stream-1'].content).toBe('只用于草稿');
  });

  it('工具执行期间同 invocation 的 content delta 丢弃并记录协议问题', () => {
    let state = setup();
    state = receive(state, makeEvent(1, 'TOOL_STARTED', {
      toolInvocationId: 'tool-1', parentLlmInvocationId: 'llm-stream-1', toolName: 'web_search', status: 'RUNNING',
    }));
    state = receive(state, delta(2, 1, '不应出现'));

    expect(state.llmDraftsByInvocationId['llm-stream-1']).toBeUndefined();
    expect(state.issues.at(-1)?.message).toContain('工具执行期间');

    state = receive(state, makeEvent(3, 'TOOL_RESULT', {
      toolInvocationId: 'tool-1', parentLlmInvocationId: 'llm-stream-1', toolName: 'web_search', status: 'SUCCEEDED', observation: 'ok',
    }));
    state = receive(state, delta(4, 1, '工具后恢复'));
    expect(state.llmDraftsByInvocationId['llm-stream-1'].content).toBe('工具后恢复');
  });

  it('断线/重连清理过期草稿，不归档', () => {
    let state = setup();
    state = receive(state, delta(1, 1, '断线前部分'));
    state = runtimeReducer(state, { type: 'STREAM_STATE_CHANGED', state: 'RECONNECTING', message: '连接中断' });

    expect(state.llmDraftsByInvocationId).toEqual({});
    expect(state.llmArchivedDraftsByRunId[liveRun.runId]).toBeUndefined();
  });

  it('空串与超过单条上限的文本被拒绝并标记协议问题', () => {
    let state = setup();
    state = receive(state, delta(1, 1, ''));
    expect(state.llmDraftsByInvocationId).toEqual({});
    expect(state.runsById[liveRun.runId].dataIncomplete).toBe(true);

    state = setup();
    state = receive(state, delta(1, 1, 'x'.repeat(2001)));
    expect(state.llmDraftsByInvocationId).toEqual({});
  });

  it('T-13：续接连接的首个 chunkIndex>1 建立新基线，不永久 pending、不补假前缀', () => {
    let state = setup();
    state = receive(state, delta(1, 3, 'C'), true);

    expect(state.llmDraftsByInvocationId['llm-stream-1'].content).toBe('C');
    expect(state.llmDraftsByInvocationId['llm-stream-1'].lastChunkIndex.content).toBe(3);
    expect(state.llmPendingChunksByInvocationId['llm-stream-1']).toBeUndefined();

    state = receive(state, delta(2, 4, 'D'));
    expect(state.llmDraftsByInvocationId['llm-stream-1'].content).toBe('CD');
    // 缺失的 1/2 不补假文本，也不回填。
    expect(state.llmDraftsByInvocationId['llm-stream-1'].content).not.toContain('AB');
  });

  it('T-13：reasoning 先建草稿后，content 首帧 chunkIndex>1 仍建立基线', () => {
    let state = setup();
    // reasoning chunk 1 先创建同一 invocation 的草稿。
    state = receive(state, delta(1, 1, 'R', 'reasoning'), true);
    // content 首帧是 chunk 3；不能因 invocation 已有草稿而进入 pending。
    state = receive(state, delta(2, 3, 'C'), true);

    expect(state.llmDraftsByInvocationId['llm-stream-1'].reasoning).toBe('R');
    expect(state.llmDraftsByInvocationId['llm-stream-1'].content).toBe('C');
    expect(state.llmDraftsByInvocationId['llm-stream-1'].lastChunkIndex.content).toBe(3);
    expect(state.llmPendingChunksByInvocationId['llm-stream-1']).toBeUndefined();

    state = receive(state, delta(3, 4, 'D'), true);
    expect(state.llmDraftsByInvocationId['llm-stream-1'].content).toBe('CD');
  });

  it('T-13：content 先建草稿后，reasoning 首帧 chunkIndex>1 仍建立基线', () => {
    let state = setup();
    state = receive(state, delta(1, 1, 'A'), true);
    state = receive(state, delta(2, 3, 'R', 'reasoning'), true);

    expect(state.llmDraftsByInvocationId['llm-stream-1'].content).toBe('A');
    expect(state.llmDraftsByInvocationId['llm-stream-1'].reasoning).toBe('R');
    expect(state.llmDraftsByInvocationId['llm-stream-1'].lastChunkIndex.reasoning).toBe(3);
    expect(state.llmPendingChunksByInvocationId['llm-stream-1']).toBeUndefined();

    state = receive(state, delta(3, 4, 'S', 'reasoning'), true);
    expect(state.llmDraftsByInvocationId['llm-stream-1'].reasoning).toBe('RS');
  });

  it('T-13：未携带 allowLlmBaseline 时各 channel 首个高 chunkIndex 仍按 T-11 缓冲', () => {
    let state = setup();
    state = receive(state, delta(1, 3, 'C'));
    state = receive(state, delta(2, 3, 'R', 'reasoning'));

    expect(state.llmDraftsByInvocationId['llm-stream-1'].content).toBe('');
    expect(state.llmDraftsByInvocationId['llm-stream-1'].reasoning).toBe('');
    expect(state.llmPendingChunksByInvocationId['llm-stream-1'].content[3]).toBe('C');
    expect(state.llmPendingChunksByInvocationId['llm-stream-1'].reasoning[3]).toBe('R');
  });

  it('S2b：CONTEXT_USAGE 取最后一次实测，maxTokens 未配置保持 null', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: makeEvent(1, 'CONTEXT_USAGE', {
      promptTokens: 100, completionTokens: 10, maxTokens: 1000, used: 100, source: 'measured', cacheStatus: 'REPORTED',
    }) });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: makeEvent(2, 'CONTEXT_USAGE', {
      promptTokens: 6400, completionTokens: null, maxTokens: null, used: 6400, source: 'measured', cacheStatus: 'NOT_SUPPORTED',
    }) });
    expect(state.runsById[run.runId].contextUsage).toMatchObject({
      used: 6400, maxTokens: null, cacheStatus: 'NOT_SUPPORTED',
    });
    expect(state.runsById[run.runId].status).toBe('RUNNING');
  });

  it('S2b：LLM_RETRY 是瞬态，模型结果到达后清除，迟到重试不覆盖结果', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: makeEvent(1, 'LLM_RETRY', {
      attempt: 2, maxAttempts: 3, delayMs: 1500, errorCode: 'RATE_LIMITED', model: 'm',
    }) });
    expect(state.runsById[run.runId].llmRetry).toMatchObject({ attempt: 2, delayMs: 1500 });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: makeEvent(2, 'LLM_RESPONSE', { llmInvocationId: 'llm-1', text: '完成' }) });
    expect(state.runsById[run.runId].llmRetry).toBeNull();

    // 迟到重试（sequence 1）在模型结果（sequence 2）之后到达：不得把界面改回重试中。
    let late = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    late = runtimeReducer(late, { type: 'EVENT_RECEIVED', event: makeEvent(2, 'LLM_RESPONSE', { llmInvocationId: 'llm-2', text: '完成' }) });
    late = runtimeReducer(late, { type: 'EVENT_RECEIVED', event: makeEvent(1, 'LLM_RETRY', {
      attempt: 3, maxAttempts: 3, delayMs: 500, errorCode: 'RATE_LIMITED', model: 'm',
    }) });
    expect(late.runsById[run.runId].llmRetry).toBeUndefined();
  });

  it('S2b：LLM_FAILED 进入事件列表，不改变 Run 终态，刷新后仍可投影', () => {
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: makeEvent(1, 'LLM_RETRY', {
      attempt: 2, maxAttempts: 3, delayMs: 500, errorCode: 'RATE_LIMITED', model: 'm',
    }) });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: makeEvent(2, 'LLM_FAILED', {
      llmInvocationId: 'llm-failed-1', stepNo: 2, model: 'gpt-x', scene: 'react_tool_ask', status: 'FAILED',
      errorCode: 'UPSTREAM_TIMEOUT', errorMessage: '上游超时', latencyMs: 1200,
    }) });
    expect(state.runsById[run.runId].status).toBe('RUNNING');
    expect(state.runsById[run.runId].llmRetry).toBeNull();
    expect(state.eventsByRunId[run.runId].map((event) => event.eventType)).toEqual(['LLM_RETRY', 'LLM_FAILED']);
  });

  describe('T-20261212-137 RUN_SUPERSEDED', () => {
    const oldRun: RunSummary = {
      ...run, runId: 'run-old', task: '旧轮问题', status: 'COMPLETED',
      startedAt: '2026-12-12T09:00:00Z', finishedAt: '2026-12-12T09:01:00Z', summary: '旧回答',
    };
    const newRun: RunSummary = {
      ...run, runId: 'run-new', task: '', status: 'RUNNING', startedAt: '2026-12-12T09:02:00Z',
    };
    const eventFor = (
      envelope: RunSummary, sequence: number, eventType: RuntimeEvent['eventType'], payload: RuntimeEvent['payload'],
    ): RuntimeEvent => ({
      schemaVersion: 'v1', eventId: `${envelope.runId}-event-${sequence}`, sequence, eventType,
      occurredAt: '2026-12-12T09:02:01Z', sessionId: envelope.sessionId, runId: envelope.runId,
      requestId: envelope.requestId, agentId: envelope.agentId, payload,
    });
    const seed = () => {
      let state = runtimeReducer(createInitialState(), { type: 'RUNS_LOADED', runs: [oldRun] });
      state = runtimeReducer(state, { type: 'RUN_CREATED', run: newRun });
      return state;
    };

    it('隐藏 payload.runId 指向的旧轮，而不是信封 runId（EDIT/REGENERATE 新 Run 流）', () => {
      let state = seed();
      const streamStateBefore = state.streamState;
      state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: eventFor(newRun, 1, 'RUN_SUPERSEDED', {
        runId: 'run-old', supersededByRunId: 'run-new', mode: 'EDIT', supersededAt: '2026-12-12T09:02:01Z',
      }) });
      expect(state.runsById['run-old']).toMatchObject({
        isSuperseded: true, supersedeMode: 'EDIT', supersededByRunId: 'run-new',
      });
      expect(state.runsById['run-new'].isSuperseded).toBeUndefined();
      // 信封新 Run 仍在运行；RUN_SUPERSEDED 不得被当作终态，也不得改连接状态。
      expect(state.runsById['run-new'].status).toBe('RUNNING');
      expect(state.streamState).toBe(streamStateBefore);
      expect(selectSessionRuns(state, run.sessionId).map((item) => item.runId)).toEqual(['run-new']);
    });

    it('缺失 payload.runId / 未知 mode 不崩溃；未知 mode 仍只隐藏旧轮', () => {
      let state = seed();
      state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: eventFor(newRun, 1, 'RUN_SUPERSEDED', {
        runId: undefined, mode: undefined,
      } as never) });
      expect(state.runsById['run-old'].isSuperseded).toBeUndefined();

      state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: eventFor(newRun, 2, 'RUN_SUPERSEDED', {
        runId: 'run-old', supersededByRunId: 'run-new', mode: 'FUTURE_MODE', unknownField: { nested: true },
      } as never) });
      expect(state.runsById['run-old'].isSuperseded).toBe(true);
      expect(state.runsById['run-old'].supersedeMode).toBeUndefined();
      expect(state.issues).toHaveLength(0);
    });

    it('REVERT 回放信封就是被回退 Run 自身：即使已终态也隐藏，不关闭/不改状态机', () => {
      const state = runtimeReducer(createInitialState(), { type: 'RUNS_LOADED', runs: [oldRun] });
      const next = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: eventFor(oldRun, 1, 'RUN_SUPERSEDED', {
        runId: 'run-old', supersededByRunId: null, mode: 'REVERT', supersededAt: '2026-12-12T09:03:00Z',
      }) });
      expect(next.runsById['run-old']).toMatchObject({ isSuperseded: true, supersedeMode: 'REVERT', status: 'COMPLETED' });
      expect(next.eventsByRunId['run-old'].map((event) => event.eventType)).toEqual(['RUN_SUPERSEDED']);
      expect(selectSessionRuns(next, run.sessionId)).toEqual([]);
    });

    it('迟到的 replay 不复活已隐藏旧轮', () => {
      let state = seed();
      state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: eventFor(newRun, 1, 'RUN_SUPERSEDED', {
        runId: 'run-old', supersededByRunId: 'run-new', mode: 'EDIT',
      }) });
      state = runtimeReducer(state, { type: 'REPLAY_LOADED', run: oldRun, events: [] });
      expect(state.runsById['run-old'].isSuperseded).toBe(true);
      expect(selectSessionRuns(state, run.sessionId).map((item) => item.runId)).toEqual(['run-new']);
    });

    it('RUNS_SUPERSEDED 只标记隐藏，随后 RUNS_LOADED 合并不清除标记', () => {
      let state = seed();
      state = runtimeReducer(state, { type: 'RUNS_SUPERSEDED', runIds: ['run-old'], mode: 'REVERT' });
      state = runtimeReducer(state, { type: 'RUNS_LOADED', runs: [{ ...oldRun }] });
      expect(state.runsById['run-old'].isSuperseded).toBe(true);
      expect(state.runsById['run-old'].supersedeMode).toBe('REVERT');
    });

    it('REGENERATE 的空任务由 RUN_STARTED payload.task 回填，不显示空用户气泡', () => {
      let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run: newRun });
      expect(state.runsById['run-new'].task).toBe('');
      state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: eventFor(newRun, 1, 'RUN_STARTED', {
        status: 'RUNNING', task: '被重生成的旧问题',
      }) });
      expect(state.runsById['run-new'].task).toBe('被重生成的旧问题');
    });
  });

  it('T-145：view 版本字段只保留安全白名单，存储字段仍被剔除', () => {
    const artifact = sanitizeArtifact({
      artifactId: 'artifact-versioned', reference: 'artifact:versioned', name: '报告.md', artifactType: 'report',
      visibility: 'VISIBLE',
      view: {
        artifactId: 'artifact-versioned', name: '报告.md', access: { state: 'AVAILABLE' },
        versionCount: 3,
        currentVersionId: 'ver-cur-abcdef123456',
        versions: [
          {
            versionId: 'ver-1-0123456789ab', index: 1, createdAt: '2026-12-12T09:00:00Z', size: 100,
            current: false, storageKey: 'secret/key', downloadUrl: 'https://storage.example/file',
          },
          {
            versionId: 'ver-cur-abcdef123456', index: 3, createdAt: '2026-12-12T10:00:00Z', size: 120,
            current: true, sourceToolName: 'workspace_write', path: '/private',
          },
          { versionId: 'storage-key-not-version', index: 2, current: false },
        ],
        storageKey: 'private-key', path: '/private',
      },
    } as never, 'run-1');

    expect(artifact.view).toMatchObject({
      versionCount: 3,
      currentVersionId: 'ver-cur-abcdef123456',
    });
    const versions = (artifact.view as { versions?: Array<Record<string, unknown>> }).versions ?? [];
    expect(versions.map((version) => version.versionId))
      .toEqual(['ver-1-0123456789ab', 'ver-cur-abcdef123456']);
    expect(versions.at(-1)).toMatchObject({ index: 3, current: true, sourceToolName: 'workspace_write' });
    const serialized = JSON.stringify(artifact.view);
    expect(serialized).not.toContain('storageKey');
    expect(serialized).not.toContain('downloadUrl');
    expect(serialized).not.toContain('/private');
    expect(serialized).not.toContain('storage-key-not-version');
  });

  it('T-145：非法版本句柄/数量被丢弃，不显示伪造历史', () => {
    const artifact = sanitizeArtifact({
      artifactId: 'artifact-bad-version', name: '报告.md', visibility: 'VISIBLE',
      view: {
        artifactId: 'artifact-bad-version', name: '报告.md', access: { state: 'AVAILABLE' },
        versionCount: '3', currentVersionId: 'storage/key', versions: 'v1',
      },
    } as never, 'run-1');
    const view = artifact.view as unknown as Record<string, unknown>;
    expect(view).not.toHaveProperty('versionCount');
    expect(view).not.toHaveProperty('currentVersionId');
    expect(view).not.toHaveProperty('versions');
  });

});

describe('T-156 TOOL_ARGS_DELTA 参数草稿', () => {
  const liveRun: RunSummary = { ...run, status: 'RUNNING' };
  const setup = () => runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run: liveRun });
  const delta = (
    sequence: number,
    chunkIndex: number,
    argumentsDelta: string,
    patch: Partial<{ toolCallId: string; toolName: string; llmInvocationId: string; schemaVersion: string }> = {},
  ) => makeEvent(sequence, 'TOOL_ARGS_DELTA', {
    llmInvocationId: 'llm-tool-1',
    stepNo: 2,
    toolCallId: 'call-1',
    toolName: 'workspace_write',
    argumentsDelta,
    chunkIndex,
    ...patch,
  } as never);
  const receive = (state: ReturnType<typeof createInitialState>, event: RuntimeEvent) =>
    runtimeReducer(state, { type: 'EVENT_RECEIVED', event });

  it('连续分片按 chunkIndex 拼接，只进草稿、不进 eventsByRunId', () => {
    let state = setup();
    state = receive(state, delta(1, 1, '{"path":"outputs/re'));
    expect(state.toolArgsDraftsByToolCallId['call-1']).toMatchObject({
      runId: liveRun.runId, llmInvocationId: 'llm-tool-1', toolName: 'workspace_write',
      argsText: '{"path":"outputs/re', lastChunkIndex: 1, parse: 'partial', sequence: 1,
    });
    expect(state.eventsByRunId[liveRun.runId]).toEqual([]);

    state = receive(state, delta(2, 2, 'port.md"}'));
    expect(state.toolArgsDraftsByToolCallId['call-1'].argsText).toBe('{"path":"outputs/report.md"}');
    expect(state.toolArgsDraftsByToolCallId['call-1'].parse).toBe('ready');
    expect(state.eventsByRunId[liveRun.runId]).toEqual([]);
  });

  it('乱序分片缓冲后补齐；重复帧/回退帧静默丢弃', () => {
    let state = setup();
    state = receive(state, delta(1, 1, 'A'));
    state = receive(state, delta(2, 3, 'C'));
    expect(state.toolArgsDraftsByToolCallId['call-1'].argsText).toBe('A');
    expect(state.toolArgsPendingChunksByToolCallId['call-1']).toEqual({ 3: 'C' });

    state = receive(state, delta(3, 2, 'B'));
    expect(state.toolArgsDraftsByToolCallId['call-1'].argsText).toBe('ABC');
    expect(state.toolArgsDraftsByToolCallId['call-1'].lastChunkIndex).toBe(3);
    expect(state.toolArgsPendingChunksByToolCallId['call-1']).toBeUndefined();

    state = receive(state, delta(4, 2, '重复'));
    state = receive(state, delta(5, 1, '回退'));
    expect(state.toolArgsDraftsByToolCallId['call-1'].argsText).toBe('ABC');
    expect(state.issues).toEqual([]);
  });

  it('累计重复全文静默去重，不重复字符', () => {
    let state = setup();
    state = receive(state, delta(1, 1, '{"a":1}'));
    state = receive(state, delta(2, 2, '{"a":1,"b":2}'));
    expect(state.toolArgsDraftsByToolCallId['call-1'].argsText).toBe('{"a":1,"b":2}');
    state = receive(state, delta(3, 3, '{"a":1,"b":2}'));
    expect(state.toolArgsDraftsByToolCallId['call-1'].argsText).toBe('{"a":1,"b":2}');
  });

  it('首帧 chunkIndex>1 建立基线，不补假前缀', () => {
    let state = setup();
    state = receive(state, delta(1, 3, 'C'));
    expect(state.toolArgsDraftsByToolCallId['call-1']).toMatchObject({ argsText: 'C', lastChunkIndex: 3 });
  });

  it('JSON 结构未闭合是 partial；结构闭合但语法错误是 invalid', () => {
    let state = setup();
    state = receive(state, delta(1, 1, '{"path":"outputs/re'));
    expect(state.toolArgsDraftsByToolCallId['call-1'].parse).toBe('partial');
    state = receive(state, delta(2, 2, 'port.md"}'));
    expect(state.toolArgsDraftsByToolCallId['call-1'].parse).toBe('ready');

    let broken = setup();
    broken = receive(broken, delta(1, 1, '{"path":}'));
    expect(broken.toolArgsDraftsByToolCallId['call-1'].parse).toBe('invalid');
  });

  it('TOOL_STARTED 按 toolCallId 移除草稿；缺 id 时按工具名/父 invocation 兜底', () => {
    let state = setup();
    state = receive(state, delta(1, 1, '{"path":'));
    state = receive(state, makeEvent(2, 'TOOL_STARTED', {
      toolInvocationId: 'tool-1', toolCallId: 'call-1', parentLlmInvocationId: 'llm-tool-1',
      toolName: 'workspace_write', status: 'RUNNING', argumentsSummary: 'path=report.md',
    }));
    expect(state.toolArgsDraftsByToolCallId).toEqual({});
    expect(state.eventsByRunId[liveRun.runId].map((event) => event.eventType)).toEqual(['TOOL_STARTED']);

    // 迟到分片不得在 STARTED 之后重建幽灵草稿。
    state = receive(state, delta(3, 2, '"}'));
    expect(state.toolArgsDraftsByToolCallId).toEqual({});

    let fallback = setup();
    fallback = receive(fallback, delta(1, 1, '{"path":'));
    fallback = receive(fallback, makeEvent(2, 'TOOL_STARTED', {
      toolInvocationId: 'tool-2', parentLlmInvocationId: 'llm-tool-1',
      toolName: 'workspace_write', status: 'RUNNING', argumentsSummary: 'path=report.md',
    }));
    expect(fallback.toolArgsDraftsByToolCallId).toEqual({});
  });

  it('未知版本/非法载荷记录 issue，不建草稿、不标记 dataIncomplete', () => {
    let state = setup();
    state = receive(state, delta(1, 1, 'future', { schemaVersion: 'tool.args_delta.v2' }));
    expect(state.toolArgsDraftsByToolCallId).toEqual({});
    expect(state.issues.at(-1)?.message).toContain('未知版本的工具参数增量');
    expect(state.runsById[liveRun.runId].dataIncomplete).toBeUndefined();

    state = receive(state, delta(2, 1, '{"ok":', { toolCallId: 'call-ok' }));
    state = receive(state, makeEvent(3, 'TOOL_ARGS_DELTA', {
      llmInvocationId: 'llm-tool-1', toolCallId: '', toolName: 'workspace_write', argumentsDelta: 'x', chunkIndex: 1,
    }));
    expect(state.issues.at(-1)?.message).toContain('稳定的工具调用身份');
    // 非法载荷只丢弃本条，不影响其他工具行。
    expect(state.toolArgsDraftsByToolCallId['call-ok'].argsText).toBe('{"ok":');
    expect(state.eventsByRunId[liveRun.runId]).toEqual([]);
  });

  it('重连/回放/终态清理草稿，不出现幽灵参数', () => {
    let reconnecting = setup();
    reconnecting = receive(reconnecting, delta(1, 1, '断线前'));
    reconnecting = runtimeReducer(reconnecting, { type: 'STREAM_STATE_CHANGED', state: 'RECONNECTING', message: '连接中断' });
    expect(reconnecting.toolArgsDraftsByToolCallId).toEqual({});
    expect(reconnecting.toolArgsPendingChunksByToolCallId).toEqual({});

    let replay = setup();
    replay = receive(replay, delta(1, 1, '刷新前'));
    replay = runtimeReducer(replay, { type: 'REPLAY_LOADED', run: liveRun, events: [] });
    expect(replay.toolArgsDraftsByToolCallId).toEqual({});

    let completed = setup();
    completed = receive(completed, delta(1, 1, '完成前'));
    completed = receive(completed, makeEvent(2, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成' }));
    expect(completed.toolArgsDraftsByToolCallId).toEqual({});
  });

  it('多个 toolCallId 独立维护；超长参数截断并标记', () => {
    let state = setup();
    state = receive(state, delta(1, 1, '{"a":', { toolCallId: 'call-a' }));
    state = receive(state, delta(2, 1, '{"b":', { toolCallId: 'call-b' }));
    expect(state.toolArgsDraftsByToolCallId['call-a'].argsText).toBe('{"a":');
    expect(state.toolArgsDraftsByToolCallId['call-b'].argsText).toBe('{"b":');

    for (let index = 1; index <= 5; index += 1) {
      // 每片内容不同，避免命中“重复尾段”去重。
      state = receive(state, delta(index + 2, index, String.fromCharCode(96 + index).repeat(4000)));
    }
    expect(state.toolArgsDraftsByToolCallId['call-1'].argsText).toHaveLength(16000);
    expect(state.toolArgsDraftsByToolCallId['call-1'].truncated).toBe(true);
  });
});
