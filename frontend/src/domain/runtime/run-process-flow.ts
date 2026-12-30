import type { ArtifactReference, LlmResponsePayload, RunSummary, RuntimeEvent } from './types';
import type {
  RunTimelineAssistantItem,
  RunTimelineToolItem,
  RunTimelineUnknownPresentationItem,
} from './run-timeline';
import { sanitizeAssistantText, toolActionLabels } from './run-timeline';
import type { RuntimeOperation } from './runtime-operation';

/**
 * T-20261229-515（D-107 方向 C）：过程流纯视图模型。
 * 只消费现有 Runtime Event / Replay 字段（stepNo、parentLlmInvocationId、LLM_REASONING、
 * LLM_RESPONSE、TOOL_STARTED/RESULT），不读 observation，不新增事件字段。
 */

export const PROCESS_FAILURE_CATEGORIES = [
  '导航被拒',
  '元素未找到/隐藏',
  '选择器语法',
  '未知参数',
  '浏览器连接被替换',
  '超时',
  '其他原因',
] as const;

export type ProcessFailureCategory = (typeof PROCESS_FAILURE_CATEGORIES)[number];

/**
 * 工具动作人话映射（spec §3.3）。仅覆盖主对话过程事实口径；其他已登记工具回退
 * toolActionLabels 的人话动作，未知工具才保留 toolName。
 */
export const processToolLabels: Record<string, string> = {
  browser: '浏览网页',
  workspace_list: '列出工作区',
  workspace_read: '读取文件',
  skill_view: '查看技能',
  bash: '执行命令',
  workspace_write: '写入文件',
};

export function processToolLabel(toolName: string): string {
  return processToolLabels[toolName] ?? toolActionLabels[toolName] ?? toolName;
}

export interface ProcessToolCount {
  label: string;
  count: number;
}

/** 按出现顺序聚合工具种类；最多列 3 种，其余以“等 N 种”收口。 */
export function processToolCounts(lines: readonly string[]): ProcessToolCount[] {
  const order: string[] = [];
  const counts = new Map<string, number>();
  lines.forEach((line) => {
    const label = line.trim() || '工具';
    if (!counts.has(label)) {
      order.push(label);
      counts.set(label, 0);
    }
    counts.set(label, (counts.get(label) ?? 0) + 1);
  });
  return order.map((label) => ({ label, count: counts.get(label) ?? 0 }));
}

export function processToolCountsText(counts: readonly ProcessToolCount[]): string {
  const shown = counts.slice(0, 3).map((item) => `${item.label} ${item.count} 次`);
  if (counts.length > 3) shown.push(`等 ${counts.length} 种`);
  return shown.join('、');
}

/** 过程耗时口径：<60s 保留 1 位小数，>=60s 取整秒；无有效值或 0 不显示。 */
export function formatProcessDuration(durationMs: number | null | undefined): string | undefined {
  if (durationMs === null || durationMs === undefined || !Number.isFinite(durationMs) || durationMs <= 0) {
    return undefined;
  }
  const seconds = durationMs / 1000;
  if (seconds < 60) return `${Math.round(seconds * 10) / 10} s`;
  return `${Math.round(seconds)} s`;
}

/** 失败原因确定性归类：先匹配原始文本（errorMessage/resultSummary），未命中再看 errorCode。 */
export function classifyFailureText(
  errorMessage?: string | null,
  resultSummary?: string | null,
  errorCode?: string | null,
): ProcessFailureCategory {
  const message = `${errorMessage ?? ''} ${resultSummary ?? ''}`;
  if (/Navigation rejected|Pre-navigation/i.test(message)) return '导航被拒';
  if (/元素不存在|元素隐藏|元素未找到|不可见|not found|not visible/i.test(message)) return '元素未找到/隐藏';
  if (/选择器语法|invalid_selector|selector/i.test(message)) return '选择器语法';
  if (/unknown option|Unknown option/i.test(message)) return '未知参数';
  if (/browser relay connection replaced/i.test(message)) return '浏览器连接被替换';
  if (/timeout|timed out|browser_timeout/i.test(message)) return '超时';
  const code = errorCode ?? '';
  if (/navigation[_-]?rejected|pre[_-]?navigation/i.test(code)) return '导航被拒';
  if (/element[_-]?not[_-]?found|not[_-]?visible/i.test(code)) return '元素未找到/隐藏';
  if (/invalid[_-]?selector/i.test(code)) return '选择器语法';
  if (/unknown[_-]?option/i.test(code)) return '未知参数';
  if (/relay[_-]?(connection[_-]?)?replaced|browser[_-]?relay/i.test(code)) return '浏览器连接被替换';
  if (/timeout|timed[_-]?out/i.test(code)) return '超时';
  return '其他原因';
}

