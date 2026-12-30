import type { RunSummary, RuntimeEvent, RuntimeEventType } from '../types';

/**
 * T-20261229-515 过程流可读性夹具（脱敏 / 合成）。
 * - buildSilent65ProcessFixture：259 事件 = 128 TOOL_STARTED + 128 TOOL_RESULT + 2 LLM_RESPONSE + 1 RUN_COMPLETED，
 *   64 个含工具 stepNo、36 个失败（分类与脱敏线上一致：导航被拒 10 / 元素未找到-隐藏 13 / 选择器语法 5 /
 *   未知参数 2 / 浏览器连接被替换 5 / 其他原因 1），总耗时 446 s。
 * - buildNarratedProcessFixture：8 步、13 操作、2 失败、58 s；3 条思考、7 段中间正文、7 个工具批次。
 * - buildRunningSilentProcessFixture：已完成 26 步 / 50 操作 / 14 失败 / 192 s；当前第 27 步（1 成功 + 1 进行中）。
 * - buildOldReplayNoStepFixture：无 stepNo 旧回放，6 操作 / 1 失败 / 21 s，2 条叙述。
 */

export interface ProcessFixtureOptions {
  sessionId?: string;
  runId?: string;
  requestId?: string;
  agentId?: string;
  task?: string;
  nowMs?: number;
}

export interface ProcessFixture {
  run: RunSummary;
  events: RuntimeEvent[];
}

const DEFAULT_SESSION = 'session-t515';
const DEFAULT_AGENT = 'agent-t515';
const DEFAULT_TASK = '用已连接的浏览器在 B 站搜索「Java 虚拟线程」教程，整理前 5 个视频的标题、UP 主和播放量。';
const OBSERVATION_MARKER = '内部观察结果不应展示';

const FAIL_DEFS: Record<string, { category: string; code: string; message: string }> = {
  nav: {
    category: '导航被拒',
    code: 'opencli_execution_failed',
    message: 'OpenCLI 退出码 1：COMMAND_EXEC — Pre-navigation to https://www.bilibili.com failed: Navigation rejected',
  },
  elem: {
    category: '元素未找到/隐藏',
    code: 'opencli_execution_failed',
    message: 'OpenCLI 退出码 1：COMMAND_EXEC — 元素不存在或不可见：.video-list-item:nth-child(3)',
  },
  selector: {
    category: '选择器语法',
    code: 'invalid_selector',
    message: 'OpenCLI 退出码 1：COMMAND_EXEC — 选择器语法无效：>> nth=2（仅支持原生 CSS）',
  },
  unknown: {
    category: '未知参数',
    code: 'opencli_execution_failed',
    message: "OpenCLI 退出码 1：COMMAND_EXEC — unknown option '-f'",
  },
  relay: {
    category: '浏览器连接被替换',
    code: 'browser_relay_replaced',
    message: 'OpenCLI 退出码 1：COMMAND_EXEC — browser relay connection replaced',
  },
  timeout: {
    category: '超时',
    code: 'browser_timeout',
    message: 'OpenCLI 超时：浏览操作在 30 秒内未完成',
  },
  other: {
    category: '其他原因',
    code: 'opencli_execution_failed',
    message: 'OpenCLI 退出码 1：COMMAND_EXEC — 页面脚本执行异常',
  },
};

const BROWSER_SUMMARIES = [
  '打开 https://www.bilibili.com', '搜索「Java 虚拟线程」教程', '读取搜索结果页', '读取视频卡片 #1',
  '读取视频卡片 #2', '读取视频卡片 #3', '截图搜索结果页', '滚动加载更多结果', '检查页面元素结构',
  '点击筛选按钮', '读取视频卡片 #4', '读取视频卡片 #5',
];

const TOOL_SUMMARIES: Record<string, string> = {
  browser: '打开 https://www.bilibili.com',
  workspace_list: '列出工作区文件',
  workspace_read: '读取 outputs/notes.md',
  skill_view: '查看技能 opencli-browser',
  bash: '执行命令 ls outputs',
  workspace_write: '写入 outputs/bilibili-java-virtual-threads.md',
};

