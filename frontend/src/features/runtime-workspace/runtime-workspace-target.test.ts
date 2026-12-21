import { describe, expect, it } from 'vitest';
import type { RuntimeOperation } from '@/domain/runtime/runtime-operation';
import {
  latestOperationTarget, resolveWorkspaceView, targetIsFailedDetail, type RuntimeWorkspaceTarget,
} from './runtime-workspace-target';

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

function runtimeOp(operationId: string, state: RuntimeOperation['state'], stages: RuntimeOperation['stages'] = []): RuntimeOperation {
  return {
    operationId, toolName: 'workspace_write', state, lifecycleStartMissing: false,
    updatedAt: '2026-12-18T00:00:00Z', stages, artifactIds: [], isRich: stages.length > 0,
  };
}

describe('P1-2 latestOperationTarget / failed detail', () => {
  it('成功 Run 跳过失败子步骤，选择最新成功步骤', () => {
    const failed = runtimeOp('op-deep', 'FAILED');
    const succeeded = runtimeOp('op-write', 'SUCCEEDED');
    const target = latestOperationTarget('run-1', [failed, succeeded], 'COMPLETED');
    expect(target).toEqual({ kind: 'operation', runId: 'run-1', operationId: 'op-write' });
    expect(targetIsFailedDetail({ kind: 'operation', runId: 'run-1', operationId: 'op-deep' },
      { 'run-1': [failed, succeeded] })).toBe(true);
  });

  it('成功 Run 只有失败步骤时返回 undefined（失败项降级为过程项）', () => {
    expect(latestOperationTarget('run-1', [runtimeOp('op-deep', 'FAILED')], 'COMPLETED')).toBeUndefined();
  });

  it('成功 Run 的阶段标题不选失败阶段，也不把失败 Operation 作为详情目标', () => {
    const failedStage = {
      stageId: 's-failed', slotKey: 's', eventId: 'e1', sequence: 1, occurredAt: '2026-12-18T00:00:00Z',
      status: 'failed', label: '研究未完成', summary: '', details: [],
    };
    const okStage = { ...failedStage, stageId: 's-ok', eventId: 'e2', sequence: 2, status: 'completed', label: '研究完成' };
    expect(latestOperationTarget('run-1', [runtimeOp('op-1', 'SUCCEEDED', [okStage, failedStage])], 'COMPLETED'))
      .toEqual({ kind: 'stage', runId: 'run-1', operationId: 'op-1', stageId: 's-ok' });
    expect(targetIsFailedDetail({ kind: 'stage', runId: 'run-1', operationId: 'op-1', stageId: 's-failed' },
      { 'run-1': [runtimeOp('op-1', 'SUCCEEDED', [okStage, failedStage])] })).toBe(true);
  });

  it('非成功 Run 仍保持最新活动（含失败/运行中）', () => {
    const failedStage = {
      stageId: 's-running', slotKey: 's', eventId: 'e1', sequence: 1, occurredAt: '2026-12-18T00:00:00Z',
      status: 'running', label: '搜索完成', summary: '', details: [],
    };
    expect(latestOperationTarget('run-1', [runtimeOp('op-1', 'RUNNING', [failedStage])], 'RUNNING'))
      .toEqual({ kind: 'stage', runId: 'run-1', operationId: 'op-1', stageId: 's-running' });
  });
});
