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
