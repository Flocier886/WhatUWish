import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type {
  ArtifactReference,
  DesktopControlPayload,
  InputFilePayload,
  RunSummary,
  RuntimeEvent,
  RuntimeEventType,
  RuntimePayload,
  ToolProgressPayload,
  ToolResultPayload,
  ToolStartedPayload,
} from './types';
import {
  deriveRunTimeline, groupConsecutiveToolEntries, KNOWN_TOOL_NAMES, sanitizeAssistantText,
  sanitizeLiveAssistantText, summarizeToolGroup, toolActionLabels, toolChangeSummary, toolFamily, toolGoalCopy,
  toolGroupTitle, toolInputCopy, toolKeyObject, toolResultCopy,
  askUserRowSummary, askUserSnapshot,
  type RunProcessBlock, type RunTimelineToolItem,
} from './run-timeline';
import { projectRuntimeOperations, type RuntimeOperation, type RuntimeOperationState } from './runtime-operation';

const BASE_TIME = Date.parse('2026-12-04T10:00:00.000Z');
const FORBIDDEN = [
  /web_search|artifact[\s_-]?id|storageKey|observation/i,
  /art_[0-9a-f]+|file_[0-9a-f]+/i,
  /[0-9a-f]{24,}/i,
  /(^|[\\/])(mnt|tmp|Users|home)[\\/]/i,
  /(^|[\s(（/：:])(outputs|workspace)[\\/]/i,
  /\bartifact\b/i,
];

function fixtureEvents(): RuntimeEvent[] {
  const text = readFileSync('src/domain/runtime/__fixtures__/t48-artifact-save-live.sse.txt', 'utf8');
  return text.split(/\n{2,}/).flatMap((block) => {
    const data = block.split(/\r?\n/).filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim()).join('\n');
    return data ? [JSON.parse(data) as RuntimeEvent] : [];
  });
}

function event(
  sequence: number,
  eventType: RuntimeEventType,
  payload: RuntimePayload,
  overrides: Partial<RuntimeEvent> = {},
): RuntimeEvent {
  return {
    schemaVersion: 'v1',
    eventId: `event-${sequence}-${eventType}`,
    sequence,
    eventType,
    occurredAt: new Date(BASE_TIME + sequence * 100).toISOString(),
    sessionId: 'session-fixture',
    runId: 'run-fixture',
    requestId: 'request-fixture',
    agentId: 'react-runtime',
    payload,
    ...overrides,
  } as RuntimeEvent;
}

function run(overrides: Partial<RunSummary> = {}): RunSummary {
  return {
    runId: 'run-fixture',
    sessionId: 'session-fixture',
    requestId: 'request-fixture',
    agentId: 'react-runtime',
    task: '任务',
    status: 'RUNNING',
    ...overrides,
  };
}

function artifact(id: string, name: string, sourceToolInvocationId?: string): ArtifactReference {
  return {
    artifactId: id,
    reference: sourceToolInvocationId ?? id,
    name,
    artifactType: 'text',
    mimeType: 'text/plain',
    size: 10,
    visibility: 'VISIBLE',
    sourceToolInvocationId,
    preview: { kind: 'text', schemaVersion: 'v1' },
  };
}

function toolStarted(toolInvocationId: string, toolName = 'artifact_save'): ToolStartedPayload {
  return { toolInvocationId, toolName, status: 'RUNNING', stepNo: 1 };
}

function toolResult(toolInvocationId: string, toolName = 'artifact_save', artifactIds: string[] = []): ToolResultPayload {
  return {
    toolInvocationId,
    toolName,
    status: 'SUCCEEDED',
    observation: 'observation 只允许进检查器',
    artifactIds,
  };
}

function summaryEvent(sequence: number, text: string): RuntimeEvent {
  return event(sequence, 'LLM_RESPONSE', { llmInvocationId: `llm-${sequence}`, scene: 'summary', text });
}

function completed(sequence: number, summary: string): RuntimeEvent {
  return event(sequence, 'RUN_COMPLETED', { status: 'COMPLETED', summary });
}

function completedRun(events: RuntimeEvent[]): RunSummary {
  const terminal = [...events].reverse().find((item) => item.eventType === 'RUN_COMPLETED');
  return run({
    status: 'COMPLETED',
    summary: terminal ? String((terminal.payload as { summary: string }).summary) : undefined,
    startedAt: String(events[0]?.occurredAt ?? ''),
    finishedAt: String(terminal?.occurredAt ?? ''),
  });
}

function artifactsOf(events: RuntimeEvent[]): Record<string, ArtifactReference> {
  return Object.fromEntries(events.filter((item) => item.eventType === 'ARTIFACT_CREATED')
    .map((item) => {
      const payload = item.payload as ArtifactReference;
      return [payload.artifactId, { ...payload, runId: item.runId }];
    }));
}

function visibleTimelineText(timeline: ReturnType<typeof deriveRunTimeline>): string[] {
  return [
    ...timeline.items.flatMap((item) => {
      if (item.kind === 'assistant') return [item.text];
      if (item.kind === 'report-draft') return [item.text];
      if (item.kind === 'tool') return [item.actionLabel];
      return [];
    }),
    timeline.finalAnswer?.text ?? '',
    timeline.terminal?.summary ?? '',
  ].filter(Boolean);
}

describe('真实 SSE fixture → 时间线投影', () => {
  const events = fixtureEvents();
  const timeline = deriveRunTimeline(events, completedRun(events), artifactsOf(events));

  it('助手叙述与工具活动按真实 sequence 交错，最终回答只出现一次', () => {
    expect(timeline.items.map((item) => [item.kind, item.sequence])).toEqual([
      ['tool', 6],
      ['assistant', 10],
    ]);
    expect(timeline.finalAnswer?.sequence).toBe(12);
    expect(timeline.finalAnswer?.text).toContain('fixture-note.txt');
    expect(timeline.items.filter((item) => item.kind === 'assistant')).toHaveLength(1);
    expect(timeline.terminal).toMatchObject({
      status: 'COMPLETED',
      sequence: 13,
      artifactIds: ['artifact-fixture-01'],
      primaryArtifactId: 'artifact-fixture-01',
    });
    // 真实 fixture：工具在第 1 步，总结 LLM_RESPONSE 在第 2 步；stepCount 与后端 stepNo 同口径。
    expect(timeline.stepCount).toBe(2);
    expect(timeline.toolCallCount).toBe(1);
    expect(timeline.durationMs).toBe(12_000);
  });

  it('空 LLM_RESPONSE 跳过，中间叙述保留并清理 artifactId', () => {
    expect(timeline.items.some((item) => item.kind === 'assistant' && item.sequence === 4)).toBe(false);
    const assistant = timeline.items.find((item) => item.kind === 'assistant');
    expect(assistant?.kind).toBe('assistant');
    if (assistant?.kind !== 'assistant') return;
    expect(assistant.text).toContain('fixture-note.txt');
    expect(assistant.text).not.toMatch(/artifact_?id|artifact-fixture|f602/i);
    expect(assistant.text).not.toMatch(/[0-9a-f]{24,}/i);
  });

  it('最终回答与 RUN_COMPLETED.summary 去重，不进入步骤项', () => {
    const finalText = timeline.finalAnswer?.text ?? '';
    expect(finalText).not.toBe('');
    expect(timeline.items.some((item) => item.kind === 'assistant' && item.text === finalText)).toBe(false);
    expect(timeline.terminal?.summary).toBe(finalText);
  });

  it('终态 summary 回退也走同一清洗，协议段与截断 ID 不进入最终回答', () => {
    const events = [
      event(1, 'RUN_STARTED', { status: 'RUNNING', task: '任务' }),
      event(2, 'RUN_COMPLETED', {
        status: 'COMPLETED',
        summary: '$$$ call_:: call_:: call_:: $$$ 季度复盘.md (ab246fb1..., 86 字节) 已保存。',
      }),
    ];
    const timeline = deriveRunTimeline(events, run({ status: 'COMPLETED' }));
    const finalText = timeline.finalAnswer?.text ?? '';
    expect(finalText).toContain('季度复盘.md');
    expect(finalText).toContain('86 字节');
    expect(finalText).not.toContain('$$$');
    expect(finalText).not.toContain('call_');
    expect(finalText).not.toMatch(/\b[0-9a-f]{8,}(?:\.{2,}|…)/i);
    expect(timeline.terminal?.summary).not.toContain('$$$');
    expect(timeline.terminal?.summary).not.toMatch(/ab246fb1/);
  });

  it('主对话可见文本通过内部信息正则检查', () => {
    for (const text of visibleTimelineText(timeline)) {
      for (const pattern of FORBIDDEN) expect(text).not.toMatch(pattern);
    }
  });

  it('最终回答按 D-029 处理：明确工具标识转人话，正文/文件名保真', () => {
    const finalText = timeline.finalAnswer?.text ?? '';
    expect(finalText).not.toContain('artifact_save');
    expect(finalText).toContain('保存产物');
    expect(finalText).toContain('fixture-note.txt');
  });

  it('交付物按 sourceToolInvocationId 关联到工具项，名称来自 ARTIFACT_CREATED', () => {
    const tool = timeline.items.find((item) => item.kind === 'tool');
    expect(tool?.kind).toBe('tool');
    if (tool?.kind !== 'tool') return;
    expect(tool.operation.toolName).toBe('artifact_save');
    expect(tool.actionLabel).toBe('保存产物');
    expect(tool.artifacts.map((item) => item.name)).toEqual(['fixture-note.txt']);
    expect(timeline.items.some((item) => item.kind === 'artifact')).toBe(false);
  });
});

