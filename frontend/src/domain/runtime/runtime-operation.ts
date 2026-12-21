import { projectRichPresentation, type RichPresentationDetail } from './rich-presentation-adapter';
import { runtimeStageStatusLabel } from './runtime-operation-copy';
import type { ArtifactReference, RuntimeEvent, ToolProgressPayload, ToolResultPayload, ToolStartedPayload } from './types';

export type RuntimeOperationState = 'RUNNING' | 'SUCCEEDED' | 'PARTIAL_SUCCESS' | 'FAILED';

export interface RuntimeOperationStage {
  stageId: string;
  slotKey: string;
  eventId: string;
  sequence: number;
  occurredAt: string;
  status: string;
  label: string;
  summary: string;
  details: RichPresentationDetail[];
  unavailable?: boolean;
}

export interface RuntimeOperation {
  operationId: string;
  toolName: string;
  toolCallId?: string;
  parentLlmInvocationId?: string;
  stepNo?: number;
  dispatchOrder?: number;
  association?: 'PERSISTED' | 'INFERRED' | 'ORPHAN';
  state: RuntimeOperationState;
  lifecycleStartMissing: boolean;
  startedAt?: string;
  updatedAt: string;
  argumentsSummary?: string;
  /** 后端受控结构化结果摘要；缺失时不从 observation 猜测。 */
  resultSummary?: string;
  /** T-22：展开体完整结果；旧 replay 为 null。产品 UI 只消费该字段。 */
  toolResult?: string | null;
  toolResultTruncated?: boolean;
  /** 仅保留给模型/内部投影，不进入产品 UI。 */
  observation?: string;
  errorCode?: string;
  errorMessage?: string;
  stages: RuntimeOperationStage[];
  artifactIds: string[];
  canvasPresentation?: Extract<NonNullable<ToolResultPayload['presentation']>, { kind: 'canvas.publish.v1' }>;
  /** 原始 presentation 信封；仅用于未知协议降级，不新增 kind。 */
  presentation?: { kind: string; schemaVersion?: string; data?: unknown };
  isRich: boolean;
}

interface MutableRuntimeOperation extends RuntimeOperation {
  firstSequence: number;
}

function createOperation(
  toolInvocationId: string,
  toolName: string,
  event: RuntimeEvent,
  lifecycleStartMissing: boolean,
): MutableRuntimeOperation {
  return {
    operationId: toolInvocationId,
    toolName,
    state: 'RUNNING',
    lifecycleStartMissing,
    updatedAt: event.occurredAt,
    stages: [],
    artifactIds: [],
    isRich: false,
    firstSequence: event.sequence,
  };
}

function addArtifactId(operation: MutableRuntimeOperation, artifactId: string | undefined): void {
  if (artifactId && !operation.artifactIds.includes(artifactId)) operation.artifactIds.push(artifactId);
}

function applyStarted(operation: MutableRuntimeOperation, event: RuntimeEvent): void {
  const payload = event.payload as ToolStartedPayload;
  operation.toolName = payload.toolName;
  operation.toolCallId = payload.toolCallId;
  operation.parentLlmInvocationId = payload.parentLlmInvocationId;
  operation.stepNo = payload.stepNo;
  operation.dispatchOrder = payload.dispatchOrder;
  operation.association = payload.association;
  operation.argumentsSummary = payload.argumentsSummary;
  operation.lifecycleStartMissing = false;
  operation.startedAt = event.occurredAt;
  operation.updatedAt = event.occurredAt;
}

function applyProgress(operation: MutableRuntimeOperation, event: RuntimeEvent): void {
  const payload = event.payload as ToolProgressPayload;
  const projection = projectRichPresentation(payload);
  const stage: RuntimeOperationStage = {
    stageId: projection.mergePolicy === 'replace' ? projection.slotKey : event.eventId,
    slotKey: projection.slotKey,
    eventId: event.eventId,
    sequence: event.sequence,
    occurredAt: event.occurredAt,
    status: payload.status,
    ...projection.view,
  };
  if (projection.mergePolicy === 'replace') {
    const currentIndex = operation.stages.findIndex((item) => item.slotKey === projection.slotKey);
    if (currentIndex >= 0) operation.stages[currentIndex] = stage;
    else operation.stages.push(stage);
  } else {
    operation.stages.push(stage);
  }
  operation.stages.sort((left, right) => left.sequence - right.sequence);
  operation.isRich = true;
  operation.updatedAt = event.occurredAt;
  addArtifactId(operation, payload.artifactId);
}

function applyResult(operation: MutableRuntimeOperation, event: RuntimeEvent): void {
  const payload = event.payload as ToolResultPayload;
  operation.toolName = payload.toolName;
  operation.toolCallId = payload.toolCallId ?? operation.toolCallId;
  operation.parentLlmInvocationId = payload.parentLlmInvocationId ?? operation.parentLlmInvocationId;
  operation.stepNo = payload.stepNo ?? operation.stepNo;
  operation.dispatchOrder = payload.dispatchOrder ?? operation.dispatchOrder;
  operation.association = payload.association ?? operation.association;
  operation.argumentsSummary = payload.argumentsSummary ?? operation.argumentsSummary;
  operation.resultSummary = payload.resultSummary ?? operation.resultSummary;
  operation.toolResult = payload.toolResult ?? null;
  operation.toolResultTruncated = payload.toolResultTruncated === true;
  operation.observation = payload.observation;
  operation.errorCode = payload.errorCode;
  operation.errorMessage = payload.errorMessage;
  operation.state = payload.status;
  operation.updatedAt = event.occurredAt;
  payload.artifactIds?.forEach((artifactId) => addArtifactId(operation, artifactId));
  if (payload.presentation && typeof payload.presentation === 'object'
    && typeof (payload.presentation as { kind?: unknown }).kind === 'string') {
    const raw = payload.presentation as { kind: string; schemaVersion?: string; data?: unknown };
    operation.presentation = { kind: raw.kind, schemaVersion: raw.schemaVersion, data: raw.data };
  }
  if (operation.toolName === 'canvas_publish' && payload.status === 'SUCCEEDED'
    && payload.presentation?.kind === 'canvas.publish.v1'
    && payload.presentation.schemaVersion === '1'
    && typeof payload.presentation.data?.artifactId === 'string'
    && typeof payload.presentation.data?.title === 'string'
    && typeof payload.presentation.data?.openInPanel === 'boolean') {
    operation.canvasPresentation = {
      kind: 'canvas.publish.v1', schemaVersion: '1',
      data: { artifactId: payload.presentation.data.artifactId,
        title: payload.presentation.data.title, openInPanel: payload.presentation.data.openInPanel },
    };
  }
}