function event<T extends RuntimeEvent['payload']>(
  identity: { sessionId: string; runId: string; requestId: string; agentId: string },
  sequence: number,
  eventType: RuntimeEventType,
  occurredAtMs: number,
  payload: T,
): RuntimeEvent {
  return {
    schemaVersion: 'v1',
    eventId: `${identity.runId}-evt-${sequence}`,
    sequence,
    eventType,
    occurredAt: new Date(occurredAtMs).toISOString(),
    sessionId: identity.sessionId,
    runId: identity.runId,
    requestId: identity.requestId,
    agentId: identity.agentId,
    payload,
  };
}

function identityOf(options: ProcessFixtureOptions, defaultRunId: string) {
  const sessionId = options.sessionId ?? DEFAULT_SESSION;
  const runId = options.runId ?? defaultRunId;
  return {
    sessionId,
    runId,
    requestId: options.requestId ?? `request-${runId}`,
    agentId: options.agentId ?? DEFAULT_AGENT,
  };
}

function runSummaryOf(
  identity: ReturnType<typeof identityOf>,
  task: string,
  summary: string,
  startedAtMs: number,
  finishedAtMs: number,
  status: RunSummary['status'] = 'COMPLETED',
  isHistorical = true,
): RunSummary {
  return {
    runId: identity.runId,
    sessionId: identity.sessionId,
    requestId: identity.requestId,
    agentId: identity.agentId,
    task,
    status,
    startedAt: new Date(startedAtMs).toISOString(),
    finishedAt: new Date(finishedAtMs).toISOString(),
    summary: status === 'COMPLETED' ? summary : undefined,
    isHistorical,
  };
}

function shuffled<T>(values: readonly T[], seed: number): T[] {
  const result = values.slice();
  let state = seed;
  for (let index = result.length - 1; index > 0; index -= 1) {
    state = (state * 1664525 + 1013904223) >>> 0;
    const swap = state % (index + 1);
    const current = result[index]!;
    result[index] = result[swap]!;
    result[swap] = current;
  }
  return result;
}

function normalizeDurations(durations: number[], totalMs: number): number[] {
  const sum = durations.reduce((total, value) => total + value, 0) || 1;
  let used = 0;
  return durations.map((duration, index) => {
    if (index === durations.length - 1) return Math.max(100, totalMs - used);
    const normalized = Math.max(100, Math.round(duration * totalMs / sum / 100) * 100);
    used += normalized;
    return normalized;
  });
}

const SILENT65_FIRST_TEXT = '我会用已连接的浏览器搜索 B 站「Java 虚拟线程」教程，然后整理前 5 个视频的信息。';
const SILENT65_FINAL_TEXT = '已打开 B 站搜索页，但在读取结果时 OpenCLI 报告浏览器连接中断，未能核实前 5 个视频的标题、UP 主和播放量。可以重新连接浏览器后再试一次。';

export interface Silent65ProcessFixture extends ProcessFixture {
  stats: {
    events: number;
    toolStarted: number;
    toolResult: number;
    llmResponse: number;
    runCompleted: number;
    toolSteps: number;
    operations: number;
    failures: number;
    durationMs: number;
    failureCategories: Record<string, number>;
  };
}

/**
 * 65 步模型全程沉默回放。64 个含工具 stepNo 各 2 个操作（共 128），第 65 步为终答；
 * 36 个失败分布在 36 个不同批次，分类与线上脱敏统计一致。
 */
