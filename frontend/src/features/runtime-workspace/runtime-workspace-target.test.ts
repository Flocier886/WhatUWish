import { describe, expect, it } from 'vitest';
import { resolveWorkspaceView, type RuntimeWorkspaceTarget } from './runtime-workspace-target';

const draft: RuntimeWorkspaceTarget = { kind: 'args-draft', runId: 'run-1', toolCallId: 'call-1' };
const operation: RuntimeWorkspaceTarget = { kind: 'operation', runId: 'run-1', operationId: 'tool-1' };

describe('T-156 R2 resolveWorkspaceView', () => {
  it('args-draft 即使 URL 面板是 artifacts，也强制显示 process', () => {
    expect(resolveWorkspaceView(draft, 'artifacts', 'artifacts')).toBe('process');
    expect(resolveWorkspaceView(draft, 'files', 'files')).toBe('process');
    expect(resolveWorkspaceView(draft, 'canvas', 'canvas')).toBe('process');
  });

  it('普通 target 尊重 URL 面板，不覆盖用户所在面板', () => {
    expect(resolveWorkspaceView(operation, 'artifacts', 'process')).toBe('artifacts');
    expect(resolveWorkspaceView(undefined, 'files', 'process')).toBe('files');
  });

  it('无 panel 时回退 workspace.view', () => {
    expect(resolveWorkspaceView(operation, undefined, 'process')).toBe('process');
    expect(resolveWorkspaceView(undefined, undefined, 'artifacts')).toBe('artifacts');
  });
});
