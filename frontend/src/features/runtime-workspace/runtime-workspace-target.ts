export type RuntimeWorkspaceTarget =
  | { kind: 'operation'; runId: string; operationId: string }
  | { kind: 'stage'; runId: string; operationId: string; stageId: string }
  | { kind: 'artifact'; runId: string; artifactId: string };

export type RuntimeWorkspaceView = 'activity' | 'files';

export function runtimeWorkspaceViewForTarget(target: RuntimeWorkspaceTarget): RuntimeWorkspaceView {
  return target.kind === 'artifact' ? 'files' : 'activity';
}

export function runtimeWorkspaceTargetKey(target: RuntimeWorkspaceTarget): string {
  if (target.kind === 'artifact') return `${target.runId}:artifact:${target.artifactId}`;
  if (target.kind === 'stage') return `${target.runId}:operation:${target.operationId}:stage:${target.stageId}`;
  return `${target.runId}:operation:${target.operationId}`;
}