export function buildSilent65ProcessFixture(options: ProcessFixtureOptions = {}): Silent65ProcessFixture {
  const identity = identityOf(options, 'run-t515-silent65');
  const task = options.task ?? DEFAULT_TASK;
  const base = Date.parse('2026-12-29T02:00:00.000Z');
  const totalMs = 446000;
  const stepCount = 64;

  const toolPair = (step: number): [string, string] => {
    if (step === 1) return ['browser', 'browser'];
    if (step === 2) return ['browser', 'skill_view'];
    if (step === 3) return ['browser', 'workspace_list'];
    if (step === 4) return ['browser', 'workspace_read'];
    if (step === 5) return ['browser', 'bash'];
    if (step === 6) return ['browser', 'skill_view'];
    if (step === 7) return ['workspace_list', 'browser'];
    if (step === 8) return ['skill_view', 'browser'];
    return ['browser', 'browser'];
  };

  const failKeys: string[] = [];
  for (let index = 0; index < 10; index += 1) failKeys.push('nav');
  for (let index = 0; index < 13; index += 1) failKeys.push('elem');
  for (let index = 0; index < 5; index += 1) failKeys.push('selector');
  for (let index = 0; index < 2; index += 1) failKeys.push('unknown');
  for (let index = 0; index < 5; index += 1) failKeys.push('relay');
  failKeys.push('other');
  const shuffledFailKeys = shuffled(failKeys, 20261229);
  const failingSteps = shuffled(Array.from({ length: stepCount }, (_, index) => index + 1), 5152026)
    .slice(0, 36)
    .sort((left, right) => left - right);
  const failKeyByStep = new Map<number, string>();
  failingSteps.forEach((step, index) => failKeyByStep.set(step, shuffledFailKeys[index]!));

  const rawDurations = Array.from({ length: stepCount }, (_, index) => 5200 + ((index * 1117) % 3800));
  const stepDurations = normalizeDurations(rawDurations, totalMs);

  const events: RuntimeEvent[] = [];
  let sequence = 0;
  let stepStart = base;
  let opIndex = 0;

  sequence += 1;
  events.push(event(identity, sequence, 'LLM_RESPONSE', base, {
    llmInvocationId: 'llm-t515-s65-1',
    stepNo: 1,
    scene: 'react-think',
    text: SILENT65_FIRST_TEXT,
    toolCallCount: 2,
  }));

  for (let step = 1; step <= stepCount; step += 1) {
    const tools = toolPair(step);
    const duration = stepDurations[step - 1]!;
    const stepEnd = step === stepCount ? base + totalMs : stepStart + duration;
    const failKey = failKeyByStep.get(step);
    const browserIndexes = tools.map((tool, index) => (tool === 'browser' ? index : -1)).filter((index) => index >= 0);
    const failIndex = failKey ? browserIndexes[step % Math.max(1, browserIndexes.length)] ?? 0 : -1;

    tools.forEach((tool, index) => {
      opIndex += 1;
      const toolInvocationId = `t515-s65-op-${String(opIndex).padStart(3, '0')}`;
      const opStart = Math.round(stepStart + (stepEnd - stepStart) * (index / tools.length));
      const opEnd = index === tools.length - 1
        ? stepEnd
        : Math.round(stepStart + (stepEnd - stepStart) * ((index + 1) / tools.length));
      const failing = index === failIndex && failKey;
      const failure = failing ? FAIL_DEFS[failKey] : undefined;
      const summary = tool === 'browser'
        ? BROWSER_SUMMARIES[opIndex % BROWSER_SUMMARIES.length]!
        : TOOL_SUMMARIES[tool] ?? tool;

      sequence += 1;
      events.push(event(identity, sequence, 'TOOL_STARTED', opStart, {
        toolInvocationId,
        toolName: tool,
        status: 'RUNNING',
        stepNo: step,
        dispatchOrder: index + 1,
        argumentsSummary: summary,
      }));
      sequence += 1;
      events.push(event(identity, sequence, 'TOOL_RESULT', opEnd, {
        toolInvocationId,
        toolName: tool,
        status: failure ? 'FAILED' : 'SUCCEEDED',
        stepNo: step,
        dispatchOrder: index + 1,
        argumentsSummary: summary,
        resultSummary: failure ? failure.message : '结果摘要已脱敏',
        observation: OBSERVATION_MARKER,
        toolResult: null,
        ...(failure ? { errorCode: failure.code, errorMessage: failure.message } : {}),
      }));
    });
    stepStart = stepEnd;
  }

  sequence += 1;
  events.push(event(identity, sequence, 'LLM_RESPONSE', base + totalMs, {
    llmInvocationId: 'llm-t515-s65-final',
    stepNo: 65,
    scene: 'summary',
    text: SILENT65_FINAL_TEXT,
    toolCallCount: 0,
  }));
  sequence += 1;
  events.push(event(identity, sequence, 'RUN_COMPLETED', base + totalMs, {
    status: 'COMPLETED',
    summary: SILENT65_FINAL_TEXT,
    artifactIds: [],
  }));

  const run = runSummaryOf(identity, task, SILENT65_FINAL_TEXT, base, base + totalMs);
  const failureCategories: Record<string, number> = {};
  events.forEach((item) => {
    if (item.eventType !== 'TOOL_RESULT') return;
    const payload = item.payload as { status?: string; errorMessage?: string };
    if (payload.status !== 'FAILED') return;
    const key = Object.entries(FAIL_DEFS).find(([, def]) => def.message === payload.errorMessage)?.[1].category ?? '其他原因';
    failureCategories[key] = (failureCategories[key] ?? 0) + 1;
  });

  return {
    run,
    events,
    stats: {
      events: events.length,
      toolStarted: events.filter((item) => item.eventType === 'TOOL_STARTED').length,
      toolResult: events.filter((item) => item.eventType === 'TOOL_RESULT').length,
      llmResponse: events.filter((item) => item.eventType === 'LLM_RESPONSE').length,
      runCompleted: events.filter((item) => item.eventType === 'RUN_COMPLETED').length,
      toolSteps: stepCount,
      operations: opIndex,
      failures: failKeys.length,
      durationMs: totalMs,
      failureCategories,
    },
  };
}

