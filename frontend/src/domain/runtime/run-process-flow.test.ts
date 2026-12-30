import { describe, expect, it } from 'vitest';
import { deriveRunTimeline, type RunTimelineAssistantItem, type RunTimelineToolItem } from './run-timeline';
import {
  buildProcessFlow, buildProcessSummaryParts, classifyFailureText, formatProcessDuration,
  processToolLabel, truncateFailureReason, type ProcessFlow,
} from './run-process-flow';
import type { RunSummary, RuntimeEvent, RuntimeEventType } from './types';
import {
  buildNarratedProcessFixture, buildOldReplayNoStepFixture, buildRunningSilentProcessFixture,
  buildSilent65ProcessFixture, type ProcessFixture,
} from './__fixtures__/t515-process-flow-fixture';

function flowOf(fixture: ProcessFixture, nowMs?: number): { flow: ProcessFlow; timeline: ReturnType<typeof deriveRunTimeline> } {
  const timeline = deriveRunTimeline(fixture.events, fixture.run, {});
  const flow = buildProcessFlow({
    events: fixture.events,
    toolItems: timeline.items.filter((item): item is RunTimelineToolItem => item.kind === 'tool'),
    assistantItems: timeline.items.filter((item): item is RunTimelineAssistantItem => item.kind === 'assistant'),
    unknownItems: [],
    artifactsById: {},
    runStatus: fixture.run.status,
    ...(nowMs !== undefined ? { nowMs } : {}),
  });
  return { flow, timeline };
}

function syntheticEvent(
  sequence: number,
  eventType: RuntimeEventType,
  payload: RuntimeEvent['payload'],
  occurredAt = '2026-12-29T05:00:00.000Z',
): RuntimeEvent {
  return {
    schemaVersion: 'v1',
    eventId: `evt-synthetic-${sequence}`,
    sequence,
    eventType,
    occurredAt,
    sessionId: 'session-synthetic',
    runId: 'run-synthetic',
    requestId: 'request-synthetic',
    agentId: 'agent-synthetic',
    payload,
  };
}

function syntheticRun(status: RunSummary['status']): RunSummary {
  return {
    runId: 'run-synthetic', sessionId: 'session-synthetic', requestId: 'request-synthetic',
    agentId: 'agent-synthetic', task: '合成测试', status, isHistorical: true,
  };
}

