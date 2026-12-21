import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { RuntimeWorkspaceTarget } from './runtime-workspace-target';
import { useRuntimeWorkspaceSelection } from './useRuntimeWorkspaceSelection';

const first: RuntimeWorkspaceTarget = { kind: 'operation', runId: 'run-1', operationId: 'tool-1' };
const second: RuntimeWorkspaceTarget = { kind: 'operation', runId: 'run-1', operationId: 'tool-2' };
const stage: RuntimeWorkspaceTarget = { kind: 'stage', runId: 'run-1', operationId: 'tool-2', stageId: 'stage-2' };
const artifact: RuntimeWorkspaceTarget = { kind: 'artifact', runId: 'run-1', artifactId: 'artifact-1' };
const canvas: RuntimeWorkspaceTarget = { kind: 'genui', runId: 'run-1', canvasId: 'canvas-1' };

describe('useRuntimeWorkspaceSelection', () => {
  it('默认使用过程 tab 与最近活动', () => {
    const { result } = renderHook(() => useRuntimeWorkspaceSelection('session-1', [first, second], second));
    expect(result.current.view).toBe('process');
    expect(result.current.target).toEqual(second);
    expect('following' in result.current).toBe(false);
  });

  it('产物 tab 先显示列表，不自动选中最新产物', () => {
    const { result } = renderHook(() => useRuntimeWorkspaceSelection('session-1', [first, second, artifact], second, artifact));
    act(() => result.current.selectView('artifacts'));
    expect(result.current.view).toBe('artifacts');
    expect(result.current.target).toBeUndefined();
    expect(result.current.selectedArtifactId).toBeUndefined();
    act(() => result.current.selectView('process'));
    expect(result.current.view).toBe('process');
    expect(result.current.target).toEqual(second);
  });

  it('切到画布视图时选中最后一个画布 target', () => {
    const { result } = renderHook(() => useRuntimeWorkspaceSelection('session-1', [second, canvas], second));
    act(() => result.current.selectView('canvas'));
    expect(result.current.view).toBe('canvas');
    expect(result.current.target).toEqual(canvas);
  });

  it('切到桌面视图时选中最后一个桌面 target 并同步回调', () => {
    const firstDesktop: RuntimeWorkspaceTarget = { kind: 'desktop', runId: 'run-1', controlId: 'desktop-1' };
    const lastDesktop: RuntimeWorkspaceTarget = { kind: 'desktop', runId: 'run-1', controlId: 'desktop-2' };
    const onPanelChange = vi.fn();
    const onArtifactSelect = vi.fn();
    const { result } = renderHook(() => useRuntimeWorkspaceSelection(
      'session-1', [first, firstDesktop, lastDesktop], second, artifact,
      { onPanelChange, onArtifactSelect },
    ));
    act(() => result.current.selectView('desktop'));
    expect(result.current.view).toBe('desktop');
    expect(result.current.target).toEqual(lastDesktop);
    expect(result.current.selectedArtifactId).toBeUndefined();
    expect(onPanelChange).toHaveBeenLastCalledWith('desktop');
    expect(onArtifactSelect).toHaveBeenLastCalledWith(undefined);
  });

  it('主对话选择 Stage 或 Artifact 时自动切换到对应一级视图', () => {
    const { result } = renderHook(() => useRuntimeWorkspaceSelection('session-1', [second, stage, artifact], second, artifact));
    act(() => result.current.select(artifact));
    expect(result.current.view).toBe('artifacts');
    expect(result.current.target).toEqual(artifact);
    expect(result.current.selectedArtifactId).toBe('artifact-1');
    act(() => result.current.select(stage));
    expect(result.current.view).toBe('process');
    expect(result.current.target).toEqual(stage);
  });

  it('用户选中的目标不会被后到的最新活动抢占', () => {
    const { result, rerender } = renderHook(
      ({ available, latest }) => useRuntimeWorkspaceSelection('session-1', available, latest),
      { initialProps: { available: [first, second], latest: second as RuntimeWorkspaceTarget | undefined } },
    );
    act(() => result.current.select(first));
    const third: RuntimeWorkspaceTarget = { kind: 'operation', runId: 'run-1', operationId: 'tool-3' };
    rerender({ available: [first, second, third], latest: third });
    expect(result.current.target).toEqual(first);
  });

  it('选中目标失效时确定性回退最新 Operation', () => {
    const { result, rerender } = renderHook(
      ({ available, latest }) => useRuntimeWorkspaceSelection('session-1', available, latest),
      { initialProps: { available: [first, second], latest: second as RuntimeWorkspaceTarget | undefined } },
    );
    act(() => result.current.select(first));
    rerender({ available: [second], latest: second });
    expect(result.current.target).toEqual(second);
  });

  it('T-156 R1：参数草稿被 TOOL_STARTED 清除后回退到已开始的工具操作', () => {
    const draftTarget: RuntimeWorkspaceTarget = { kind: 'args-draft', runId: 'run-1', toolCallId: 'call-1' };
    const started: RuntimeWorkspaceTarget = { kind: 'operation', runId: 'run-1', operationId: 'tool-1' };
    const { result, rerender } = renderHook(
      ({ available, latest }) => useRuntimeWorkspaceSelection('session-1', available, latest),
      { initialProps: {
        available: [draftTarget] as RuntimeWorkspaceTarget[],
        latest: draftTarget as RuntimeWorkspaceTarget | undefined,
      } },
    );
    act(() => result.current.select(draftTarget));
    expect(result.current.view).toBe('process');
    expect(result.current.target).toEqual(draftTarget);

    // STARTED 后草稿从 available 移除、正式 operation 进入投影。
    rerender({ available: [started], latest: started });
    expect(result.current.target).toEqual(started);
    expect(result.current.view).toBe('process');
  });

  it('会话切换时重置目标并关闭移动 Sheet', () => {
    const matchMedia = vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
    const { result, rerender } = renderHook(
      ({ sessionId }) => useRuntimeWorkspaceSelection(sessionId, [first], first),
      { initialProps: { sessionId: 'session-1' } },
    );
    act(() => result.current.select(first));
    expect(result.current.mobileOpen).toBe(true);
    rerender({ sessionId: 'session-2' });
    expect(result.current.view).toBe('process');
    expect(result.current.target).toEqual(first);
    expect(result.current.mobileOpen).toBe(false);
    matchMedia.mockRestore();
  });

  it('关闭移动 Sheet 后把焦点还给触发按钮', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    trigger.focus();
    const { result } = renderHook(() => useRuntimeWorkspaceSelection('session-1', [first], first));
    act(() => result.current.select(first));
    const sheetTarget = document.createElement('button');
    document.body.appendChild(sheetTarget);
    sheetTarget.focus();
    act(() => result.current.select({ kind: 'stage', runId: 'run-1', operationId: 'tool-1', stageId: 'stage-1' }));
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    outside.focus();
    act(() => result.current.setMobileOpen(false));
    act(() => result.current.restoreMobileTriggerFocus());
    expect(trigger).toHaveFocus();
    trigger.remove();
    sheetTarget.remove();
    outside.remove();
    vi.restoreAllMocks();
  });

  it('clearTarget 清空详情目标但保持当前面板（新 Run 等待首个操作）', () => {
    const { result } = renderHook(() => useRuntimeWorkspaceSelection('session-1', [first, artifact], first, artifact));
    act(() => result.current.selectView('process'));
    expect(result.current.target).toEqual(first);
    act(() => result.current.clearTarget());
    expect(result.current.target).toBeUndefined();
    expect(result.current.selectedArtifactId).toBeUndefined();
    expect(result.current.view).toBe('process');
  });
});