function publicOperation(operation: MutableRuntimeOperation): RuntimeOperation {
  const projected: Partial<MutableRuntimeOperation> = { ...operation };
  delete projected.firstSequence;
  return projected as RuntimeOperation;
}

type RunTerminalOutcome = 'COMPLETED' | 'FAILED' | 'CANCELLED';

const executingStageStatuses = new Set(['running', 'started', 'in_progress', 'pending', 'queued']);

function isExecutingStageStatus(status: string): boolean {
  return executingStageStatuses.has(status.toLowerCase());
}

function runTerminalOutcome(events: readonly RuntimeEvent[]): RunTerminalOutcome | undefined {
  let outcome: RunTerminalOutcome | undefined;
  events.forEach((event) => {
    if (event.eventType === 'RUN_COMPLETED') outcome = 'COMPLETED';
    else if (event.eventType === 'RUN_FAILED') outcome = 'FAILED';
    else if (event.eventType === 'RUN_CANCELLED') outcome = 'CANCELLED';
  });
  return outcome;
}

/**
 * P1-2：Run 已到终态时，不再把仍在“执行中/等待中”的阶段留在界面上。
 * - Operation 已有终态：按其结果收敛（成功→已完成，失败→未完成，部分成功→部分完成）；
 * - Operation 仍为 RUNNING 但 Run 已结束：未被结果收口的阶段标为未完成/已停止。
 * 同步更新受控 adapter 放进 details 的“状态/阶段状态”文案，避免详情里残留“执行中”。
 */
function settleTerminalStages(operation: MutableRuntimeOperation, runOutcome: RunTerminalOutcome | undefined): void {
  if (!runOutcome || !operation.stages.some((stage) => isExecutingStageStatus(stage.status))) return;
  operation.stages = operation.stages.map((stage) => {
    if (!isExecutingStageStatus(stage.status)) return stage;
    const nextStatus = operation.state === 'SUCCEEDED' ? 'completed'
      : operation.state === 'PARTIAL_SUCCESS' ? 'partial_success'
      : operation.state === 'FAILED' ? 'failed'
      : runOutcome === 'CANCELLED' ? 'cancelled' : 'failed';
    const previousLabel = runtimeStageStatusLabel(stage.status);
    const nextLabel = runtimeStageStatusLabel(nextStatus);
    return {
      ...stage,
      status: nextStatus,
      details: stage.details.map((detail) => (
        (detail.label === '状态' || detail.label === '阶段状态') && detail.value === previousLabel
          ? { ...detail, value: nextLabel }
          : detail
      )),
    };
  });
}

/** 将 Live 与 Replay 的同一组安全事实确定性聚合为工具操作展示模型。 */
export function projectRuntimeOperations(
  events: RuntimeEvent[],
  artifactsById: Record<string, ArtifactReference> = {},
): RuntimeOperation[] {
  const operations = new Map<string, MutableRuntimeOperation>();
  const seenEventIds = new Set<string>();
  const ordered = [...events].sort((left, right) => left.sequence - right.sequence);

  ordered.forEach((event) => {
    if (seenEventIds.has(event.eventId)) return;
    seenEventIds.add(event.eventId);
    if (event.eventType !== 'TOOL_STARTED' && event.eventType !== 'TOOL_PROGRESS' && event.eventType !== 'TOOL_RESULT') return;
    const payload = event.payload as ToolStartedPayload | ToolProgressPayload | ToolResultPayload;
    const operationId = payload.toolInvocationId;
    if (!operationId) return;
    let operation = operations.get(operationId);
    if (!operation) {
      operation = createOperation(operationId, payload.toolName, event, event.eventType !== 'TOOL_STARTED');
      operations.set(operationId, operation);
    }
    if (event.eventType === 'TOOL_STARTED') applyStarted(operation, event);
    if (event.eventType === 'TOOL_PROGRESS') applyProgress(operation, event);
    if (event.eventType === 'TOOL_RESULT') applyResult(operation, event);
  });

  const outcome = runTerminalOutcome(ordered);
  operations.forEach((operation) => settleTerminalStages(operation, outcome));

  Object.values(artifactsById).forEach((artifact) => {
    if (!artifact.sourceToolInvocationId) return;
    const operation = operations.get(artifact.sourceToolInvocationId);
    if (operation) addArtifactId(operation, artifact.artifactId);
  });

  return [...operations.values()]
    .sort((left, right) => (left.dispatchOrder ?? left.firstSequence) - (right.dispatchOrder ?? right.firstSequence)
      || left.firstSequence - right.firstSequence)
    .map(publicOperation);
}