describe('T-20261229-515 过程流纯视图模型：65 步模型沉默回放', () => {
  it('夹具事件结构为 259 事件 = 128 TOOL_STARTED + 128 TOOL_RESULT + 2 LLM_RESPONSE + 1 RUN_COMPLETED', () => {
    const fixture = buildSilent65ProcessFixture();
    expect(fixture.events).toHaveLength(259);
    expect(fixture.events.filter((event) => event.eventType === 'TOOL_STARTED')).toHaveLength(128);
    expect(fixture.events.filter((event) => event.eventType === 'TOOL_RESULT')).toHaveLength(128);
    expect(fixture.events.filter((event) => event.eventType === 'LLM_RESPONSE')).toHaveLength(2);
    expect(fixture.events.filter((event) => event.eventType === 'RUN_COMPLETED')).toHaveLength(1);
    expect(fixture.stats).toMatchObject({
      toolSteps: 64, operations: 128, failures: 36, durationMs: 446000,
    });
  });

  it('投影 64 个独立工具链组（不合并大组），第 1 步正文与终答各归其位，默认不展开操作', () => {
    const fixture = buildSilent65ProcessFixture();
    const { flow, timeline } = flowOf(fixture);
    expect(flow.legacy).toBe(false);
    expect(flow.batches).toHaveLength(64);
    expect(flow.batches.map((batch) => batch.groupKey)).toEqual(
      Array.from({ length: 64 }, (_, index) => `step-${index + 1}`),
    );
    expect(flow.batches.every((batch) => batch.count === 2)).toBe(true);
    expect(flow.operationCount).toBe(128);
    expect(flow.failedCount).toBe(36);
    expect(flow.stepCount).toBe(65);
    expect(flow.settledStepCount).toBe(64);
    expect(flow.currentBatchKey).toBeUndefined();

    // 64 个工具组 + 第 1 步正文 1 段；终答不在过程条目中，由 finalAnswer 单独渲染。
    expect(flow.entries.filter((entry) => entry.kind === 'toolBatch')).toHaveLength(64);
    const textEntries = flow.entries.filter((entry) => entry.kind === 'text');
    expect(textEntries).toHaveLength(1);
    expect(textEntries[0]).toMatchObject({ stepNo: 1 });
    expect(textEntries[0]?.kind === 'text' ? textEntries[0].text : '').toBe(
      '我会用已连接的浏览器搜索 B 站「Java 虚拟线程」教程，然后整理前 5 个视频的信息。',
    );
    expect(flow.entries[0]?.kind).toBe('text');
    expect(flow.entries[1]?.kind).toBe('toolBatch');
    expect(flow.entries.some((entry) => entry.kind === 'think')).toBe(false);
    expect(timeline.finalAnswer?.text).toBe(
      '已打开 B 站搜索页，但在读取结果时 OpenCLI 报告浏览器连接中断，未能核实前 5 个视频的标题、UP 主和播放量。可以重新连接浏览器后再试一次。',
    );
    expect(flow.batches[0]?.facts).toMatch(/^已执行 2 个操作 · 浏览网页 2 次/u);
    expect(flow.batches.some((batch) => batch.status === 'complete')).toBe(true);
    expect(flow.batches.some((batch) => batch.status === 'partial')).toBe(true);
    // 每个批次默认 status 为终态，非执行中：组体由 UI 默认折叠。
    expect(flow.batches.every((batch) => batch.status !== 'executing')).toBe(true);
    const serialized = JSON.stringify(flow.entries.map((entry) => entry.kind === 'text' ? entry.text
      : entry.kind === 'toolBatch' ? entry.batch.facts : ''));
    expect(serialized).not.toContain('内部观察结果不应展示');
    expect(serialized).not.toContain('第 1 轮');
  });

  it('失败聚合分类与线上脱敏口径一致：导航被拒 10 / 元素未找到隐藏 13 / 选择器语法 5 / 未知参数 2 / 连接被替换 5 / 其他原因 1', () => {
    const { flow } = flowOf(buildSilent65ProcessFixture());
    const counts = Object.fromEntries(flow.failureCategories.map((summary) => [summary.category, summary.count]));
    expect(counts).toEqual({
      '导航被拒': 10,
      '元素未找到/隐藏': 13,
      '选择器语法': 5,
      '未知参数': 2,
      '浏览器连接被替换': 5,
      '其他原因': 1,
    });
    expect(flow.failureCategories.reduce((total, summary) => total + summary.count, 0)).toBe(36);
    expect(flow.failureCategories.reduce((total, summary) => total + summary.affected.length, 0)).toBe(36);
    // 聚合按 count 降序；定位项保留原始 T-510 errorMessage 与所属批次。
    expect(flow.failureCategories[0]?.category).toBe('元素未找到/隐藏');
    expect(flow.failureCategories[1]?.category).toBe('导航被拒');
    const firstAffected = flow.failureCategories[0]?.affected[0];
    expect(firstAffected?.reason).toContain('元素不存在或不可见');
    expect(firstAffected?.stepNo).toBeGreaterThan(0);
    expect(firstAffected?.groupKey).toBe(`step-${firstAffected?.stepNo}`);
    expect(flow.failureCategories[0]?.affected.slice(0, 8)).toHaveLength(8);
  });

  it('终态摘要与批次耗时使用事实口径', () => {
    const fixture = buildSilent65ProcessFixture();
    const { flow, timeline } = flowOf(fixture);
    const parts = buildProcessSummaryParts({
      flow, runStatus: fixture.run.status, durationLabel: formatProcessDuration(timeline.durationMs),
    });
    expect(parts.join(' · ')).toBe('已完成 65 步 · 128 个操作 · 36 个失败 · 446 s');
    expect(parts.join(' · ')).not.toContain('第');
    const totalBatchDuration = flow.batches.reduce((total, batch) => total + (batch.durationMs ?? 0), 0);
    expect(Math.round(totalBatchDuration / 1000)).toBe(446);
    const sample = flow.batches[0];
    expect(sample?.durationMs).toBeGreaterThan(0);
    expect(formatProcessDuration(sample?.durationMs)).toMatch(/^\d+\.\d s$/);
  });

  it('失败原因确定性分类覆盖六类规则、errorCode 回退与“其他原因”兜底', () => {
    expect(classifyFailureText('Pre-navigation to https://example.com failed: Navigation rejected')).toBe('导航被拒');
    expect(classifyFailureText('元素不存在或不可见：.item')).toBe('元素未找到/隐藏');
    expect(classifyFailureText('选择器语法无效：>> nth=2')).toBe('选择器语法');
    expect(classifyFailureText("unknown option '-f'")).toBe('未知参数');
    expect(classifyFailureText('browser relay connection replaced')).toBe('浏览器连接被替换');
    expect(classifyFailureText('OpenCLI 超时：操作未完成', undefined, 'browser_timeout')).toBe('超时');
    expect(classifyFailureText('element not found')).toBe('元素未找到/隐藏');
    expect(classifyFailureText('something odd', undefined, 'invalid_selector')).toBe('选择器语法');
    expect(classifyFailureText('页面脚本执行异常')).toBe('其他原因');
    expect(classifyFailureText(undefined, undefined, undefined)).toBe('其他原因');
    expect(truncateFailureReason('一'.repeat(80))).toHaveLength(60);
    expect(truncateFailureReason('短原因')).toBe('短原因');
    expect(formatProcessDuration(0)).toBeUndefined();
    expect(formatProcessDuration(8600)).toBe('8.6 s');
    expect(formatProcessDuration(446000)).toBe('446 s');
    expect(processToolLabel('browser')).toBe('浏览网页');
    expect(processToolLabel('workspace_read')).toBe('读取文件');
    expect(processToolLabel('unknown_custom_tool')).toBe('unknown_custom_tool');
  });
});