describe('RunTimeline 投影规则', () => {
  it('结构化工具步骤按事件 toolName 映射人话标签', () => {
    const events = [
      event(1, 'TOOL_STARTED', toolStarted('tool-browser', 'browser')),
      event(2, 'TOOL_RESULT', toolResult('tool-browser', 'browser')),
      event(3, 'TOOL_STARTED', toolStarted('tool-search', 'web_search')),
      event(4, 'TOOL_RESULT', toolResult('tool-search', 'web_search')),
    ];
    const timeline = deriveRunTimeline(events, run());
    const labels = timeline.items.filter((item) => item.kind === 'tool').map((item) => item.actionLabel);
    expect(labels).toEqual(['浏览网页', '搜索网页']);
  });

  it('工具三事件聚合为一个操作，位置取最早 sequence，Rich 阶段保留在 stages', () => {
    const progress: ToolProgressPayload = {
      runtimeEventId: 'event-4-TOOL_PROGRESS',
      toolInvocationId: 'tool-a',
      toolName: 'deep_search_tool',
      stage: 'search_started',
      status: 'running',
      message: '正在搜索公开来源',
      presentationKind: 'deep_search.progress.v1',
      presentationSchemaVersion: '1',
      presentationData: {},
    };
    const events = [
      event(1, 'LLM_RESPONSE', { llmInvocationId: 'llm-1', scene: 'react_tool_ask', text: '先查资料。' }),
      event(2, 'TOOL_STARTED', toolStarted('tool-a', 'deep_search_tool')),
      event(3, 'TOOL_PROGRESS', progress),
      event(4, 'TOOL_RESULT', toolResult('tool-a', 'deep_search_tool')),
      summaryEvent(5, '结论已整理。'),
      completed(6, '结论已整理。'),
    ];
    const timeline = deriveRunTimeline(events, completedRun(events));

    expect(timeline.items.map((item) => [item.kind, item.sequence])).toEqual([
      ['assistant', 1],
      ['tool', 2],
    ]);
    const tool = timeline.items.find((item) => item.kind === 'tool');
    if (tool?.kind !== 'tool') throw new Error('missing tool');
    expect(tool.operation.stages).toHaveLength(1);
    expect(tool.operation.stages[0].slotKey).toBe('progress');
    expect(tool.actionLabel).toBe('进行深度研究');
    expect(timeline.stepCount).toBe(1);
  });

  it('缺 TOOL_STARTED 时保留 RESULT 操作并标记，不丢事件', () => {
    const events = [
      event(1, 'TOOL_RESULT', toolResult('tool-missing')),
      completed(2, '完成。'),
    ];
    const timeline = deriveRunTimeline(events, completedRun(events));
    const tool = timeline.items.find((item) => item.kind === 'tool');
    if (tool?.kind !== 'tool') throw new Error('missing tool');
    expect(tool.sequence).toBe(1);
    expect(tool.operation.lifecycleStartMissing).toBe(true);
    expect(tool.durationMs).toBeNull();
    // 缺 stepNo 的事件不把工具调用数冒充为“步”。
    expect(timeline.stepCount).toBe(0);
    expect(timeline.toolCallCount).toBe(1);
  });

  it('Live 不依赖 TOOL_RESULT.artifactIds；Replay 仅在缺 ARTIFACT_CREATED 时回填', () => {
    const liveEvents = [
      event(1, 'TOOL_STARTED', toolStarted('tool-a')),
      event(2, 'TOOL_RESULT', toolResult('tool-a', 'artifact_save', ['artifact-a'])),
      completed(3, '完成。'),
    ];
    const live = deriveRunTimeline(liveEvents, completedRun(liveEvents), { 'artifact-a': artifact('artifact-a', 'A.txt') });
    const liveTool = live.items.find((item) => item.kind === 'tool');
    expect(liveTool?.kind === 'tool' && liveTool.artifacts).toEqual([]);

    const replay = deriveRunTimeline(liveEvents, { ...completedRun(liveEvents), isHistorical: true },
      { 'artifact-a': artifact('artifact-a', 'A.txt') });
    const replayTool = replay.items.find((item) => item.kind === 'tool');
    expect(replayTool?.kind === 'tool' && replayTool.artifacts.map((item) => item.name)).toEqual(['A.txt']);
  });

  it('孤立产物不丢弃，标注来源未记录', () => {
    const events = [
      event(1, 'ARTIFACT_CREATED', artifact('artifact-orphan', '孤儿.txt', 'tool-unknown')),
      completed(2, '完成。'),
    ];
    const timeline = deriveRunTimeline(events, completedRun(events), artifactsOf(events));
    const orphan = timeline.items.find((item) => item.kind === 'artifact');
    expect(orphan).toMatchObject({ kind: 'artifact', sequence: 1, sourceLabel: '来源未记录' });
    if (orphan?.kind !== 'artifact') return;
    expect(orphan.artifact.name).toBe('孤儿.txt');
  });

  it('同一操作多产物使用真实文件名，stepCount 仍为 1', () => {
    const events = [
      event(1, 'TOOL_STARTED', toolStarted('tool-a')),
      event(2, 'TOOL_RESULT', toolResult('tool-a')),
      event(3, 'ARTIFACT_CREATED', artifact('artifact-a', '报告.md', 'tool-a')),
      event(4, 'ARTIFACT_CREATED', artifact('artifact-b', '对比表.xlsx', 'tool-a')),
      completed(5, '完成。'),
    ];
    const timeline = deriveRunTimeline(events, completedRun(events), artifactsOf(events));
    const tool = timeline.items.find((item) => item.kind === 'tool');
    if (tool?.kind !== 'tool') throw new Error('missing tool');
    expect(tool.artifacts.map((item) => item.name)).toEqual(['报告.md', '对比表.xlsx']);
    expect(timeline.items.filter((item) => item.kind === 'artifact')).toHaveLength(0);
    expect(timeline.stepCount).toBe(1);
  });

  it('REPORT_CONTENT_DELTA 按 run 合并为一个草稿，位置取首个 delta', () => {
    const delta = (chunkIndex: number, content: string) => ({
      schemaVersion: 'report.content_delta.v1' as const,
      toolInvocationId: 'tool-report',
      toolName: 'report_tool',
      outputType: 'markdown' as const,
      chunkIndex,
      content,
    });
    const events = [
      event(1, 'REPORT_CONTENT_DELTA', delta(1, '# 第一段\n')),
      event(2, 'REPORT_CONTENT_DELTA', delta(2, '第二段')),
      completed(3, '完成。'),
    ];
    const timeline = deriveRunTimeline(events, completedRun(events));
    const drafts = timeline.items.filter((item) => item.kind === 'report-draft');
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ sequence: 1, status: 'COMPLETED' });
    expect(drafts[0].kind === 'report-draft' && drafts[0].text).toBe('# 第一段\n第二段');
  });

  it('未知 presentationKind 降级为 unknown-presentation，不崩溃', () => {
    const progress: ToolProgressPayload = {
      runtimeEventId: 'event-2-TOOL_PROGRESS',
      toolInvocationId: 'tool-a',
      toolName: 'mystery_tool',
      stage: 'mystery_stage',
      status: 'running',
      message: '',
      presentationKind: 'mystery.v9',
      presentationSchemaVersion: '2',
      presentationData: {},
    };
    const events = [
      event(1, 'TOOL_STARTED', toolStarted('tool-a', 'mystery_tool')),
      event(2, 'TOOL_PROGRESS', progress),
      completed(3, '完成。'),
    ];
    const timeline = deriveRunTimeline(events, completedRun(events));
    const unknown = timeline.items.find((item) => item.kind === 'unknown-presentation');
    expect(unknown).toMatchObject({
      kind: 'unknown-presentation', sequence: 2, slotKey: 'mystery.v9@2', reason: 'unknown-presentation',
    });
    expect(timeline.items.some((item) => item.kind === 'tool')).toBe(true);
  });

  it('同一 toolInvocationId + 未知协议只降级一次，不重复显示', () => {
    const progress = (sequence: number, stage: string): ToolProgressPayload => ({
      runtimeEventId: `event-${sequence}-TOOL_PROGRESS`,
      toolInvocationId: 'tool-a',
      toolName: 'mystery_tool',
      stage,
      status: 'running',
      message: '',
      presentationKind: 'mystery.v9',
      presentationSchemaVersion: '2',
      presentationData: {},
    });
    const events = [
      event(1, 'TOOL_STARTED', toolStarted('tool-a', 'mystery_tool')),
      event(2, 'TOOL_PROGRESS', progress(2, 'first_stage')),
      event(3, 'TOOL_PROGRESS', progress(3, 'second_stage')),
      completed(4, '完成。'),
    ];
    const timeline = deriveRunTimeline(events, completedRun(events));
    expect(timeline.items.filter((item) => item.kind === 'unknown-presentation')).toHaveLength(1);
    const tool = timeline.items.find((item) => item.kind === 'tool');
    expect(tool?.kind === 'tool' && tool.operation.stages.length).toBeGreaterThan(0);
  });

  it('终态暴露 artifactIds/primaryArtifactId，不默认最后一个产物为主产物', () => {
    const events = [
      event(1, 'RUN_COMPLETED', {
        status: 'COMPLETED',
        summary: '完成。',
        artifactIds: ['artifact-fallback'],
        primaryArtifactId: 'artifact-primary',
        artifactSelection: 'explicit',
      }),
    ];
    const timeline = deriveRunTimeline(events, run({ status: 'COMPLETED' }), {});
    expect(timeline.terminal).toMatchObject({
      artifactIds: ['artifact-fallback'],
      primaryArtifactId: 'artifact-primary',
      artifactSelection: 'explicit',
    });
    expect(timeline.terminal?.primaryArtifactId).not.toBe(timeline.terminal?.artifactIds.at(-1));
  });

  it('D189：取消回放保留已创建产物并给出 fallback 主交付', () => {
    const first = artifact('artifact-first', 'first.md', 'tool-a');
    const second = artifact('artifact-second', 'second.md', 'tool-b');
    const events = [
      event(1, 'ARTIFACT_CREATED', first),
      event(2, 'ARTIFACT_CREATED', second),
      event(3, 'RUN_CANCELLED', { status: 'CANCELLED', message: '用户停止。' }),
    ];
    const timeline = deriveRunTimeline(events, run({ status: 'CANCELLED' }), artifactsOf(events));
    expect(timeline.terminal).toMatchObject({
      status: 'CANCELLED',
      artifactIds: ['artifact-first', 'artifact-second'],
      primaryArtifactId: 'artifact-first',
      artifactSelection: 'fallback',
    });
    expect(timeline.terminal?.primaryArtifactId).not.toBe(timeline.terminal?.artifactIds.at(-1));
  });

  it('终态唯一；失败与取消不生成最终回答，已完成步骤保留', () => {
    const failedEvents = [
      event(1, 'LLM_RESPONSE', { llmInvocationId: 'llm-1', scene: 'react_tool_ask', text: '先读取文件。' }),
      event(2, 'TOOL_RESULT', toolResult('tool-a', 'workspace_read')),
      event(3, 'RUN_FAILED', { status: 'FAILED', errorCode: 'E1', errorMessage: '文件打不开。' }),
    ];
    const failed = deriveRunTimeline(failedEvents, run({ status: 'FAILED' }));
    expect(failed.terminal).toMatchObject({
      status: 'FAILED', sequence: 3, artifactIds: [],
      errorCode: 'E1', errorMessage: '文件打不开。',
    });
    expect(failed.terminal?.primaryArtifactId).toBeUndefined();
    expect(failed.finalAnswer).toBeNull();
    expect(failed.items.some((item) => item.kind === 'assistant')).toBe(true);
    expect(failed.items.some((item) => item.kind === 'tool')).toBe(true);

    const cancelledEvents = [
      event(1, 'TOOL_RESULT', toolResult('tool-a')),
      event(2, 'RUN_CANCELLED', { status: 'CANCELLED', message: '用户停止。' }),
    ];
    const cancelled = deriveRunTimeline(cancelledEvents, run({ status: 'CANCELLED' }));
    expect(cancelled.terminal).toMatchObject({ status: 'CANCELLED', sequence: 2, artifactIds: [] });
    expect(cancelled.terminal?.primaryArtifactId).toBeUndefined();
    expect(cancelled.finalAnswer).toBeNull();
  });

  it('同一步多个工具调用：stepCount 按 stepNo，工具调用数另计', () => {
    const events = [
      event(1, 'TOOL_STARTED', { ...toolStarted('tool-a'), stepNo: 3 }),
      event(2, 'TOOL_STARTED', { ...toolStarted('tool-b'), stepNo: 3 }),
      event(3, 'TOOL_RESULT', { ...toolResult('tool-a'), stepNo: 3 }),
      event(4, 'TOOL_RESULT', { ...toolResult('tool-b'), stepNo: 3 }),
      completed(5, '完成。'),
    ];
    const timeline = deriveRunTimeline(events, completedRun(events));
    expect(timeline.stepCount).toBe(3);
    expect(timeline.toolCallCount).toBe(2);
  });

  it('无工具时 stepCount=0，只投影最终回答', () => {
    const events = [
      summaryEvent(1, '这是一个直接回答。'),
      completed(2, '这是一个直接回答。'),
    ];
    const timeline = deriveRunTimeline(events, completedRun(events));
    expect(timeline.items).toEqual([]);
    expect(timeline.stepCount).toBe(0);
    expect(timeline.finalAnswer?.text).toBe('这是一个直接回答。');
  });

  it('run.summary 为空时回退终态 payload.summary', () => {
    const events = [completed(1, '来自终态的结论。')];
    const fallback = deriveRunTimeline(events, run({ status: 'COMPLETED' }));
    expect(fallback.finalAnswer).toEqual({ sequence: 1, text: '来自终态的结论。' });
  });

  it('终态 payload 为“运行完成”占位时不伪造最终回答', () => {
    const events = [completed(1, '运行完成')];
    const none = deriveRunTimeline(events, run({ status: 'COMPLETED', summary: '运行完成' }));
    expect(none.finalAnswer).toBeNull();
  });

  it('终态 payload 无 summary 时回退 run.summary', () => {
    const events = [completed(1, '')];
    const fallback = deriveRunTimeline(events, run({ status: 'COMPLETED', summary: '列表里的结论。' }));
    expect(fallback.finalAnswer).toEqual({ sequence: 1, text: '列表里的结论。' });
  });

  it('终态与 run.summary 都没有真实结论时 finalAnswer=null', () => {
    const events = [completed(1, '')];
    const none = deriveRunTimeline(events, run({ status: 'COMPLETED' }));
    expect(none.finalAnswer).toBeNull();
  });

  it('同一 sequence 用 occurredAt/eventId 稳定排序', () => {
    const first = event(1, 'LLM_RESPONSE', { llmInvocationId: 'llm-a', scene: 'react_tool_ask', text: '先出现。' }, {
      eventId: 'event-b', occurredAt: '2026-12-04T10:00:00.000Z',
    });
    const second = event(1, 'LLM_RESPONSE', { llmInvocationId: 'llm-b', scene: 'react_tool_ask', text: '后出现。' }, {
      eventId: 'event-a', occurredAt: '2026-12-04T10:00:01.000Z',
    });
    const timeline = deriveRunTimeline([second, first], run({ status: 'RUNNING' }));
    expect(timeline.items.map((item) => item.kind === 'assistant' && item.text)).toEqual(['先出现。', '后出现。']);
  });

  it('特殊事件保留专门项：桌面接管、等待回答、输入文件', () => {
    const desktop: DesktopControlPayload = {
      presentationSchemaVersion: 'v1', controlId: 'control-1', sourceRunId: 'run-fixture',
      toolCallId: 'call-1', reason: '需要你确认下载目录', status: 'PENDING',
    };
    const input: InputFilePayload = {
      fileId: 'file-1', name: '参考.txt', mimeType: 'text/plain', size: 10, order: 1, status: 'AVAILABLE',
    };
    const events = [
      event(1, 'INPUT_FILE', input),
      event(2, 'DESKTOP_CONTROL', desktop),
      event(3, 'RUN_WAITING_USER_INPUT', { status: 'WAITING_USER_INPUT', message: '请确认。', requestId: 'req-1' }),
    ];
    const timeline = deriveRunTimeline(events, run({ status: 'WAITING_USER_INPUT' }));
    expect(timeline.items.map((item) => item.kind)).toEqual(['input-file', 'desktop-control', 'user-input']);
  });
});

