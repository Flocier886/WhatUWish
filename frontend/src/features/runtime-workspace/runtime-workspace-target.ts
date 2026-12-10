export type RuntimeWorkspaceTarget =
  | { kind: 'operation'; runId: string; operationId: string }
  | { kind: 'stage'; runId: string; operationId: string; stageId: string }
  | { kind: 'artifact'; runId: string; artifactId: string }
  | { kind: 'genui'; runId: string; canvasId: string }
  | { kind: 'desktop'; runId: string; controlId: string };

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

export function runtimeWorkspaceTargetKey(target: RuntimeWorkspaceTarget): string {
  if (target.kind === 'genui') return `${target.runId}:genui:${target.canvasId}`;
  if (target.kind === 'artifact') return `${target.runId}:artifact:${target.artifactId}`;
  if (target.kind === 'desktop') return `${target.runId}:desktop:${target.controlId}`;
  if (target.kind === 'stage') return `${target.runId}:operation:${target.operationId}:stage:${target.stageId}`;
  return `${target.runId}:operation:${target.operationId}`;
}
