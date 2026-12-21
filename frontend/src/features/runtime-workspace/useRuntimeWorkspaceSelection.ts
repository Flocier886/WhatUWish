import { useEffect, useMemo, useRef, useState } from 'react';
import {
  normalizeWorkspaceView,
  panelForTarget,
  runtimeWorkspaceTargetKey,
  type InspectorPanel,
  type RuntimeWorkspaceTarget,
  type RuntimeWorkspaceView,
} from './runtime-workspace-target';

export interface RuntimeWorkspaceSelectionOptions {
  /** URL 或调用方指定的初始面板；缺省 process。 */
  initialPanel?: InspectorPanel;
  initialArtifactId?: string;
  /** URL 同步由调用方完成：这里只上报选择结果，不读写 location。 */
  onPanelChange?: (panel: InspectorPanel) => void;
  onArtifactSelect?: (artifactId: string | undefined) => void;
}

/**
 * A 单工作台选择状态。URL 是上层事实源：调用方通过 initialPanel/initialArtifactId 注入，
 * 并通过 onPanelChange/onArtifactSelect 回写，不在本 hook 内操作路由。
 * 不再维护 follow 模式：tab 选中态就是当前位置。
 */
export function useRuntimeWorkspaceSelection(
  activeSessionId: string,
  available: RuntimeWorkspaceTarget[],
  latestActivity?: RuntimeWorkspaceTarget,
  latestArtifact?: RuntimeWorkspaceTarget,
  options: RuntimeWorkspaceSelectionOptions = {},
) {
  const [panel, setPanel] = useState<InspectorPanel>(options.initialPanel ?? 'process');
  const [target, setTarget] = useState<RuntimeWorkspaceTarget | undefined>(latestActivity ?? latestArtifact);
  const [selectedArtifactId, setSelectedArtifactId] = useState<string | undefined>(options.initialArtifactId);
  const [mobileOpen, setMobileOpen] = useState(false);
  const mobileTriggerRef = useRef<HTMLElement | undefined>(undefined);
  const previousSessionIdRef = useRef(activeSessionId);
  const callbacksRef = useRef(options);
  callbacksRef.current = options;
  const availableKeys = useMemo(() => new Set(available.map(runtimeWorkspaceTargetKey)), [available]);

  const notifyPanel = (next: InspectorPanel) => callbacksRef.current.onPanelChange?.(next);
  const notifyArtifact = (artifactId: string | undefined) => callbacksRef.current.onArtifactSelect?.(artifactId);

  const changePanel = (next: InspectorPanel) => {
    setPanel(next);
    notifyPanel(next);
  };

  useEffect(() => {
    if (previousSessionIdRef.current === activeSessionId) return;
    previousSessionIdRef.current = activeSessionId;
    setPanel('process');
    setTarget(latestActivity ?? latestArtifact);
    setSelectedArtifactId(undefined);
    setMobileOpen(false);
    callbacksRef.current.onPanelChange?.('process');
    callbacksRef.current.onArtifactSelect?.(undefined);
  }, [activeSessionId, latestActivity, latestArtifact]);

  // 选中的目标不在当前投影里时回到最近活动，避免 host 停留在已消失的工具上。
  useEffect(() => {
    if (target && !availableKeys.has(runtimeWorkspaceTargetKey(target))) {
      setTarget(latestActivity ?? latestArtifact);
    }
  }, [availableKeys, latestActivity, latestArtifact, target]);

  const select = (next: RuntimeWorkspaceTarget) => {
    const nextPanel = panelForTarget(next);
    setPanel(nextPanel);
    setTarget(next);
    setSelectedArtifactId(next.kind === 'artifact' ? next.artifactId : undefined);
    notifyPanel(nextPanel);
    notifyArtifact(next.kind === 'artifact' ? next.artifactId : undefined);
    if (!mobileOpen && typeof window !== 'undefined' && window.matchMedia?.('(max-width: 980px)').matches) {
      mobileTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
      setMobileOpen(true);
    }
  };

  const changeMobileOpen = (open: boolean) => {
    setMobileOpen(open);
  };

  /** 新 Run 尚无活动/终态降级时清空详情 target，保持当前面板并回退到该 Run 概览。 */
  const clearTarget = () => {
    setTarget(undefined);
    setSelectedArtifactId(undefined);
    notifyArtifact(undefined);
  };

  const restoreMobileTriggerFocus = () => mobileTriggerRef.current?.focus({ preventScroll: true });

  const selectView = (nextView: RuntimeWorkspaceView) => {
    const nextPanel = normalizeWorkspaceView(nextView);
    changePanel(nextPanel);
    if (nextPanel === 'process') {
      setTarget(latestActivity);
      setSelectedArtifactId(undefined);
      notifyArtifact(undefined);
      return;
    }
    if (nextPanel === 'artifacts') {
      // A/T-34：产物 tab 先显示列表；只有点行（select artifact target）才进入预览。
      setTarget(undefined);
      setSelectedArtifactId(undefined);
      notifyArtifact(undefined);
      return;
    }
    if (nextPanel === 'canvas') {
      const canvasTarget = [...available].reverse().find((item) => item.kind === 'genui');
      setTarget(canvasTarget);
      setSelectedArtifactId(undefined);
      notifyArtifact(undefined);
      return;
    }
    if (nextPanel === 'desktop') {
      // available 按事件顺序累积；桌面接管通常以最后一个为当前待处理项。
      const desktopTarget = [...available].reverse().find((item) => item.kind === 'desktop');
      setTarget(desktopTarget);
      setSelectedArtifactId(undefined);
      notifyArtifact(undefined);
      return;
    }
    setSelectedArtifactId(undefined);
    notifyArtifact(undefined);
  };

  const selectPanel = (nextPanel: InspectorPanel) => selectView(nextPanel);

  return {
    panel,
    view: panel,
    target,
    selectedArtifactId,
    mobileOpen,
    setMobileOpen: changeMobileOpen,
    restoreMobileTriggerFocus,
    select,
    selectView,
    selectPanel,
    clearTarget,
  };
}