export function classifyFailure(
  operation: Pick<RuntimeOperation, 'errorMessage' | 'resultSummary' | 'errorCode'>,
): ProcessFailureCategory {
  return classifyFailureText(operation.errorMessage, operation.resultSummary, operation.errorCode);
}

export type ProcessBatchStatus = 'complete' | 'partial' | 'failed' | 'executing' | 'stopped';

export interface ProcessToolBatch {
  groupKey: string;
  /** null 表示事件缺少 stepNo 且无法归属的「未标注步骤」批次。 */
  stepNo: number | null;
  items: RunTimelineToolItem[];
  sequence: number;
  count: number;
  failedCount: number;
  successCount: number;
  runningCount: number;
  stoppedCount: number;
  status: ProcessBatchStatus;
  toolCounts: ProcessToolCount[];
  toolSummary: string;
  /** 组头事实摘要（不含右侧耗时）。 */
  facts: string;
  durationMs: number | null;
  isCurrent: boolean;
  currentActionLabel?: string;
}

export interface ProcessFlowThinkEntry {
  kind: 'think';
  sequence: number;
  stepNo: number | null;
  llmInvocationId?: string;
  text: string;
  durationMs?: number;
}

export interface ProcessFlowTextEntry {
  kind: 'text';
  sequence: number;
  stepNo: number | null;
  llmInvocationId?: string;
  text: string;
}

export interface ProcessFlowBatchEntry {
  kind: 'toolBatch';
  sequence: number;
  stepNo: number | null;
  batch: ProcessToolBatch;
}

export interface ProcessFlowUnknownEntry {
  kind: 'unknown';
  sequence: number;
  stepNo: null;
  item: RunTimelineUnknownPresentationItem;
}

export type ProcessFlowEntry =
  | ProcessFlowThinkEntry
  | ProcessFlowTextEntry
  | ProcessFlowBatchEntry
  | ProcessFlowUnknownEntry;

export interface ProcessFailureAffected {
  category: ProcessFailureCategory;
  stepNo: number | null;
  groupKey: string;
  operationId: string;
  /** 原始原因（T-510 errorMessage 优先；定位列表展示时截断，title 全文）。 */
  reason: string;
  toolSummary: string;
  batchFacts: string;
}

export interface ProcessFailureCategorySummary {
  category: ProcessFailureCategory;
  count: number;
  affected: ProcessFailureAffected[];
}

export interface ProcessFlow {
  legacy: boolean;
  entries: ProcessFlowEntry[];
  batches: ProcessToolBatch[];
  stepCount: number;
  settledStepCount: number;
  operationCount: number;
  settledOperationCount: number;
  failedCount: number;
  settledFailedCount: number;
  failureCategories: ProcessFailureCategorySummary[];
  currentBatchKey?: string;
}

export interface BuildProcessFlowInput {
  events: readonly RuntimeEvent[];
  toolItems: readonly RunTimelineToolItem[];
  assistantItems?: readonly RunTimelineAssistantItem[];
  unknownItems?: readonly RunTimelineUnknownPresentationItem[];
  artifactsById?: Record<string, ArtifactReference>;
  runStatus: RunSummary['status'];
  nowMs?: number;
  /** 仅历史回放（默认）在全程无 stepNo 时降级为旧操作列表；活跃运行等待首个 stepNo 期间不切模式。 */
  historical?: boolean;
}