describe('sanitizeAssistantText 内部信息清理', () => {
  const artifacts = { 'artifact-a': artifact('artifact-a', 'fixture-note.txt') };

  it('把 artifactId 转为真实文件名并保留可读正文', () => {
    const cleaned = sanitizeAssistantText(
      '已保存：`fixture-note.txt`（36 字节，artifactId `artifact-a`）。后续请读取。', artifacts,
    );
    expect(cleaned).toContain('fixture-note.txt');
    expect(cleaned).toContain('36 字节');
    expect(cleaned).not.toMatch(/artifact_?id|artifact-a/i);
  });

  it('无文件名时用产物真实名称替换裸 artifactId', () => {
    const cleaned = sanitizeAssistantText('已写入 artifactId: `artifact-a`', artifacts);
    expect(cleaned).toContain('fixture-note.txt');
    expect(cleaned).not.toMatch(/artifact_?id/i);
  });

  it('文件名已出现时也清理“artifact ID 为 <id>”的工程短语', () => {
    const cleaned = sanitizeAssistantText(
      '已保存 `fixture-note.txt`，artifact ID 为 `artifact-a`，共 36 字节。', artifacts,
    );
    expect(cleaned).toContain('fixture-note.txt');
    expect(cleaned).toContain('36 字节');
    expect(cleaned).not.toMatch(/artifact[\s_-]?id/i);
    expect(cleaned).not.toContain('artifact-a');
  });

  it('工作区路径只保留文件名，残留的 Artifact 占位词不进入正文', () => {
    const cleaned = sanitizeAssistantText(
      '已保存：outputs/季度复盘.md（55 字节，Artifact ），另存 outputs/市场数据.csv（37 字节，Artifact ）。', artifacts,
    );
    expect(cleaned).toContain('季度复盘.md');
    expect(cleaned).toContain('市场数据.csv');
    expect(cleaned).toContain('55 字节');
    expect(cleaned).not.toMatch(/outputs[\\/]/i);
    expect(cleaned).not.toMatch(/\bartifact\b/i);
    expect(cleaned).not.toContain('， ）');

    const located = sanitizeAssistantText('两份文件均位于 outputs/ 目录下并已登记可下载。', artifacts);
    expect(located).not.toMatch(/outputs[\\/]/i);
    expect(located).not.toContain('位于 ');
    expect(located).toContain('已登记可下载');

    const stored = sanitizeAssistantText('六份文件均存放于 outputs/ 目录，每份含两行要点。', artifacts);
    expect(stored).not.toMatch(/outputs[\\/]/i);
    expect(stored).not.toContain('存放于 ');
    expect(stored).toContain('每份含两行要点');
  });

  it('清理内部路径、storageKey、长 ID 与 observation 词', () => {
    const cleaned = sanitizeAssistantText(
      '模型返回 observation；路径 /home/app/data/a.txt，storageKey=secret/key，ID f602a4e6ab884adc9a1f7b74eaa37475。',
      artifacts,
    );
    for (const pattern of FORBIDDEN) expect(cleaned).not.toMatch(pattern);
  });

  it('剥离 $$$ 协议段与残留 call_::，不让工具协议进入最终回答', () => {
    const cleaned = sanitizeAssistantText(
      '已完成三次保存。$$$ call_:: call_:: call_:: $$$ 结论：文件均可下载。', artifacts,
    );
    expect(cleaned).not.toContain('$$$');
    expect(cleaned).not.toContain('call_');
    expect(cleaned).toContain('已完成三次保存');
    expect(cleaned).toContain('结论：文件均可下载');

    expect(sanitizeAssistantText('$$$ call_:: call_:: $$$', artifacts)).toBe('');
  });

  it('剥离 $$ 文件名协议残留，保留文件名本体且不误伤货币/公式', () => {
    expect(sanitizeAssistantText('$$ w9-checklist.md', artifacts)).toBe('w9-checklist.md');
    expect(sanitizeAssistantText('$$report.md$$', artifacts)).toBe('report.md');
    expect(sanitizeAssistantText('$$ report.json $$', artifacts)).toBe('report.json');

    // “$$ 5.00”不是文件名：符号与金额都不得被吞掉或改写。
    const price = sanitizeAssistantText('价格 $$ 5.00', artifacts);
    expect(price).toContain('价格');
    expect(price).toContain('5.00');

    // 句中出现时只去掉协议标记，保留文件名与上下文。
    const sentence = sanitizeAssistantText('清单已保存。$$ w9-checklist.md 复制 w9-checklist.md', artifacts);
    expect(sentence).toBe('清单已保存。w9-checklist.md 复制 w9-checklist.md');

    // 既有 $$$ call_…:: $$$ 协议清理不回退。
    expect(sanitizeAssistantText('$$$ call_:: call_:: $$$', artifacts)).toBe('');
    expect(sanitizeAssistantText('完成。$$$ call_:: call_:: $$$ 结论保留。', artifacts)).not.toContain('$$$');

    // 代码围栏在协议清理前已遮罩：shell 的 $$ 与代码里的 $$ file.md 原样保留。
    const fenced = '示例：\n```sh\necho $$file.md\n```\n```text\n$$ notes.md\n```';
    const kept = sanitizeAssistantText(fenced, artifacts);
    expect(kept).toContain('echo $$file.md');
    expect(kept).toContain('$$ notes.md');
  });

  it('只清空/悬空反引号，合法双反引号代码内容不变', () => {
    const cleaned = sanitizeAssistantText(
      '已成功登记为 ：``\n\n代码：``workspace_read()`` 保持；空片段：``。\n\n注：正文保留。', artifacts,
    );
    expect(cleaned).not.toContain('``\n');
    expect(cleaned).toContain('``workspace_read()``');
    expect(cleaned).toContain('注：正文保留');
    expect(cleaned).not.toContain('``。');
  });

  it('删除“artifact ID 为 <id>”后不留下“， 为”残句', () => {
    const cleaned = sanitizeAssistantText('已调用 workspace_register 完成登记， 为\n下一行继续。', artifacts);
    expect(cleaned).not.toMatch(/[，,]\s*为/);
    expect(cleaned).toContain('完成登记');
    expect(cleaned).not.toContain('workspace_register');
  });

  it('清理省略号截断的裸 ID，同时保留合法文件名与字节信息', () => {
    const cleaned = sanitizeAssistantText(
      '三次串行保存均成功：季度复盘.md (ab246fb1..., 86 字节)、市场数据.csv (0d6f00b3…, 50 字节)、交付包.bin (c634c96d…, 50 字节占位内容)。',
      artifacts,
    );
    expect(cleaned).toContain('季度复盘.md');
    expect(cleaned).toContain('市场数据.csv');
    expect(cleaned).toContain('交付包.bin');
    expect(cleaned).toContain('86 字节');
    expect(cleaned).not.toMatch(/\b[0-9a-f]{8,}(?:\.{2,}|…)/i);
    expect(cleaned).not.toMatch(/[(（]\s*[,，]/);
  });

  it('清除 4 位以上十六进制短截断 ID，保留正文、文件名与代码', () => {
    const source = '6 个产物：产品路线图.md（259b… 首个）、ab12…、deadbeef…；'
      + '读取内容：browser acceptance unique 2026；调用 browser.open()；代码：``workspace_read()``。';
    const cleaned = sanitizeAssistantText(source, artifacts);
    expect(cleaned).not.toMatch(/\b(?:259b|ab12|deadbeef)(?:…|\.{3})/i);
    expect(cleaned).toContain('产品路线图.md');
    expect(cleaned).toContain('首个');
    expect(cleaned).toContain('browser acceptance unique 2026');
    expect(cleaned).toContain('browser.open()');
    expect(cleaned).toContain('``workspace_read()``');
  });

  it('清理哈希文件名中的截断片段，保留可读槽位', () => {
    const source = '正文已落在 47c6f3b6ab65-...-2--1-0-...md 与 361f90809662-...-v2-0...md。';
    const cleaned = sanitizeAssistantText(source, artifacts);
    expect(cleaned).not.toContain('47c6');
    expect(cleaned).not.toContain('361f');
    expect(cleaned).toContain('工作区文件');
    expect(cleaned).toBe('正文已落在 工作区文件 与 工作区文件。');

    // 既有短截断 ID 与含 _ 的片段同样清理，不被扩展名吞掉。
    expect(sanitizeAssistantText('259b… 已读取', artifacts)).toBe('工作区文件 已读取');
    expect(sanitizeAssistantText('ab12_cd34...md 已登记', artifacts)).toBe('工作区文件 已登记');
  });

  it('截断哈希规则不误伤版本号/日期/价格/正常文件名', () => {
    const source = '版本 v2.0.0，日期 2026-12-10，价格 5.00，文件 report.md。';
    const cleaned = sanitizeAssistantText(source, artifacts);
    expect(cleaned).toBe(source);
  });

  it('代码围栏内的哈希文件名原样保留', () => {
    const fenced = '示例：\n```sh\ncp 47c6f3b6ab65-...-2--1-0-...md report.md\n```';
    const cleaned = sanitizeAssistantText(fenced, artifacts);
    expect(cleaned).toContain('47c6f3b6ab65-...-2--1-0-...md');
    expect(cleaned).toContain('cp 47c6');
  });

  it('清理空“登记产物：，registered = true”标签', () => {
    const cleaned = sanitizeAssistantText(
      '输出文件：browser-result.txt\n登记产物：，registered = true\n执行步骤依次为：查看目录。', artifacts,
    );
    expect(cleaned).not.toContain('登记产物：');
    expect(cleaned).not.toMatch(/\bregistered\s*[=:]/i);
    expect(cleaned).toContain('browser-result.txt');
    expect(cleaned).toContain('执行步骤依次为');
  });

  it('工具名替换只作用于明确上下文：正文、文件名与代码 token 原样保留', () => {
    const source = '读取内容：browser acceptance unique 2026\n'
      + '最终输出为纯净内容 browser acceptance unique 2026\n'
      + '文件 browser-e2e.txt、browser-result.txt；调用 browser.open() 浏览 browser 页面。';
    const cleaned = sanitizeAssistantText(source, artifacts);
    expect(cleaned).toBe(source);
    expect(cleaned).toContain('browser acceptance unique 2026');
    expect(cleaned).not.toContain('浏览网页 acceptance');
    expect(cleaned).toContain('browser-e2e.txt');
    expect(cleaned).toContain('browser.open()');
  });

  it('明确工具标识在工具上下文转换为人话', () => {
    const source = '我先用 workspace_read 处理，再用 `artifact_save` 保存，然后通过 browser 打开页面，'
      + '最后用 web_search 搜索。';
    const cleaned = sanitizeAssistantText(source, artifacts);
    for (const toolName of ['workspace_read', 'artifact_save', 'browser', 'web_search']) {
      expect(cleaned).not.toContain(toolName);
    }
    expect(cleaned).toContain('读取文件');
    expect(cleaned).toContain('保存产物');
    expect(cleaned).toContain('浏览网页');
    expect(cleaned).toContain('搜索网页');
  });

  it.each(KNOWN_TOOL_NAMES)('已知工具名 %s 不会漏进主对话', (toolName) => {
    const cleaned = sanitizeAssistantText(
      `我先用 ${toolName} 处理，然后用 \`${toolName}\` 继续。`, artifacts,
    );
    expect(cleaned.toLowerCase()).not.toContain(toolName.toLowerCase());
    expect(cleaned).toContain(toolActionLabels[toolName]);
    expect(cleaned).not.toBe('');
  });

  it('混合工具名的模型叙述替换为人话动作', () => {
    const cleaned = sanitizeAssistantText(
      '我先用 workspace_read 读取文件，再用 deep_search_tool 研究，最后 artifact_read 产物。', artifacts,
    );
    for (const toolName of ['workspace_read', 'deep_search_tool', 'artifact_read']) {
      expect(cleaned.toLowerCase()).not.toContain(toolName);
    }
    expect(cleaned).toContain('读取文件');
  });

  it('反引号/引号包裹的 inputs/、outputs/ 路径只保留文件名', () => {
    const cleaned = sanitizeAssistantText(
      '读取 `inputs/browser-e2e.txt`，写入 "outputs/browser-result.txt"，另存 ‘outputs/季度复盘.md’。', artifacts,
    );
    expect(cleaned).toContain('browser-e2e.txt');
    expect(cleaned).toContain('browser-result.txt');
    expect(cleaned).toContain('季度复盘.md');
    expect(cleaned).not.toMatch(/(^|[\s`"‘“])(inputs|outputs)[\\/]/i);

    // 真实上传文件带内部 UUID 前缀：UUID 被清掉后不得把前导 `-` 留在文件名上。
    const uploaded = sanitizeAssistantText(
      '源文件：`inputs/4e954450-caf2-4332-993b-176af69a0aa1-browser-e2e.txt`（30 字节）。', artifacts,
    );
    expect(uploaded).toContain('browser-e2e.txt');
    expect(uploaded).not.toContain('-browser-e2e.txt');
    expect(uploaded).not.toContain('4e954450');
    expect(uploaded).not.toMatch(/(^|[\s`"‘“])inputs[\\/]/i);

    const spoken = sanitizeAssistantText('用 查看目录 在 inputs 目录中找到 browser-e2e.txt，再在 outputs 里写入结果。', artifacts);
    expect(spoken).toContain('browser-e2e.txt');
    expect(spoken).not.toContain('inputs');
    expect(spoken).not.toContain('outputs');
  });

  it('清理 32 位十六进制裸 ID、UUID 与无前缀 artifact 标识', () => {
    const cleaned = sanitizeAssistantText(
      '裸 ID f602a4e6ab884adc9a1f7b74eaa37475，UUID 3c3203dc-a7f5-42ad-b72b-86a95fc580c3，无前缀 artifact-fixture-01。',
      artifacts,
    );
    expect(cleaned).not.toMatch(/[0-9a-f]{24,}/i);
    expect(cleaned).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    expect(cleaned).not.toMatch(/artifact-fixture-01/i);
  });

  it('纯内部占位或清理后为空时返回空串，由调用方跳过', () => {
    expect(sanitizeAssistantText('历史记录未保存可展示的模型文本。')).toBe('');
    expect(sanitizeAssistantText('artifactId: f602a4e6ab884adc9a1f7b74eaa37475')).toBe('');
    expect(sanitizeAssistantText('')).toBe('');
  });
});

describe('T-11 live delta projection', () => {
  it('LLM_STREAM_DELTA 不成为 timeline 条目，终态仍由 LLM_RESPONSE 提供', () => {
    const events = [
      event(1, 'RUN_STARTED', { status: 'RUNNING', task: '任务' }),
      event(2, 'LLM_STREAM_DELTA', {
        schemaVersion: 'llm.stream_delta.v1', llmInvocationId: 'llm-1', channel: 'content', chunkIndex: 1, text: '增长中',
      }),
      event(3, 'LLM_RESPONSE', { llmInvocationId: 'llm-1', scene: 'react_tool_ask', text: '权威正文' }),
      event(4, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '权威正文' }),
    ];

    const timeline = deriveRunTimeline(events, run({ status: 'COMPLETED' }));

    expect(timeline.items.some((item) => item.sequence === 2)).toBe(false);
    // T-08b：同一段文本作为终答只保留在 finalAnswer，不再重复进入过程项。
    expect(timeline.items.find((item) => item.kind === 'assistant')).toBeUndefined();
    expect(timeline.finalAnswer?.text).toBe('权威正文');
  });

  it('草稿清洗复用终答清洗，并抑制分片末尾的半截协议标记', () => {
    expect(sanitizeLiveAssistantText('正在处理 $$$ call_ab')).not.toMatch(/\$\$\$|call_/);
    expect(sanitizeLiveAssistantText('artifact ID art_ab12')).not.toMatch(/art_ab12|artifact/i);
    expect(sanitizeLiveAssistantText('使用 web_search 查询')).toContain('搜索网页');
  });
});

describe('T-08 X-1 终答残句与空标签', () => {
  it('空工作区改写为“工作区里还没有文件”，不留“只有 和 两个目录”', () => {
    const cleaned = sanitizeAssistantText(
      '1. 用 `workspace_list` 查看工作区：初始只有空的 `inputs/` 和 `outputs/` 两个目录，没有其他文件。',
    );
    expect(cleaned).toContain('工作区里还没有文件');
    expect(cleaned).not.toMatch(/只有\s*(?:和|与|、)|只有空的|两个目录|inputs[\\/]|outputs[\\/]/i);
  });

  it('只有目录改写为“只有输入和输出两个目录”', () => {
    const cleaned = sanitizeAssistantText('工作区里只有 `inputs/` 和 `outputs/` 两个目录。');
    expect(cleaned).toContain('只有输入和输出两个目录');
    expect(cleaned).not.toMatch(/inputs[\\/]|outputs[\\/]/i);
  });

  it('两个目录都为空时直接说工作区没有文件', () => {
    const cleaned = sanitizeAssistantText('工作区只有 `inputs/` 和 `outputs/` 两个目录，且都是空的。');
    expect(cleaned).toContain('工作区里还没有文件');
    expect(cleaned).not.toMatch(/只有输入和输出两个目录|两个目录|inputs[\\/]|outputs[\\/]/i);
  });

  it('目录 + 文件名只保留文件名，不留空槽位', () => {
    const cleaned = sanitizeAssistantText('文件已写入 `outputs/t11-w5-streaming.md`，位置在 `inputs/report.md`。');
    expect(cleaned).toContain('t11-w5-streaming.md');
    expect(cleaned).toContain('report.md');
    expect(cleaned).not.toMatch(/inputs[\\/]|outputs[\\/]|位于\s*[，。；;]/i);
  });

  it('registered: false 改写为“写入已完成”，不留“返回 。”', () => {
    expect(sanitizeAssistantText('写入后返回 `registered: false`。')).toBe('写入已完成。');
  });

  it('产物 ID / artifactId 连同空标签一起删除，保留文件名与大小', () => {
    const idOnly = sanitizeAssistantText('- 产物 ID：`9d1e900b-01ec-3dfb-970e-dfc11e122397`');
    expect(idOnly).toBe('');
    const sentence = sanitizeAssistantText(
      '用 `workspace_register` 将该文件登记为可下载产物：`artifactId` 为 `9d1e900b-01ec-3dfb-970e-dfc11e122397`，大小 1258 字节。',
    );
    expect(sentence).toContain('登记为可下载产物');
    expect(sentence).toContain('1258 字节');
    expect(sentence).not.toMatch(/artifact[\s_-]?id|9d1e900b|[:：]\s*[，。；;]/i);
    expect(sentence).not.toMatch(/产物\s*ID\s*[:：]/);
  });

  it('W5 终答样本清洗后无空标签、残句、内部路径或裸 ID', () => {
    const cleaned = sanitizeAssistantText([
      '已完成。',
      '做了什么',
      '1. 用 `workspace_list` 查看工作区：初始只有空的 `inputs/` 和 `outputs/` 两个目录，没有其他文件。',
      '2. 用 `workspace_write` 把《WhatUWish 流式验收说明》写入 `outputs/t11-w5-streaming.md`，正文分五节。',
      '写入后返回 `registered: false`。',
      '3. 用 `workspace_register` 将该文件登记为可下载产物：`artifactId` 为 `9d1e900b-01ec-3dfb-970e-dfc11e122397`，大小 1258 字节。',
      '- 产物 ID：`9d1e900b-01ec-3dfb-970e-dfc11e122397`',
      '- 位置：会话工作区 `outputs/t11-w5-streaming.md`，已在产物列表中显示。',
    ].join('\n'));

    expect(cleaned).toContain('工作区里还没有文件');
    expect(cleaned).toContain('写入已完成');
    expect(cleaned).toContain('t11-w5-streaming.md');
    expect(cleaned).not.toMatch(/只有\s*(?:和|与|、)|只有空的|两个目录|返回\s*。|产物\s*ID\s*[:：]/);
    expect(cleaned).not.toMatch(/artifact[\s_-]?id|9d1e900b|inputs[\\/]|outputs[\\/]/i);
    expect(cleaned).not.toMatch(/^[ \t]*[-•·]\s*$/m);
  });
});

describe('T-08 P1-1 失败态可读错误', () => {
  const rawError = '200 OK from POST http://127.0.0.1:18103/v1/chat/completions, but response failed with cause: java.io.IOException: chunked transfer encoding, state: READING_LENGTH';

  it('react_workflow_execute_failed 映射为用户可读文案，不暴露原始异常/内部 URL', () => {
    const timeline = deriveRunTimeline([
      event(1, 'RUN_STARTED', { status: 'RUNNING', task: '任务' }),
      event(2, 'RUN_FAILED', { status: 'FAILED', errorCode: 'react_workflow_execute_failed', errorMessage: rawError }),
    ], run({ status: 'FAILED' }));

    expect(timeline.terminal?.summary).toBe('上游模型服务连接中断，已完成的内容已保留，可稍后重试。');
    expect(JSON.stringify(timeline.terminal)).not.toMatch(/https?:\/\/|java\.|chunked|READING_LENGTH/i);
  });

  it('未知 errorCode 命中原始异常特征时整段替换为通用文案', () => {
    const timeline = deriveRunTimeline([
      event(1, 'RUN_STARTED', { status: 'RUNNING', task: '任务' }),
      event(2, 'RUN_FAILED', { status: 'FAILED', errorCode: 'UNKNOWN', errorMessage: rawError }),
    ], run({ status: 'FAILED' }));

    expect(timeline.terminal?.summary).toBe('运行没有完成，已完成的内容已保留，可稍后重试。');
    expect(JSON.stringify(timeline.terminal)).not.toMatch(/https?:\/\/|java\.|chunked/i);
  });

  it('可读 errorMessage 保持原样，不被通用文案覆盖', () => {
    const timeline = deriveRunTimeline([
      event(1, 'RUN_STARTED', { status: 'RUNNING', task: '任务' }),
      event(2, 'RUN_FAILED', { status: 'FAILED', errorCode: 'TOOL_TIMEOUT', errorMessage: '工具调用超时。' }),
    ], run({ status: 'FAILED' }));

    expect(timeline.terminal?.summary).toBe('工具调用超时。');
  });
});

describe('T-08b 终答剔除与步骤摘要', () => {
  it('toolCallCount=0 的 LLM_RESPONSE 只作为终答，不进入过程项', () => {
    const events = [
      event(1, 'RUN_STARTED', { status: 'RUNNING', task: '任务' }),
      event(2, 'TOOL_RESULT', { toolInvocationId: 'tool-1', toolName: 'workspace_read', status: 'SUCCEEDED', observation: '读取完成' }),
      event(3, 'LLM_RESPONSE', { llmInvocationId: 'llm-step', stepNo: 1, toolCallCount: 1, text: '先读取资料。' }),
      event(4, 'LLM_RESPONSE', { llmInvocationId: 'llm-final', stepNo: 2, toolCallCount: 0, text: '这是终答。' }),
      event(5, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '这是终答。' }),
    ];
    const timeline = deriveRunTimeline(events, run({ status: 'COMPLETED' }));
    expect(timeline.items.filter((item) => item.kind === 'assistant')).toMatchObject([
      { llmInvocationId: 'llm-step', text: '先读取资料。' },
    ]);
    expect(timeline.finalAnswer?.text).toBe('这是终答。');
  });

  it('旧 replay 没有 toolCallCount 时，与终答完全相同的文本从过程项去重', () => {
    const events = [
      event(1, 'RUN_STARTED', { status: 'RUNNING', task: '任务' }),
      event(2, 'LLM_RESPONSE', { llmInvocationId: 'llm-old', text: '旧数据终答。' }),
      event(3, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '旧数据终答。' }),
    ];
    const timeline = deriveRunTimeline(events, run({ status: 'COMPLETED' }));
    expect(timeline.items.some((item) => item.kind === 'assistant')).toBe(false);
    expect(timeline.finalAnswer?.text).toBe('旧数据终答。');
  });

  it('目标/结果只读取后端摘要：去参数名与内部路径，缺失时不从 observation 猜测', () => {
    const [operation] = projectRuntimeOperations([
      event(1, 'TOOL_STARTED', {
        toolInvocationId: 'tool-1', toolName: 'workspace_grep', status: 'RUNNING',
        argumentsSummary: 'pattern=满意度|节奏, path=/workspace/feedback',
      }),
      event(2, 'TOOL_RESULT', {
        toolInvocationId: 'tool-1', toolName: 'workspace_grep', status: 'SUCCEEDED',
        argumentsSummary: 'pattern=满意度|节奏, path=/workspace/feedback',
        resultSummary: '匹配 19 处：feedback.csv:12',
        observation: '原始 observation 不应进入主对话',
      }),
    ]);
    expect(toolGoalCopy(operation)).toBe('满意度、节奏、feedback');
    expect(toolInputCopy(operation)).toBeUndefined();
    expect(toolResultCopy(operation)).toBe('匹配 19 处：feedback.csv:12');
    const [withPrefix] = projectRuntimeOperations([
      event(4, 'TOOL_RESULT', { toolInvocationId: 'tool-3', toolName: 'web_search', status: 'SUCCEEDED', argumentsSummary: '搜索：课程反馈', observation: '' }),
    ]);
    expect(toolInputCopy(withPrefix)).toBe('课程反馈');
    const [jsonArgs] = projectRuntimeOperations([
      event(5, 'TOOL_STARTED', { toolInvocationId: 'tool-json', toolName: 'workspace_write', status: 'RUNNING', argumentsSummary: '{"path":"outputs/课程反馈总结.md","content":"这是不应进入主对话的正文"}' }),
    ]);
    expect(toolGoalCopy(jsonArgs)).toBe('写入文件 课程反馈总结.md');
    expect(toolInputCopy(jsonArgs)).toBe('课程反馈总结.md');
    expect(toolGoalCopy(jsonArgs)).not.toContain('这是不应进入主对话的正文');
    expect(toolGoalCopy(jsonArgs)).not.toContain('outputs/');
    const [withoutSummary] = projectRuntimeOperations([
      event(3, 'TOOL_RESULT', { toolInvocationId: 'tool-2', toolName: 'workspace_read', status: 'SUCCEEDED', observation: '只有原始观察' }),
    ]);
    expect(toolResultCopy(withoutSummary)).toBeUndefined();
  });

  it('代码工具结果只消费 resultSummary；observation 的长文本与路径不进入主对话', () => {
    const observation = 'Python 执行成功。\nstdout:\n/secret/workspace/outputs/result.txt 9,000,045,000,050,000\nstderr:\n' + 'x'.repeat(500);
    const [operation] = projectRuntimeOperations([
      event(1, 'TOOL_STARTED', {
        toolInvocationId: 'tool-code', toolName: 'code_execution', status: 'RUNNING',
        argumentsSummary: '{"source":"print(1)\\nprint(2)"}',
      }),
      event(2, 'TOOL_RESULT', {
        toolInvocationId: 'tool-code', toolName: 'code_execution', status: 'SUCCEEDED',
        resultSummary: '执行完成 · 退出码 0 · n = 300000',
        observation,
      }),
    ]);
    expect(toolGoalCopy(operation)).toBe('运行一段 Python 代码并取回输出');
    expect(toolInputCopy(operation)).toBe('Python 源码 · 2 行');
    expect(toolResultCopy(operation)).toBe('执行完成 · 退出码 0 · n = 300000');
    expect(toolResultCopy(operation)).not.toContain('/secret/');
    expect(toolResultCopy(operation)).not.toContain('9,000,045,000,050,000');
    expect(toolResultCopy(operation)).not.toContain('Python 执行成功');

    const [withoutSummary] = projectRuntimeOperations([
      event(3, 'TOOL_RESULT', {
        toolInvocationId: 'tool-code-missing', toolName: 'code_execution', status: 'SUCCEEDED',
        observation,
      }),
    ]);
    expect(toolResultCopy(withoutSummary)).toBeUndefined();

    const [failed] = projectRuntimeOperations([
      event(4, 'TOOL_RESULT', {
        toolInvocationId: 'tool-code-failed', toolName: 'code_execution', status: 'FAILED',
        errorMessage: '代码执行失败，请检查输入。', observation,
      }),
    ]);
    expect(toolResultCopy(failed)).toBe('代码执行失败，请检查输入。');
    expect(toolResultCopy(failed)).not.toContain('/secret/');

    // 实时事件的后端单行摘要不是 JSON，也要换成可读目的。
    const [liveSummary] = projectRuntimeOperations([
      event(5, 'TOOL_STARTED', {
        toolInvocationId: 'tool-live-code', toolName: 'code_execution', status: 'RUNNING',
        argumentsSummary: '执行 Python 代码',
      }),
    ]);
    expect(toolGoalCopy(liveSummary)).toBe('运行一段 Python 代码并取回输出');
    expect(toolInputCopy(liveSummary)).toBeUndefined();
  });

  it('草稿层抑制跨分片的半截工具名前缀', () => {
    expect(sanitizeLiveAssistantText('使用 web_sear')).not.toContain('web_sear');
    expect(sanitizeLiveAssistantText('使用 workspace_rea')).not.toContain('workspace_rea');
    expect(sanitizeLiveAssistantText('使用 web_search 查询')).toContain('搜索网页');
    expect(sanitizeLiveAssistantText('正常文本 work')).toContain('work');
  });
});

describe('T-20261210-57 工具家族、关键对象与行数变化', () => {
  function operationFor(
    toolName: string,
    argumentsSummary?: string,
    toolResult?: string,
    presentation?: RuntimeOperation['presentation'],
  ): RuntimeOperation {
    const [operation] = projectRuntimeOperations([
      event(1, 'TOOL_STARTED', { toolInvocationId: 'op-family', toolName, status: 'RUNNING', argumentsSummary }),
      event(2, 'TOOL_RESULT', {
        toolInvocationId: 'op-family', toolName, status: 'SUCCEEDED', argumentsSummary, observation: '',
        toolResult, presentation: presentation as never,
      }),
    ]);
    return operation;
  }

  it('按工具名归入八类家族，未知工具落到 other', () => {
    expect(toolFamily('web_search')).toBe('web-search');
    expect(toolFamily('workspace_read')).toBe('file-read');
    expect(toolFamily('workspace_edit')).toBe('file-write');
    expect(toolFamily('code_execution')).toBe('command');
    expect(toolFamily('mcp__filesystem__read')).toBe('mcp');
    expect(toolFamily('mcp_filesystem_read')).toBe('mcp');
    expect(toolFamily('task')).toBe('subagent');
    expect(toolFamily('ask_user')).toBe('ask-user');
    expect(toolFamily('report_tool')).toBe('other');
  });

  it('关键对象：文件 basename、查询词、命令规模、MCP server/tool、Agent 名与问题摘要', () => {
    expect(toolKeyObject(operationFor('workspace_read', '{"path":"outputs/report.md"}'))).toContain('report.md');
    expect(toolKeyObject(operationFor('web_search', '搜索：课程反馈'))).toBe('课程反馈');
    expect(toolKeyObject(operationFor('code_execution', '{"source":"print(1)\\nprint(2)"}'))).toBe('Python 源码 · 2 行');
    expect(toolKeyObject(operationFor('mcp__filesystem__read', '{"path":"a.md"}'))).toBe('filesystem · read');
    expect(toolKeyObject(operationFor('task', '{"agent":"reviewer","prompt":"检查计划"}'))).toBe('reviewer');
    expect(toolKeyObject(operationFor('ask_user', '{"question":"用哪个口径统计？"}'))).toBe('用哪个口径统计？');
  });

  it('T-177：ask_user 数组型参数只出人话题目与选项数量，不泄漏原始 JSON', () => {
    const args = '[{"allowOther":true,"question":"统计范围取哪一种？","options":['
      + '{"id":"all","label":"全部"},{"id":"core","label":"仅核心"}],"multiSelect":false}]';
    const operation = operationFor('ask_user', args);
    const row = askUserRowSummary(operation);
    expect(row).toContain('统计范围取哪一种？');
    expect(row).toContain('2 个选项');
    expect(row).not.toMatch(/allowOther|questions|\[|\{/);
    expect(toolGoalCopy(operation)).toContain('统计范围取哪一种？');
    expect(toolGoalCopy(operation)).not.toMatch(/allowOther|questions|\[|\{/);
    expect(toolKeyObject(operation)).toContain('统计范围取哪一种？');
  });

  it('T-177：ask_user 截断的 questions= 单行参数仍能取出题目且不回显 JSON', () => {
    const args = 'questions=[{"allowOther":true,"question":"统计范围取哪一种？","options":[{"description":…';
    const operation = operationFor('ask_user', args);
    expect(askUserRowSummary(operation)).toContain('统计范围取哪一种？');
    expect(toolGoalCopy(operation)).toContain('统计范围取哪一种？');
    expect(toolGoalCopy(operation)).not.toMatch(/allowOther|\[\{|questions=/);
  });

  it('T-177：ask_user 已回答快照按选项 label 展示，不把空 answers 当未回答', () => {
    const toolResult = JSON.stringify({
      kind: 'QUESTION',
      questions: [{ id: 'scope', header: '统计范围', question: '统计范围取哪一种？',
        options: [{ id: 'all', label: '全部' }, { id: 'core', label: '仅核心' }], multiSelect: false, allowOther: true }],
      answers: [{ questionId: 'scope', optionIds: ['all'] }],
      requestStatus: 'ANSWERED',
    });
    const operation = operationFor('ask_user', 'questions=[{"question":"统计范围取哪一种？"}]', toolResult);
    const snapshot = askUserSnapshot(operation);
    expect(snapshot?.requestStatus).toBe('ANSWERED');
    expect(snapshot?.questions[0].options.map((option) => option.label)).toEqual(['全部', '仅核心']);
    expect(askUserRowSummary(operation)).toContain('已选：全部');
  });

  it('编辑/写入行只从 toolResult/presentation 解析行数变化，缺失时不伪造', () => {
    expect(toolChangeSummary(operationFor(
      'workspace_edit', '{"path":"outputs/a.md"}',
      JSON.stringify({ files: [{ path: 'a.md', diff: '@@ -1 +1 @@\n-old\n+new\n+more' }] }),
    ))).toBe('+2 −1');
    expect(toolChangeSummary(operationFor(
      'workspace_write', '{"path":"outputs/a.md"}',
      JSON.stringify({ path: 'a.md', content: 'a\nb\nc' }),
    ))).toBe('已写入 3 行');
    expect(toolChangeSummary(operationFor('workspace_edit', '{"path":"outputs/a.md"}', '{"path":"a.md","charsBefore":10,"charsAfter":12}'))).toBeUndefined();
    expect(toolChangeSummary(operationFor('workspace_read', '{"path":"outputs/a.md"}'))).toBeUndefined();
  });

  it('presentation 中的 diff 也可解析，不读 observation', () => {
    expect(toolChangeSummary(operationFor(
      'workspace_edit', '{"path":"outputs/a.md"}', undefined,
      { kind: 'edit.diff.v1', schemaVersion: '1', data: { diff: '--- a\n+++ b\n-old\n+new' } },
    ))).toBe('+1 −1');
  });
});

describe('T-08c 运行耗时口径', () => {
  it('纯 LLM Run 用 run.startedAt 到终态时间，不用首个持久化事件算成 18ms', () => {
    const base = { ...run({ status: 'COMPLETED' }), startedAt: '2026-12-07T09:00:00.000Z', finishedAt: '2026-12-07T09:00:13.000Z' };
    const events = [
      event(1, 'RUN_STARTED', { status: 'RUNNING', task: '任务' }, { occurredAt: '2026-12-07T09:00:12.982Z' }),
      event(2, 'LLM_RESPONSE', { llmInvocationId: 'llm-1', toolCallCount: 0, text: '直接回答。' }, { occurredAt: '2026-12-07T09:00:12.990Z' }),
      event(3, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '直接回答。' }, { occurredAt: '2026-12-07T09:00:13.000Z' }),
    ];
    const timeline = deriveRunTimeline(events, base);
    expect(timeline.durationMs).toBe(13_000);
  });
});

describe('T-20261210-77 连续工具分组', () => {
  function toolItem(operationId: string, state: RuntimeOperationState, sequence: number): RunTimelineToolItem {
    return {
      kind: 'tool', sequence, actionLabel: '调用工具', artifacts: [], durationMs: null,
      operation: {
        operationId, toolName: 'workspace_read', state, lifecycleStartMissing: false,
        updatedAt: '2026-12-10T00:00:00.000Z', stages: [], artifactIds: [], isRich: false,
      },
    };
  }
  type Entry = { kind: 'tool'; item: RunTimelineToolItem } | { kind: 'assistant'; text: string };
  const toolOf = (entry: Entry) => (entry.kind === 'tool' ? entry.item : undefined);

  it('连续 3 个工具收成 1 组；单个工具不套组', () => {
    const entries: Entry[] = [
      { kind: 'tool', item: toolItem('op-1', 'SUCCEEDED', 1) },
      { kind: 'tool', item: toolItem('op-2', 'SUCCEEDED', 2) },
      { kind: 'tool', item: toolItem('op-3', 'SUCCEEDED', 3) },
    ];
    const blocks = groupConsecutiveToolEntries(entries, toolOf);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].kind).toBe('group');
    if (blocks[0].kind !== 'group') throw new Error('expected group');
    expect(blocks[0].items.map((item) => item.operation.operationId)).toEqual(['op-1', 'op-2', 'op-3']);
    expect(blocks[0].summary.count).toBe(3);

    const single = groupConsecutiveToolEntries<Entry>([{ kind: 'tool', item: toolItem('op-only', 'SUCCEEDED', 1) }], toolOf);
    expect(single).toHaveLength(1);
    expect(single[0].kind).toBe('single');
  });

  it('assistant 叙述打断分组，前后各成一组', () => {
    const entries: Entry[] = [
      { kind: 'tool', item: toolItem('op-1', 'SUCCEEDED', 1) },
      { kind: 'tool', item: toolItem('op-2', 'SUCCEEDED', 2) },
      { kind: 'assistant', text: '我继续处理。' },
      { kind: 'tool', item: toolItem('op-3', 'SUCCEEDED', 3) },
      { kind: 'tool', item: toolItem('op-4', 'SUCCEEDED', 4) },
    ];
    const blocks = groupConsecutiveToolEntries(entries, toolOf);
    expect(blocks.map((block) => block.kind)).toEqual(['group', 'single', 'group']);
    expect(screenKinds(blocks)).toEqual(['group:op-1', 'assistant', 'group:op-3']);
  });

  function screenKinds(blocks: Array<RunProcessBlock<Entry>>): string[] {
    return blocks.map((block) => {
      if (block.kind === 'group') return `group:${block.groupKey}`;
      return block.entry.kind === 'tool' ? `tool:${block.entry.item.operation.operationId}` : block.entry.kind;
    });
  }

  it('组状态只由已有 operation 状态聚合：全部 SUCCEEDED 才是已完成', () => {
    const allSucceeded = summarizeToolGroup([
      toolItem('op-1', 'SUCCEEDED', 1), toolItem('op-2', 'SUCCEEDED', 2),
    ]);
    expect(allSucceeded.state).toBe('completed');
    expect(allSucceeded.stateLabel).toBe('已完成');

    const allPartial = summarizeToolGroup([
      toolItem('op-1', 'PARTIAL_SUCCESS', 1), toolItem('op-2', 'PARTIAL_SUCCESS', 2),
    ]);
    expect(allPartial.partialCount).toBe(2);
    expect(allPartial.completedCount).toBe(0);
    expect(allPartial.stateLabel).toBe('部分完成');
    expect(allPartial.stateLabel).not.toBe('已完成');

    const mixedFailure = summarizeToolGroup([
      toolItem('op-1', 'FAILED', 1), toolItem('op-2', 'SUCCEEDED', 2),
    ]);
    expect(mixedFailure.state).toBe('partial-failure');
    expect(mixedFailure.stateLabel).toBe('部分失败');
    expect(mixedFailure.failedCount).toBe(1);
    expect(toolGroupTitle(mixedFailure)).toBe('2 个操作，1 个失败');

    const allFailed = summarizeToolGroup([toolItem('op-1', 'FAILED', 1), toolItem('op-2', 'FAILED', 2)]);
    expect(allFailed.state).toBe('failed');
    expect(allFailed.stateLabel).toBe('未完成');
    expect(allFailed.failedCount).toBe(2);

    const running = summarizeToolGroup([toolItem('op-1', 'RUNNING', 1), toolItem('op-2', 'SUCCEEDED', 2)]);
    expect(running.state).toBe('running');
    expect(running.stateLabel).toBe('执行中');
  });
});