describe('T-20261229-515 过程流纯视图模型：有正文/思考的 8 步夹具', () => {
  it('思考/正文/工具组严格按 sequence 穿插，思考 3 条、正文 7 段、工具批次 7 个', () => {
    const fixture = buildNarratedProcessFixture();
    const { flow, timeline } = flowOf(fixture);
    expect(flow.legacy).toBe(false);
    expect(flow.batches).toHaveLength(7);
    expect(flow.operationCount).toBe(13);
    expect(flow.failedCount).toBe(2);
    expect(flow.stepCount).toBe(8);
    const thinks = flow.entries.filter((entry) => entry.kind === 'think');
    const texts = flow.entries.filter((entry) => entry.kind === 'text');
    expect(thinks).toHaveLength(3);
    expect(texts).toHaveLength(7);
    expect(thinks.map((entry) => entry.kind === 'think' ? entry.stepNo : null)).toEqual([1, 2, 4]);
    expect(thinks.map((entry) => entry.kind === 'think' ? formatProcessDuration(entry.durationMs) : null))
      .toEqual(['2.4 s', '3.1 s', '1.9 s']);
    expect(flow.entries.map((entry) => entry.kind)).toEqual([
      'think', 'text', 'toolBatch', 'think', 'text', 'toolBatch',
      'text', 'toolBatch', 'think', 'text', 'toolBatch',
      'text', 'toolBatch', 'text', 'toolBatch', 'text', 'toolBatch',
    ]);
    // 同一步内思考在正文前，正文在工具组前；整组按 stepNo 递增。
    const step1 = flow.entries.filter((entry) => entry.stepNo === 1).map((entry) => entry.kind);
    expect(step1).toEqual(['think', 'text', 'toolBatch']);
    const step3 = flow.entries.filter((entry) => entry.stepNo === 3).map((entry) => entry.kind);
    expect(step3).toEqual(['text', 'toolBatch']);
    // 思考原文与正文分开，不改写成正文。
    const firstThink = thinks[0];
    expect(firstThink?.kind === 'think' ? firstThink.text : '').toContain('先确认浏览器连接');
    expect(texts[0]?.kind === 'text' ? texts[0].text : '').toBe('我会先用已连接的浏览器打开 B 站搜索页，再逐条读取结果。');
    expect(flow.entries.some((entry) => entry.kind === 'text' && entry.text.includes('先确认浏览器连接'))).toBe(false);
    // 终答是第 8 步，不属于工具组；不产生第 8 个工具批次。
    expect(timeline.finalAnswer?.text).toContain('已整理前 5 个视频');
    const summary = buildProcessSummaryParts({
      flow, runStatus: fixture.run.status, durationLabel: formatProcessDuration(timeline.durationMs),
    });
    expect(summary.join(' · ')).toBe('已完成 8 步 · 13 个操作 · 2 个失败 · 58 s');
    expect(Object.fromEntries(flow.failureCategories.map((summary) => [summary.category, summary.count])))
      .toEqual({ '选择器语法': 1, '元素未找到/隐藏': 1 });
  });

  it('单工具组与单步多工具并行：不拆组、不隐藏单工具组', () => {
    const { flow } = flowOf(buildNarratedProcessFixture());
    const singleStep3 = flow.batches.find((batch) => batch.stepNo === 3);
    expect(singleStep3?.count).toBe(1);
    expect(singleStep3?.facts).toBe('已执行 1 个操作 · 浏览网页 1 次 · 1 失败');
    expect(singleStep3?.status).toBe('failed');
    const singleStep7 = flow.batches.find((batch) => batch.stepNo === 7);
    expect(singleStep7?.count).toBe(1);
    expect(singleStep7?.facts).toBe('已执行 1 个操作 · 读取文件 1 次');
    const parallelStep2 = flow.batches.find((batch) => batch.stepNo === 2);
    expect(parallelStep2?.count).toBe(3);
    expect(parallelStep2?.toolSummary).toBe('浏览网页 3 次');
    const mixedStep6 = flow.batches.find((batch) => batch.stepNo === 6);
    expect(mixedStep6?.count).toBe(2);
    expect(mixedStep6?.facts).toBe('已执行 2 个操作 · 浏览网页 1 次、写入文件 1 次');
  });
});