const NARRATED_FINAL_TEXT = '已整理前 5 个视频的标题、UP 主和播放量，并写入产物文件。过程中有 2 次浏览器读取失败，已换用稳定选择器补齐。';

export function buildNarratedProcessFixture(options: ProcessFixtureOptions = {}): ProcessFixture {
  const identity = identityOf(options, 'run-t515-narrated');
  const task = options.task ?? DEFAULT_TASK;
  const base = Date.parse('2026-12-29T03:00:00.000Z');
  const totalMs = 58000;

  interface NarratedStep {
    stepNo: number;
    reasoning?: { text: string; durationMs: number };
    text?: string;
    ops: Array<{ tool: string; summary: string; failKey?: string }>;
  }

  const steps: NarratedStep[] = [
    {
      stepNo: 1,
      reasoning: { text: '先确认浏览器连接与搜索页可访问，再决定用结构化提取还是截图读取。', durationMs: 2400 },
      text: '我会先用已连接的浏览器打开 B 站搜索页，再逐条读取结果。',
      ops: [
        { tool: 'browser', summary: '打开 https://www.bilibili.com' },
        { tool: 'browser', summary: '搜索「Java 虚拟线程」教程' },
      ],
    },
    {
      stepNo: 2,
      reasoning: { text: '搜索结果页可能包含多个卡片，优先读取标题、UP 主和播放量字段。', durationMs: 3100 },
      text: '搜索页已打开，接下来读取前 5 个视频卡片。',
      ops: [
        { tool: 'browser', summary: '读取搜索结果页' },
        { tool: 'browser', summary: '读取视频卡片 #1' },
        { tool: 'browser', summary: '读取视频卡片 #2' },
      ],
    },
    {
      stepNo: 3,
      text: '列表结构与预期不同，改为先检查页面的元素结构。',
      ops: [{ tool: 'browser', summary: '选择器语法', failKey: 'selector' }],
    },
    {
      stepNo: 4,
      reasoning: { text: '改用稳定的列表选择器重新读取，并逐条确认字段。', durationMs: 1900 },
      text: '改用稳定的列表选择器重新读取。',
      ops: [
        { tool: 'browser', summary: '元素未找到/隐藏', failKey: 'elem' },
        { tool: 'browser', summary: '读取视频卡片 #3' },
      ],
    },
    {
      stepNo: 5,
      text: '前 5 条结果已读取到 4 条，补齐第 5 条。',
      ops: [
        { tool: 'browser', summary: '读取视频卡片 #4' },
        { tool: 'browser', summary: '读取视频卡片 #5' },
      ],
    },
    {
      stepNo: 6,
      text: '整理标题、UP 主和播放量，写入产物文件。',
      ops: [
        { tool: 'browser', summary: '读取播放量字段' },
        { tool: 'workspace_write', summary: '写入 outputs/bilibili-java-virtual-threads.md' },
      ],
    },
    {
      stepNo: 7,
      text: '结果文件已生成，核对一下内容是否完整。',
      ops: [{ tool: 'workspace_read', summary: '读取 outputs/bilibili-java-virtual-threads.md' }],
    },
  ];
  const spans = [6000, 9000, 6000, 7500, 8500, 13400, 7600];

  const events: RuntimeEvent[] = [];
  let sequence = 0;
  sequence += 1;
  events.push(event(identity, sequence, 'RUN_STARTED', base, { status: 'RUNNING', task }));

  let stepStart = base;
  steps.forEach((step, index) => {
    const span = spans[index]!;
    const stepEnd = stepStart + span;
    if (step.reasoning) {
      sequence += 1;
      events.push(event(identity, sequence, 'LLM_REASONING', stepStart, {
        llmInvocationId: `llm-t515-narr-${step.stepNo}`,
        stepNo: step.stepNo,
        scene: 'llm_reasoning',
        text: step.reasoning.text,
        durationMs: step.reasoning.durationMs,
      }));
    }
    if (step.text) {
      sequence += 1;
      events.push(event(identity, sequence, 'LLM_RESPONSE', stepStart, {
        llmInvocationId: `llm-t515-narr-${step.stepNo}`,
        stepNo: step.stepNo,
        scene: 'react-think',
        text: step.text,
        toolCallCount: step.ops.length,
      }));
    }
    step.ops.forEach((op, opIndex) => {
      const toolInvocationId = `t515-narr-s${step.stepNo}-op${opIndex + 1}`;
      const opStart = Math.round(stepStart + (stepEnd - stepStart) * (opIndex / step.ops.length));
      const opEnd = Math.round(stepStart + (stepEnd - stepStart) * ((opIndex + 1) / step.ops.length));
      const failure = op.failKey ? FAIL_DEFS[op.failKey] : undefined;
      sequence += 1;
      events.push(event(identity, sequence, 'TOOL_STARTED', opStart, {
        toolInvocationId,
        toolName: op.tool,
        status: 'RUNNING',
        stepNo: step.stepNo,
        dispatchOrder: opIndex + 1,
        argumentsSummary: op.summary,
      }));
      sequence += 1;
      events.push(event(identity, sequence, 'TOOL_RESULT', opEnd, {
        toolInvocationId,
        toolName: op.tool,
        status: failure ? 'FAILED' : 'SUCCEEDED',
        stepNo: step.stepNo,
        dispatchOrder: opIndex + 1,
        argumentsSummary: op.summary,
        resultSummary: failure ? failure.message : '结果摘要已脱敏',
        observation: OBSERVATION_MARKER,
        toolResult: null,
        ...(failure ? { errorCode: failure.code, errorMessage: failure.message } : {}),
      }));
    });
    stepStart = stepEnd;
  });

  sequence += 1;
  events.push(event(identity, sequence, 'LLM_RESPONSE', base + totalMs, {
    llmInvocationId: 'llm-t515-narr-final',
    stepNo: 8,
    scene: 'summary',
    text: NARRATED_FINAL_TEXT,
    toolCallCount: 0,
  }));
  sequence += 1;
  events.push(event(identity, sequence, 'RUN_COMPLETED', base + totalMs, {
    status: 'COMPLETED',
    summary: NARRATED_FINAL_TEXT,
    artifactIds: [],
  }));

  return {
    run: runSummaryOf(identity, task, NARRATED_FINAL_TEXT, base, base + totalMs),
    events,
  };
}

