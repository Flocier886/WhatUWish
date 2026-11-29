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
  /** URL 或调用方指定的初始面板；缺省 overview。 */
  initialPanel?: InspectorPanel;
  initialArtifactId?: string;
  /** URL 同步由调用方完成：这里只上报选择结果，不读写 location。 */
  onPanelChange?: (panel: InspectorPanel) => void;
  onArtifactSelect?: (artifactId: string | undefined) => void;
}

/**
 * 五区选择状态。URL 是上层事实源：调用方通过 initialPanel/initialArtifactId 注入，
 * 并通过 onPanelChange/onArtifactSelect 回写，不在本 hook 内操作路由。
 */
export function useRuntimeWorkspaceSelection(
  activeSessionId: string,
  available: RuntimeWorkspaceTarget[],
  latestActivity?: RuntimeWorkspaceTarget,
  latestArtifact?: RuntimeWorkspaceTarget,
  options: RuntimeWorkspaceSelectionOptions = {},
) {
  const [panel, setPanel] = useState<InspectorPanel>(options.initialPanel ?? 'overview');
  const [target, setTarget] = useState<RuntimeWorkspaceTarget | undefined>(latestActivity ?? latestArtifact);
  const [selectedArtifactId, setSelectedArtifactId] = useState<string | undefined>(options.initialArtifactId);
  const [following, setFollowing] = useState(true);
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
    setPanel('overview');
    setFollowing(true);
    setTarget(latestActivity ?? latestArtifact);
    setSelectedArtifactId(undefined);
    setMobileOpen(false);
    callbacksRef.current.onPanelChange?.('overview');
    callbacksRef.current.onArtifactSelect?.(undefined);
  }, [activeSessionId, latestActivity, latestArtifact]);

  useEffect(() => {
    if (following) {
      setTarget(latestActivity ?? latestArtifact);
      return;
    }
    if (target && !availableKeys.has(runtimeWorkspaceTargetKey(target))) {
      setFollowing(true);
      setTarget(latestActivity ?? latestArtifact);
    }
  }, [availableKeys, following, latestActivity, latestArtifact, target]);

  const select = (next: RuntimeWorkspaceTarget) => {
    const nextPanel = panelForTarget(next);
    setPanel(nextPanel);
    setTarget(next);
    setFollowing(false);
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

  const restoreMobileTriggerFocus = () => mobileTriggerRef.current?.focus({ preventScroll: true });

  const resumeFollowing = () => {
    setPanel('process');
    setFollowing(true);
    setTarget(latestActivity ?? latestArtifact);
    setSelectedArtifactId(undefined);
    notifyPanel('process');
    notifyArtifact(undefined);
  };

  const selectView = (nextView: RuntimeWorkspaceView) => {
    const nextPanel = normalizeWorkspaceView(nextView);
    changePanel(nextPanel);
    if (nextPanel === 'process') {
      setFollowing(true);
      setTarget(latestActivity);
      setSelectedArtifactId(undefined);
      notifyArtifact(undefined);
      return;
    }
    if (nextPanel === 'overview') {
      setFollowing(true);
      setTarget(latestActivity ?? latestArtifact);
      setSelectedArtifactId(undefined);
      notifyArtifact(undefined);
      return;
    }
    setFollowing(false);
    if (nextPanel === 'artifacts') {
      const artifactId = latestArtifact?.kind === 'artifact' ? latestArtifact.artifactId : undefined;
      setTarget(latestArtifact);
      setSelectedArtifactId(artifactId);
      notifyArtifact(artifactId);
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

  const hasNewActivity = !following
    && Boolean(latestActivity)
    && (!target || runtimeWorkspaceTargetKey(target) !== runtimeWorkspaceTargetKey(latestActivity!));

  return {
    panel,
    view: panel,
    target,
    selectedArtifactId,
    following,
    hasNewActivity,
    mobileOpen,
    setMobileOpen: changeMobileOpen,
    restoreMobileTriggerFocus,
    select,
    selectView,
    selectPanel,
    resumeFollowing,
  };
}