describe('T-20261229-515 过程流纯视图模型：运行中 / 旧回放 / 边界合成', () => {
  it('运行中：26 步/50 操作/14 失败已结算，第 27 步当前组展开且显示正在调用', () => {
    const nowMs = Date.parse('2026-12-29T06:03:12.000Z');
    const fixture = buildRunningSilentProcessFixture({ nowMs });
    const { flow } = flowOf(fixture, nowMs);
    expect(flow.legacy).toBe(false);
    expect(flow.batches).toHaveLength(27);
    expect(flow.settledStepCount).toBe(26);
    expect(flow.settledOperationCount).toBe(50);
    expect(flow.failedCount).toBe(14);
    expect(flow.currentBatchKey).toBe('step-27');
    const current = flow.batches.find((batch) => batch.groupKey === 'step-27');
    expect(current?.status).toBe('executing');
    expect(current?.isCurrent).toBe(true);
    expect(current?.facts).toBe('正在执行 · 正在调用 浏览网页');
    expect(current?.durationMs).toBe(8600);
    expect(formatProcessDuration(current?.durationMs)).toBe('8.6 s');
    expect(current?.items.map((item) => item.operation.state)).toEqual(['SUCCEEDED', 'RUNNING']);
    expect(flow.batches.slice(0, 26).every((batch) => !batch.isCurrent && batch.status !== 'executing')).toBe(true);
    const summary = buildProcessSummaryParts({
      flow, runStatus: fixture.run.status, durationLabel: '192 s',
    });
    expect(summary.join(' · ')).toBe('运行中 · 已完成 26 步 · 50 个操作 · 14 个失败 · 192 s');
    expect(summary.join(' · ')).not.toMatch(/%|第\s*\d+\s*轮/u);
  });

  it('旧回放无 stepNo：legacy 降级、无工具组/无聚合，摘要只写操作数与失败数', () => {
    const fixture = buildOldReplayNoStepFixture();
    const { flow, timeline } = flowOf(fixture);
    expect(flow.legacy).toBe(true);
    expect(flow.batches).toEqual([]);
    expect(flow.entries).toEqual([]);
    expect(flow.stepCount).toBe(0);
    expect(flow.operationCount).toBe(6);
    expect(flow.failedCount).toBe(1);
    expect(flow.failureCategories).toEqual([]);
    const summary = buildProcessSummaryParts({
      flow, runStatus: fixture.run.status, durationLabel: formatProcessDuration(timeline.durationMs),
    });
    expect(summary.join(' · ')).toBe('已完成 6 个操作 · 1 个失败 · 21 s');
    expect(summary.join(' · ')).not.toMatch(/步|轮|第/u);
    expect(timeline.items.filter((item) => item.kind === 'assistant')).toHaveLength(2);
  });

  it('运行中/失败/停止摘要与工具组状态（含 stopped 操作与 0 失败省略）', () => {
    const base = Date.parse('2026-12-29T05:00:00.000Z');
    const at = (offset: number) => new Date(base + offset).toISOString();
    const cancelledEvents: RuntimeEvent[] = [
      syntheticEvent(1, 'RUN_STARTED', { status: 'RUNNING', task: '停止测试' }, at(0)),
      syntheticEvent(2, 'TOOL_STARTED', {
        toolInvocationId: 'op-c1', toolName: 'browser', status: 'RUNNING', stepNo: 1,
        argumentsSummary: '打开示例页',
      }, at(0)),
      syntheticEvent(3, 'TOOL_RESULT', {
        toolInvocationId: 'op-c1', toolName: 'browser', status: 'SUCCEEDED', stepNo: 1,
        argumentsSummary: '打开示例页', resultSummary: '完成', observation: '内部观察结果不应展示',
      }, at(1500)),
      syntheticEvent(4, 'TOOL_STARTED', {
        toolInvocationId: 'op-c2', toolName: 'browser', status: 'RUNNING', stepNo: 2,
        argumentsSummary: '读取页面',
      }, at(1600)),
    ];
    const cancelledRun = syntheticRun('CANCELLED');
    const cancelledTimeline = deriveRunTimeline(cancelledEvents, cancelledRun, {});
    const cancelledFlow = buildProcessFlow({
      events: cancelledEvents,
      toolItems: cancelledTimeline.items.filter((item): item is RunTimelineToolItem => item.kind === 'tool'),
      assistantItems: [],
      unknownItems: [],
      runStatus: cancelledRun.status,
    });
    expect(cancelledFlow.batches).toHaveLength(2);
    const stopped = cancelledFlow.batches[1];
    expect(stopped?.status).toBe('stopped');
    expect(stopped?.facts).toBe('已停止 · 1 个操作 · 浏览网页 1 次');
    expect(stopped?.items[0]?.operation.state).toBe('RUNNING');
    expect(cancelledFlow.settledStepCount).toBe(1);
    expect(buildProcessSummaryParts({
      flow: cancelledFlow, runStatus: 'CANCELLED', durationLabel: '1.6 s',
    }).join(' · ')).toBe('已停止 · 已完成 1 步 · 1 个操作 · 1.6 s');

    const failedEvents: RuntimeEvent[] = [
      syntheticEvent(1, 'RUN_STARTED', { status: 'RUNNING', task: '失败测试' }, at(0)),
      syntheticEvent(2, 'TOOL_STARTED', {
        toolInvocationId: 'op-f1', toolName: 'browser', status: 'RUNNING', stepNo: 1,
        argumentsSummary: '打开示例页',
      }, at(0)),
      syntheticEvent(3, 'TOOL_RESULT', {
        toolInvocationId: 'op-f1', toolName: 'browser', status: 'FAILED', stepNo: 1,
        argumentsSummary: '打开示例页', resultSummary: 'Pre-navigation failed: Navigation rejected',
        errorCode: 'opencli_execution_failed', errorMessage: 'Pre-navigation failed: Navigation rejected',
        observation: '内部观察结果不应展示',
      }, at(1200)),
    ];
    const failedRun = syntheticRun('FAILED');
    const failedTimeline = deriveRunTimeline(failedEvents, failedRun, {});
    const failedFlow = buildProcessFlow({
      events: failedEvents,
      toolItems: failedTimeline.items.filter((item): item is RunTimelineToolItem => item.kind === 'tool'),
      assistantItems: [],
      unknownItems: [],
      runStatus: failedRun.status,
    });
    const failedBatch = failedFlow.batches[0];
    expect(failedBatch?.status).toBe('failed');
    expect(failedBatch?.facts).toBe('已执行 1 个操作 · 浏览网页 1 次 · 1 失败');
    expect(failedFlow.failureCategories).toHaveLength(1);
    expect(failedFlow.failureCategories[0]?.category).toBe('导航被拒');
    expect(buildProcessSummaryParts({
      flow: failedFlow, runStatus: 'FAILED', durationLabel: '1.2 s',
    }).join(' · ')).toBe('运行失败 · 已完成 1 步 · 1 个操作 · 1 个失败 · 1.2 s');
  });

  it('单工具批次与并行同 stepNo 工具归入同一组', () => {
    const base = Date.parse('2026-12-29T05:10:00.000Z');
    const at = (offset: number) => new Date(base + offset).toISOString();
    const events: RuntimeEvent[] = [
      syntheticEvent(1, 'LLM_RESPONSE', {
        llmInvocationId: 'llm-1', stepNo: 1, scene: 'react-think', text: '先打开页面。', toolCallCount: 2,
      }, at(0)),
      syntheticEvent(2, 'TOOL_STARTED', {
        toolInvocationId: 'op-p1', toolName: 'browser', status: 'RUNNING', stepNo: 1,
        argumentsSummary: '打开示例页',
      }, at(0)),
      syntheticEvent(3, 'TOOL_STARTED', {
        toolInvocationId: 'op-p2', toolName: 'workspace_read', status: 'RUNNING', stepNo: 1,
        argumentsSummary: '读取 notes.md',
      }, at(0)),
      syntheticEvent(4, 'TOOL_RESULT', {
        toolInvocationId: 'op-p1', toolName: 'browser', status: 'SUCCEEDED', stepNo: 1,
        argumentsSummary: '打开示例页', resultSummary: '已打开', observation: '观察',
      }, at(600)),
      syntheticEvent(5, 'TOOL_RESULT', {
        toolInvocationId: 'op-p2', toolName: 'workspace_read', status: 'SUCCEEDED', stepNo: 1,
        argumentsSummary: '读取 notes.md', resultSummary: '读取完成', observation: '观察',
      }, at(1200)),
      syntheticEvent(6, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成。' }, at(1200)),
    ];
    const run = syntheticRun('COMPLETED');
    const timeline = deriveRunTimeline(events, run, {});
    const flow = buildProcessFlow({
      events,
      toolItems: timeline.items.filter((item): item is RunTimelineToolItem => item.kind === 'tool'),
      assistantItems: timeline.items.filter((item): item is RunTimelineAssistantItem => item.kind === 'assistant'),
      unknownItems: [],
      runStatus: run.status,
    });
    expect(flow.batches).toHaveLength(1);
    expect(flow.batches[0]?.count).toBe(2);
    expect(flow.batches[0]?.facts).toBe('已执行 2 个操作 · 浏览网页 1 次、读取文件 1 次');
    expect(flow.batches[0]?.durationMs).toBe(1200);
    expect(flow.entries.map((entry) => entry.kind)).toEqual(['text', 'toolBatch']);
    expect(buildProcessSummaryParts({
      flow, runStatus: 'COMPLETED', durationLabel: '1.2 s',
    }).join(' · ')).toBe('已完成 1 步 · 2 个操作 · 1.2 s');
  });

  it('部分事件有 stepNo 部分没有：无法归属的操作进入末尾「未标注步骤」分组', () => {
    const base = Date.parse('2026-12-29T05:20:00.000Z');
    const at = (offset: number) => new Date(base + offset).toISOString();
    const events: RuntimeEvent[] = [
      syntheticEvent(1, 'LLM_RESPONSE', {
        llmInvocationId: 'llm-1', stepNo: 1, scene: 'react-think', text: '第一步。', toolCallCount: 1,
      }, at(0)),
      syntheticEvent(2, 'TOOL_STARTED', {
        toolInvocationId: 'op-1', toolName: 'browser', status: 'RUNNING', stepNo: 1,
        argumentsSummary: '打开示例页',
      }, at(0)),
      syntheticEvent(3, 'TOOL_RESULT', {
        toolInvocationId: 'op-1', toolName: 'browser', status: 'SUCCEEDED', stepNo: 1,
        argumentsSummary: '打开示例页', resultSummary: '完成', observation: '观察',
      }, at(500)),
      syntheticEvent(4, 'TOOL_STARTED', {
        toolInvocationId: 'op-2', toolName: 'workspace_list', status: 'RUNNING',
        argumentsSummary: '列出工作区文件',
      }, at(600)),
      syntheticEvent(5, 'TOOL_RESULT', {
        toolInvocationId: 'op-2', toolName: 'workspace_list', status: 'SUCCEEDED',
        argumentsSummary: '列出工作区文件', resultSummary: '2 个文件', observation: '观察',
      }, at(900)),
    ];
    const run = syntheticRun('COMPLETED');
    const timeline = deriveRunTimeline(events, run, {});
    const flow = buildProcessFlow({
      events,
      toolItems: timeline.items.filter((item): item is RunTimelineToolItem => item.kind === 'tool'),
      assistantItems: timeline.items.filter((item): item is RunTimelineAssistantItem => item.kind === 'assistant'),
      unknownItems: [],
      runStatus: run.status,
    });
    expect(flow.legacy).toBe(false);
    expect(flow.batches.map((batch) => batch.groupKey)).toEqual(['step-1', 'unspecified']);
    const unspecified = flow.batches[1];
    expect(unspecified?.stepNo).toBeNull();
    expect(unspecified?.facts).toBe('未标注步骤 · 1 个操作 · 列出工作区 1 次');
    expect(flow.entries.at(-1)?.kind).toBe('toolBatch');
  });
});