export interface RunningSilentProcessFixture extends ProcessFixture {
  nowMs: number;
  stats: {
    settledSteps: number;
    settledOperations: number;
    failures: number;
    currentStep: number;
    elapsedMs: number;
    currentBatchElapsedMs: number;
  };
}

/**
 * 运行中模型沉默样本：已完成 26 步 / 50 操作 / 14 失败，耗时 192 s；第 27 步 2 个操作（1 成功 + 1 进行中）。
 * 夹具时间相对 nowMs 生成：run.startedAt = now - 192 s，当前批开始于 now - 8.6 s。
 */
export function buildRunningSilentProcessFixture(options: ProcessFixtureOptions = {}): RunningSilentProcessFixture {
  const identity = identityOf(options, 'run-t515-running');
  const task = options.task ?? DEFAULT_TASK;
  const nowMs = options.nowMs ?? Date.now();
  const elapsedMs = 192000;
  const currentBatchElapsedMs = 8600;
  const base = nowMs - elapsedMs;
  const settledSpan = elapsedMs - currentBatchElapsedMs;

  const counts = [3, ...Array.from({ length: 22 }, () => 2), 1, 1, 1];
  const failKeys = ['nav', 'nav', 'nav', 'nav', 'elem', 'elem', 'elem', 'elem', 'elem',
    'selector', 'selector', 'unknown', 'relay', 'relay'];

  const rawDurations = counts.map((_, index) => 5600 + ((index * 1337) % 2600));
  const stepDurations = normalizeDurations(rawDurations, settledSpan);

  interface SettledOp { step: number; index: number; start: number; end: number; failing?: string }
  const settledOps: SettledOp[] = [];
  let cursor = base;
  counts.forEach((count, stepIndex) => {
    const span = stepDurations[stepIndex]!;
    const stepEnd = cursor + span;
    for (let index = 0; index < count; index += 1) {
      settledOps.push({
        step: stepIndex + 1,
        index,
        start: Math.round(cursor + span * (index / count)),
        end: Math.round(cursor + span * ((index + 1) / count)),
      });
    }
    cursor = stepEnd;
  });
  failKeys.forEach((key, index) => {
    const target = settledOps[Math.floor((index + 0.5) * settledOps.length / failKeys.length)];
    if (target) target.failing = key;
  });

  const events: RuntimeEvent[] = [];
  let sequence = 0;
  sequence += 1;
  events.push(event(identity, sequence, 'RUN_STARTED', base, { status: 'RUNNING', task }));

  let globalOp = 0;
  let emittedStep = 0;
  settledOps.forEach((op) => {
    if (op.step !== emittedStep) emittedStep = op.step;
    globalOp += 1;
    const toolInvocationId = `t515-run-op-${String(globalOp).padStart(3, '0')}`;
    const summary = BROWSER_SUMMARIES[globalOp % BROWSER_SUMMARIES.length]!;
    const failure = op.failing ? FAIL_DEFS[op.failing] : undefined;
    sequence += 1;
    events.push(event(identity, sequence, 'TOOL_STARTED', op.start, {
      toolInvocationId,
      toolName: 'browser',
      status: 'RUNNING',
      stepNo: op.step,
      dispatchOrder: op.index + 1,
      argumentsSummary: summary,
    }));
    sequence += 1;
    events.push(event(identity, sequence, 'TOOL_RESULT', op.end, {
      toolInvocationId,
      toolName: 'browser',
      status: failure ? 'FAILED' : 'SUCCEEDED',
      stepNo: op.step,
      dispatchOrder: op.index + 1,
      argumentsSummary: summary,
      resultSummary: failure ? failure.message : '结果摘要已脱敏',
      observation: OBSERVATION_MARKER,
      toolResult: null,
      ...(failure ? { errorCode: failure.code, errorMessage: failure.message } : {}),
    }));
  });

  const currentStart = nowMs - currentBatchElapsedMs;
  const currentStep = 27;
  const successStart = currentStart;
  const successEnd = currentStart + 2000;
  const runningStart = successEnd;
  sequence += 1;
  events.push(event(identity, sequence, 'TOOL_STARTED', successStart, {
    toolInvocationId: 't515-run-op-051',
    toolName: 'browser',
    status: 'RUNNING',
    stepNo: currentStep,
    dispatchOrder: 1,
    argumentsSummary: BROWSER_SUMMARIES[0]!,
  }));
  sequence += 1;
  events.push(event(identity, sequence, 'TOOL_RESULT', successEnd, {
    toolInvocationId: 't515-run-op-051',
    toolName: 'browser',
    status: 'SUCCEEDED',
    stepNo: currentStep,
    dispatchOrder: 1,
    argumentsSummary: BROWSER_SUMMARIES[0]!,
    resultSummary: '结果摘要已脱敏',
    observation: OBSERVATION_MARKER,
    toolResult: null,
  }));
  sequence += 1;
  events.push(event(identity, sequence, 'TOOL_STARTED', runningStart, {
    toolInvocationId: 't515-run-op-052',
    toolName: 'browser',
    status: 'RUNNING',
    stepNo: currentStep,
    dispatchOrder: 2,
    argumentsSummary: BROWSER_SUMMARIES[1]!,
  }));

  const run: RunSummary = {
    runId: identity.runId,
    sessionId: identity.sessionId,
    requestId: identity.requestId,
    agentId: identity.agentId,
    task,
    status: 'RUNNING',
    startedAt: new Date(base).toISOString(),
    isHistorical: true,
  };

  return {
    run,
    events,
    nowMs,
    stats: {
      settledSteps: 26,
      settledOperations: 50,
      failures: failKeys.length,
      currentStep,
      elapsedMs,
      currentBatchElapsedMs,
    },
  };
}

