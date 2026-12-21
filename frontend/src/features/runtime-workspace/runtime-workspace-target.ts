import type { RuntimeOperation } from '@/domain/runtime/runtime-operation';
import type { RunStatus } from '@/domain/runtime/types';

export type RuntimeWorkspaceTarget =
  | { kind: 'operation'; runId: string; operationId: string }
  | { kind: 'stage'; runId: string; operationId: string; stageId: string }
  | { kind: 'artifact'; runId: string; artifactId: string }
  | { kind: 'genui'; runId: string; canvasId: string }
  | { kind: 'desktop'; runId: string; controlId: string }
  /** T-156 R1：live-only 参数草稿；不是 RuntimeOperation，STARTED 后由 target 失效回退。 */
  | { kind: 'args-draft'; runId: string; toolCallId: string };

/** A 单工作台：过程/产物/文件固定，画布/桌面按需；activity 仅作为 process 的兼容别名。 */
export type InspectorPanel = 'process' | 'artifacts' | 'files' | 'canvas' | 'desktop';

export type RuntimeWorkspaceView = InspectorPanel | 'activity';

export type ReplayLoadState = 'IDLE' | 'LOADING' | 'READY' | 'ERROR';

export function normalizeInspectorPanel(value: string | null | undefined): InspectorPanel | undefined {
  if (value === null || value === undefined) return undefined;
  if (value === 'activity' || value === 'overview') return 'process';
  if (value === 'process' || value === 'artifacts' || value === 'files' || value === 'canvas' || value === 'desktop') {
    return value;
  }
  return undefined;
}

/** 把旧 activity 视图映射到 process；其余面板原样返回。 */
export function normalizeWorkspaceView(view: RuntimeWorkspaceView): InspectorPanel {
  return view === 'activity' ? 'process' : view;
}

export function panelForTarget(target: RuntimeWorkspaceTarget): InspectorPanel {
  if (target.kind === 'artifact') return 'artifacts';
  if (target.kind === 'desktop') return 'desktop';
  if (target.kind === 'genui') return 'canvas';
  return 'process';
}

/** 兼容 T-01 已写调用：artifact -> artifacts，其余非桌面 -> process。 */
export function runtimeWorkspaceViewForTarget(target: RuntimeWorkspaceTarget): RuntimeWorkspaceView {
  return panelForTarget(target);
}

/**
 * T-156 R2：live 参数草稿只能展示在过程面板。
 * 即使 URL 已停在产物/文件/画布等面板，点击“在检查器中查看”也必须让 host 立即显示草稿。
 */
export function resolveWorkspaceView(
  target: RuntimeWorkspaceTarget | undefined,
  panel: InspectorPanel | undefined,
  fallback: RuntimeWorkspaceView,
): RuntimeWorkspaceView {
  if (target?.kind === 'args-draft') return 'process';
  return panel ?? fallback;
}

export function runtimeWorkspaceTargetKey(target: RuntimeWorkspaceTarget): string {
  if (target.kind === 'genui') return `${target.runId}:genui:${target.canvasId}`;
  if (target.kind === 'artifact') return `${target.runId}:artifact:${target.artifactId}`;
  if (target.kind === 'desktop') return `${target.runId}:desktop:${target.controlId}`;
  if (target.kind === 'stage') return `${target.runId}:operation:${target.operationId}:stage:${target.stageId}`;
  if (target.kind === 'args-draft') return `${target.runId}:args-draft:${target.toolCallId}`;
  return `${target.runId}:operation:${target.operationId}`;
}

/** 阶段状态是否仍表示“执行中/等待中”（终态后不得继续展示）。 */
export function isExecutingStageStatus(status: string): boolean {
  const lower = status.toLowerCase();
  return lower === 'running' || lower === 'started' || lower === 'in_progress'
    || lower === 'pending' || lower === 'queued';
}

/** 阶段状态是否表示失败/中止；成功 Run 的当前详情标题不得停在失败子步骤。 */
export function isFailedStageStatus(status: string): boolean {
  return /failed|cancel/iu.test(status);
}

/**
 * P1-2：Run 最近活动 target。
 * - 成功完成（COMPLETED）的 Run 跳过失败 Operation/阶段，失败步骤只留在过程列表；
 * - 若整个 Run 只有失败步骤，不选任何详情 target，由过程概览承载。
 */
export function latestOperationTarget(
  runId: string,
  operations: readonly RuntimeOperation[],
  runStatus?: RunStatus,
): RuntimeWorkspaceTarget | undefined {
  if (operations.length === 0) return undefined;
  const successfulRun = runStatus === 'COMPLETED';
  const operation = [...operations].reverse().find((item) => !successfulRun || item.state !== 'FAILED');
  if (!operation) return undefined;
  const stage = successfulRun
    ? [...operation.stages].reverse().find((item) => !isFailedStageStatus(item.status))
    : operation.stages.at(-1);
  return stage
    ? { kind: 'stage', runId, operationId: operation.operationId, stageId: stage.stageId }
    : { kind: 'operation', runId, operationId: operation.operationId };
}

/** 当前 target 是否指向失败/中止的 Operation 或阶段（用于成功 Run 结束时降级）。 */
export function targetIsFailedDetail(
  target: RuntimeWorkspaceTarget | undefined,
  operationsByRunId: Record<string, RuntimeOperation[]>,
): boolean {
  if (!target || (target.kind !== 'operation' && target.kind !== 'stage')) return false;
  const operation = operationsByRunId[target.runId]?.find((item) => item.operationId === target.operationId);
  if (!operation) return false;
  if (operation.state === 'FAILED') return true;
  if (target.kind === 'stage') {
    const stage = operation.stages.find((item) => item.stageId === target.stageId);
    return stage ? isFailedStageStatus(stage.status) : false;
  }
  return false;
}