function validStepNo(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

function timestampMs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function orderedEvents(events: readonly RuntimeEvent[]): RuntimeEvent[] {
  const seen = new Set<string>();
  return events
    .filter((event) => {
      if (!event?.eventId || seen.has(event.eventId)) return false;
      seen.add(event.eventId);
      return true;
    })
    .slice()
    .sort((left, right) => left.sequence - right.sequence
      || (timestampMs(left.occurredAt) ?? 0) - (timestampMs(right.occurredAt) ?? 0)
      || left.eventId.localeCompare(right.eventId));
}

function eventStepNo(event: RuntimeEvent): number | null {
  return validStepNo((event.payload as { stepNo?: unknown }).stepNo);
}

function operationInvocationId(operation: RuntimeOperation): string | undefined {
  return operation.parentLlmInvocationId?.trim() || undefined;
}

function operationFailureReasonForLocator(operation: RuntimeOperation): string {
  const raw = operation.errorMessage?.trim();
  if (raw) return raw;
  const summary = operation.resultSummary?.trim();
  if (summary) return summary;
  const code = operation.errorCode?.trim();
  return code || '其他原因';
}

interface OperationTime {
  startMs: number | null;
  endMs: number | null;
}

function collectOperationTimes(events: readonly RuntimeEvent[]): Map<string, OperationTime> {
  const times = new Map<string, OperationTime>();
  const touch = (operationId: string): OperationTime => {
    let entry = times.get(operationId);
    if (!entry) {
      entry = { startMs: null, endMs: null };
      times.set(operationId, entry);
    }
    return entry;
  };
  events.forEach((event) => {
    if (event.eventType !== 'TOOL_STARTED' && event.eventType !== 'TOOL_PROGRESS' && event.eventType !== 'TOOL_RESULT') return;
    const operationId = (event.payload as { toolInvocationId?: string }).toolInvocationId;
    if (!operationId) return;
    const at = timestampMs(event.occurredAt);
    if (at === null) return;
    const entry = touch(operationId);
    if (entry.startMs === null || at < entry.startMs) entry.startMs = at;
    if (entry.endMs === null || at > entry.endMs) entry.endMs = at;
  });
  return times;
}

function batchDurationMs(
  items: readonly RunTimelineToolItem[],
  times: Map<string, OperationTime>,
  executing: boolean,
  nowMs: number | undefined,
): number | null {
  let first: number | null = null;
  let last: number | null = null;
  items.forEach((item) => {
    const fromEvents = times.get(item.operation.operationId);
    const started = fromEvents?.startMs ?? timestampMs(item.operation.startedAt);
    const updated = fromEvents?.endMs ?? timestampMs(item.operation.updatedAt);
    if (started !== null && (first === null || started < first)) first = started;
    if (updated !== null && (last === null || updated > last)) last = updated;
  });
  if (executing && nowMs !== undefined && first !== null) {
    if (last === null || nowMs > last) last = nowMs;
  }
  if (first !== null && last !== null && last - first > 0) return last - first;
  const summed = items.reduce((total, item) => total + (item.durationMs ?? 0), 0);
  return summed > 0 ? summed : null;
}

function isActiveRunStatus(status: RunSummary['status']): boolean {
  return status === 'CONNECTING' || status === 'RUNNING';
}

/**
 * 构建方向 C 过程流。整个 Run 无任何有效 stepNo 时走旧回放降级（legacy=true：
 * 不生成工具链组/失败聚合，条目与摘要回退现有操作列表）。
 */
export function buildProcessFlow(input: BuildProcessFlowInput): ProcessFlow {
  const {
    events, toolItems, assistantItems = [], unknownItems = [], artifactsById = {}, runStatus, nowMs,
    historical = true,
  } = input;
  const ordered = orderedEvents(events);
  const artifacts = artifactsById;

  const invocationStep = new Map<string, number>();
  const responseStepBySequence = new Map<number, number>();
  const failedSteps = new Set<number>();
  let maxStepNo = 0;
  let hasValidStepNo = false;
  let lastSequence = 0;

  ordered.forEach((event) => {
    lastSequence = Math.max(lastSequence, event.sequence);
    if (event.eventType !== 'LLM_RESPONSE' && event.eventType !== 'LLM_REASONING'
      && event.eventType !== 'LLM_FAILED' && event.eventType !== 'TOOL_STARTED' && event.eventType !== 'TOOL_RESULT') return;
    const stepNo = eventStepNo(event);
    if (stepNo !== null) {
      hasValidStepNo = true;
      maxStepNo = Math.max(maxStepNo, stepNo);
    }
    if (event.eventType === 'LLM_RESPONSE') {
      const payload = event.payload as LlmResponsePayload;
      if (stepNo !== null) {
        responseStepBySequence.set(event.sequence, stepNo);
        if (payload.llmInvocationId) invocationStep.set(payload.llmInvocationId, stepNo);
      }
    }
    if (event.eventType === 'LLM_REASONING') {
      const payload = event.payload as LlmResponsePayload;
      if (stepNo !== null && payload.llmInvocationId) invocationStep.set(payload.llmInvocationId, stepNo);
    }
    if (event.eventType === 'LLM_FAILED' && stepNo !== null) failedSteps.add(stepNo);
  });

  toolItems.forEach((item) => {
    const direct = validStepNo(item.operation.stepNo);
    const inherited = direct ?? validStepNo(invocationStep.get(operationInvocationId(item.operation) ?? ''));
    if (inherited !== null) {
      hasValidStepNo = true;
      maxStepNo = Math.max(maxStepNo, inherited);
    }
  });

  const operationCount = toolItems.length;
  const failedCount = toolItems.filter((item) => item.operation.state === 'FAILED').length;

  if (!hasValidStepNo && historical) {
    return {
      legacy: true,
      entries: [],
      batches: [],
      stepCount: 0,
      settledStepCount: 0,
      operationCount,
      settledOperationCount: operationCount,
      failedCount,
      settledFailedCount: failedCount,
      failureCategories: [],
    };
  }

  const times = collectOperationTimes(ordered);
  const active = isActiveRunStatus(runStatus);
  const resolvedStep = (operation: RuntimeOperation): number | null => validStepNo(operation.stepNo)
    ?? validStepNo(invocationStep.get(operationInvocationId(operation) ?? ''));

  const batchesByStep = new Map<number, RunTimelineToolItem[]>();
  const unassigned: RunTimelineToolItem[] = [];
  toolItems.forEach((item) => {
    const stepNo = resolvedStep(item.operation);
    if (stepNo === null) {
      unassigned.push(item);
      return;
    }
    const list = batchesByStep.get(stepNo);
    if (list) list.push(item);
    else batchesByStep.set(stepNo, [item]);
  });

  const stepNumbers = [...batchesByStep.keys()].sort((left, right) => left - right);
  const candidateSteps = unassigned.length > 0 ? [...stepNumbers, null] : stepNumbers;

  interface DraftBatch extends ProcessToolBatch {
    activeRunning: boolean;
  }
  const batchDrafts: DraftBatch[] = candidateSteps.map((stepNo) => {
    const items = (stepNo === null ? unassigned : batchesByStep.get(stepNo) ?? [])
      .slice()
      .sort((left, right) => left.sequence - right.sequence
        || left.operation.operationId.localeCompare(right.operation.operationId));
    const failed = items.filter((item) => item.operation.state === 'FAILED').length;
    const success = items.filter((item) => item.operation.state === 'SUCCEEDED' || item.operation.state === 'PARTIAL_SUCCESS').length;
    const running = items.filter((item) => item.operation.state === 'RUNNING').length;
    const stopped = runStatus === 'CANCELLED' ? running : 0;
    const toolCounts = processToolCounts(items.map((item) => processToolLabel(item.operation.toolName)));
    const toolSummary = processToolCountsText(toolCounts);
    const groupKey = stepNo === null ? 'unspecified' : `step-${stepNo}`;
    const sequence = stepNo === null
      ? lastSequence + 1
      : Math.min(...items.map((item) => item.sequence));
    return {
      groupKey,
      stepNo,
      items,
      sequence,
      count: items.length,
      failedCount: failed,
      successCount: success,
      runningCount: running,
      stoppedCount: stopped,
      status: 'complete',
      toolCounts,
      toolSummary,
      facts: '',
      durationMs: null,
      isCurrent: false,
      activeRunning: active && running > 0,
    };
  });

  const currentCandidates = batchDrafts.filter((batch) => batch.activeRunning);
  const currentBatchKey = currentCandidates.length > 0
    ? currentCandidates
      .slice()
      .sort((left, right) => (left.stepNo ?? Number.MAX_SAFE_INTEGER) - (right.stepNo ?? Number.MAX_SAFE_INTEGER)
        || left.sequence - right.sequence)
      .at(-1)?.groupKey
    : undefined;

  const batches: ProcessToolBatch[] = batchDrafts.map((draft) => {
    const isCurrent = draft.groupKey === currentBatchKey;
    const runningOp = draft.items.find((item) => item.operation.state === 'RUNNING');
    let status: ProcessBatchStatus = 'complete';
    if (isCurrent) status = 'executing';
    else if (runStatus === 'CANCELLED' && (draft.stoppedCount > 0 || draft.runningCount > 0)) status = 'stopped';
    else if (draft.runningCount > 0 && active) status = 'executing';
    else if (draft.failedCount > 0 && draft.successCount > 0) status = 'partial';
    else if (draft.failedCount > 0) status = 'failed';
    else if (draft.runningCount > 0 && runStatus === 'CANCELLED') status = 'stopped';

    let facts: string;
    if (status === 'executing') {
      const action = runningOp ? processToolLabel(runningOp.operation.toolName) : undefined;
      facts = action ? `正在执行 · 正在调用 ${action}` : '正在执行';
    } else if (status === 'stopped') {
      facts = [`已停止`, `${draft.count} 个操作`, draft.toolSummary].filter(Boolean).join(' · ');
    } else {
      const operationHead = draft.stepNo === null
        ? `未标注步骤 · ${draft.count} 个操作`
        : `已执行 ${draft.count} 个操作`;
      facts = [operationHead, draft.toolSummary, draft.failedCount > 0 ? `${draft.failedCount} 失败` : '']
        .filter(Boolean)
        .join(' · ');
    }
    const durationMs = batchDurationMs(draft.items, times, status === 'executing', nowMs);
    return {
      groupKey: draft.groupKey,
      stepNo: draft.stepNo,
      items: draft.items,
      sequence: draft.sequence,
      count: draft.count,
      failedCount: draft.failedCount,
      successCount: draft.successCount,
      runningCount: draft.runningCount,
      stoppedCount: draft.stoppedCount,
      status,
      toolCounts: draft.toolCounts,
      toolSummary: draft.toolSummary,
      facts,
      durationMs,
      isCurrent,
      ...(runningOp ? { currentActionLabel: processToolLabel(runningOp.operation.toolName) } : {}),
    };
  });

  const stepEntries = new Map<number, ProcessFlowEntry[]>();
  const addStepEntry = (stepNo: number | null, entry: ProcessFlowEntry) => {
    if (stepNo === null) return;
    const list = stepEntries.get(stepNo);
    if (list) list.push(entry);
    else stepEntries.set(stepNo, [entry]);
  };

  ordered.forEach((event) => {
    if (event.eventType !== 'LLM_REASONING') return;
    const payload = event.payload as LlmResponsePayload;
    const text = sanitizeAssistantText(payload.text ?? '', artifacts);
    if (!text) return;
    const duration = typeof payload.durationMs === 'number' && Number.isFinite(payload.durationMs) && payload.durationMs >= 0
      ? payload.durationMs
      : undefined;
    const stepNo = validStepNo(payload.stepNo);
    addStepEntry(stepNo, {
      kind: 'think',
      sequence: event.sequence,
      stepNo,
      ...(payload.llmInvocationId ? { llmInvocationId: payload.llmInvocationId } : {}),
      text,
      ...(duration !== undefined ? { durationMs: duration } : {}),
    });
  });

  const unassignedEntries: ProcessFlowEntry[] = [];
  assistantItems.forEach((item) => {
    const stepNo = responseStepBySequence.get(item.sequence)
      ?? validStepNo(item.llmInvocationId ? invocationStep.get(item.llmInvocationId) : undefined);
    const entry: ProcessFlowTextEntry = {
      kind: 'text',
      sequence: item.sequence,
      stepNo,
      ...(item.llmInvocationId ? { llmInvocationId: item.llmInvocationId } : {}),
      text: item.text,
    };
    if (stepNo === null) unassignedEntries.push(entry);
    else addStepEntry(stepNo, entry);
  });

  batches.forEach((batch) => {
    const entry: ProcessFlowBatchEntry = {
      kind: 'toolBatch',
      sequence: batch.sequence,
      stepNo: batch.stepNo,
      batch,
    };
    if (batch.stepNo === null) unassignedEntries.push(entry);
    else addStepEntry(batch.stepNo, entry);
  });

  const rank: Record<ProcessFlowEntry['kind'], number> = { think: 0, text: 1, toolBatch: 2, unknown: 3 };
  const compareEntry = (left: ProcessFlowEntry, right: ProcessFlowEntry) => left.sequence - right.sequence
    || rank[left.kind] - rank[right.kind]
    || (left.stepNo ?? Number.MAX_SAFE_INTEGER) - (right.stepNo ?? Number.MAX_SAFE_INTEGER);

  const entries: ProcessFlowEntry[] = [];
  [...stepEntries.keys()].sort((left, right) => left - right).forEach((stepNo) => {
    const list = stepEntries.get(stepNo);
    if (list) entries.push(...list.slice().sort(compareEntry));
  });
  entries.push(...unassignedEntries.slice().sort(compareEntry));

  unknownItems.forEach((item) => {
    entries.push({
      kind: 'unknown',
      sequence: item.sequence,
      stepNo: null,
      item,
    });
  });
  entries.sort(compareEntry);

  const failureMap = new Map<ProcessFailureCategory, ProcessFailureCategorySummary>();
  batches.forEach((batch) => {
    batch.items.forEach((item) => {
      if (item.operation.state !== 'FAILED') return;
      const category = classifyFailure(item.operation);
      let summary = failureMap.get(category);
      if (!summary) {
        summary = { category, count: 0, affected: [] };
        failureMap.set(category, summary);
      }
      summary.count += 1;
      summary.affected.push({
        category,
        stepNo: batch.stepNo,
        groupKey: batch.groupKey,
        operationId: item.operation.operationId,
        reason: operationFailureReasonForLocator(item.operation),
        toolSummary: batch.toolSummary,
        batchFacts: batch.facts,
      });
    });
  });
  const failureCategories = [...failureMap.values()].sort((left, right) => right.count - left.count
    || left.category.localeCompare(right.category, 'zh-Hans-CN'));

  const settledBatches = batches.filter((batch) => batch.status !== 'executing' && batch.status !== 'stopped');
  const settledOperationCount = settledBatches.reduce((total, batch) => total + batch.count, 0);
  const settledFailedCount = settledBatches.reduce((total, batch) => total + batch.failedCount, 0);

  const stepState = new Map<number, { hasEntry: boolean; unsettled: boolean }>();
  const touchStep = (stepNo: number) => {
    let state = stepState.get(stepNo);
    if (!state) {
      state = { hasEntry: false, unsettled: false };
      stepState.set(stepNo, state);
    }
    return state;
  };
  entries.forEach((entry) => {
    if (entry.stepNo === null) return;
    const state = touchStep(entry.stepNo);
    state.hasEntry = true;
    if (entry.kind === 'toolBatch' && (entry.batch.status === 'executing' || entry.batch.status === 'stopped')) {
      state.unsettled = true;
    }
  });
  failedSteps.forEach((stepNo) => {
    const state = touchStep(stepNo);
    state.hasEntry = true;
    state.unsettled = true;
  });
  let settledStepCount = 0;
  stepState.forEach((state) => {
    if (state.hasEntry && !state.unsettled) settledStepCount += 1;
  });

  return {
    legacy: false,
    entries,
    batches,
    stepCount: Math.max(maxStepNo, 0),
    settledStepCount,
    operationCount,
    settledOperationCount,
    failedCount,
    settledFailedCount,
    failureCategories,
    ...(currentBatchKey ? { currentBatchKey } : {}),
  };
}

export interface ProcessSummaryInput {
  flow: ProcessFlow;
  runStatus: RunSummary['status'];
  durationLabel?: string;
  waiting?: boolean;
  settledQuestionLabel?: string;
  authBlocked?: boolean;
}

/**
 * 运行摘要事实口径（spec §3.5 / §6）：
 * - 运行中（有 stepNo）：运行中 · 已完成 N 步 · M 个操作 · [K 个失败] · T
 * - 完成：已完成 N 步 · M 个操作 · [K 个失败] · T（0 工具：直接回答 · T）
 * - 失败：运行失败 · 已完成 N 步 · M 个操作 · [K 个失败] · T
 * - 停止：已停止 · 已完成 N 步 · M 个操作 · [K 个失败] · T
 * - 旧回放/无 stepNo：不写“步”，仅 正在运行 / 已完成 N 个操作 ...
 */
export function buildProcessSummaryParts(input: ProcessSummaryInput): string[] {
  const { flow, runStatus, durationLabel, waiting, settledQuestionLabel, authBlocked } = input;
  if (waiting) return ['等待你的回答'];
  if (settledQuestionLabel) return [settledQuestionLabel];
  if (authBlocked) return ['运行详情'];

  const withDuration = (parts: string[]) => (durationLabel ? [...parts, durationLabel] : parts);
  const withFailures = (parts: string[], count: number) => (count > 0 ? [...parts, `${count} 个失败`] : parts);

  if (runStatus === 'CONNECTING' || runStatus === 'RUNNING') {
    if (flow.legacy || flow.stepCount === 0) return ['正在运行'];
    return withDuration(withFailures([
      '运行中',
      `已完成 ${flow.settledStepCount} 步`,
      `${flow.settledOperationCount} 个操作`,
    ], flow.failedCount));
  }

  if (runStatus === 'WAITING_USER_INPUT') return ['等待你的回答'];

  if (runStatus === 'FAILED') {
    if (flow.legacy || flow.stepCount === 0) return ['运行失败'];
    return withDuration(withFailures([
      '运行失败',
      `已完成 ${flow.settledStepCount} 步`,
      `${flow.operationCount} 个操作`,
    ], flow.failedCount));
  }

  if (runStatus === 'CANCELLED') {
    if (flow.legacy || flow.stepCount === 0) return ['已停止'];
    return withDuration(withFailures([
      '已停止',
      `已完成 ${flow.settledStepCount} 步`,
      `${flow.settledOperationCount} 个操作`,
    ], flow.failedCount));
  }

  if (flow.operationCount === 0) return withDuration(['直接回答']);

  if (flow.legacy || flow.stepCount === 0) {
    return withDuration(withFailures([
      `已完成 ${flow.operationCount} 个操作`,
    ], flow.failedCount));
  }

  return withDuration(withFailures([
    `已完成 ${flow.stepCount} 步`,
    `${flow.operationCount} 个操作`,
  ], flow.failedCount));
}

/** 定位列表摘要：最长 60 字符，超出以省略号收口（title 保留完整原因）。 */
export function truncateFailureReason(reason: string, maxLength = 60): string {
  const text = reason.trim();
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1)}…`;
}

export function failureReasonTitle(affected: ProcessFailureAffected): string {
  const stepLabel = affected.stepNo === null ? '未标注步骤' : `步骤 ${affected.stepNo}`;
  return `${stepLabel} · ${affected.toolSummary} · ${affected.reason}`;
}