const OLD_REPLAY_FINAL = '已读取示例页面并写入 summary.md。';

/** 无 stepNo 旧回放：6 操作 / 1 失败 / 21 s / 2 条叙述。 */
export function buildOldReplayNoStepFixture(options: ProcessFixtureOptions = {}): ProcessFixture {
  const identity = identityOf(options, 'run-t515-old-replay');
  const task = options.task ?? '读取示例页面并整理工作区文件。';
  const base = Date.parse('2026-12-29T04:00:00.000Z');
  const totalMs = 21000;

  const events: RuntimeEvent[] = [];
  let sequence = 0;
  let cursor = base;

  const pushText = (text: string) => {
    sequence += 1;
    events.push(event(identity, sequence, 'LLM_RESPONSE', cursor, {
      llmInvocationId: `llm-t515-old-${sequence}`,
      scene: 'react-think',
      text,
    }));
  };
  const pushOp = (toolInvocationId: string, toolName: string, summary: string, durationMs: number, failure?: keyof typeof FAIL_DEFS) => {
    const start = cursor;
    const end = cursor + durationMs;
    const def = failure ? FAIL_DEFS[failure] : undefined;
    sequence += 1;
    events.push(event(identity, sequence, 'TOOL_STARTED', start, {
      toolInvocationId, toolName, status: 'RUNNING', argumentsSummary: summary,
    }));
    sequence += 1;
    events.push(event(identity, sequence, 'TOOL_RESULT', end, {
      toolInvocationId,
      toolName,
      status: def ? 'FAILED' : 'SUCCEEDED',
      argumentsSummary: summary,
      resultSummary: def ? def.message : '结果摘要已脱敏',
      observation: OBSERVATION_MARKER,
      toolResult: null,
      ...(def ? { errorCode: def.code, errorMessage: def.message } : {}),
    }));
    cursor = end;
  };

  sequence += 1;
  events.push(event(identity, sequence, 'RUN_STARTED', base, { status: 'RUNNING', task }));
  pushText('我先看一下工作区文件。');
  pushOp('t515-old-op-1', 'workspace_list', '列出工作区文件', 2200);
  pushOp('t515-old-op-2', 'workspace_read', '读取 notes.md', 3300);
  pushText('现在读取目标页面。');
  pushOp('t515-old-op-3', 'browser', '打开 https://example.com', 1900, 'unknown');
  pushOp('t515-old-op-4', 'browser', '打开 https://example.com', 4800);
  pushOp('t515-old-op-5', 'browser', '读取页面正文', 3800);
  pushOp('t515-old-op-6', 'workspace_write', '写入 summary.md', 5000);
  const finished = cursor;
  sequence += 1;
  events.push(event(identity, sequence, 'LLM_RESPONSE', finished, {
    llmInvocationId: 'llm-t515-old-final',
    scene: 'summary',
    text: OLD_REPLAY_FINAL,
    toolCallCount: 0,
  }));
  sequence += 1;
  events.push(event(identity, sequence, 'RUN_COMPLETED', finished, {
    status: 'COMPLETED',
    summary: OLD_REPLAY_FINAL,
    artifactIds: [],
  }));

  return {
    run: runSummaryOf(identity, task, OLD_REPLAY_FINAL, base, Math.max(base + totalMs, finished)),
    events,
  };
}
