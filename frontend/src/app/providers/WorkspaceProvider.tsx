import { createContext, useCallback, useContext, useEffect, useMemo, useState, type PropsWithChildren } from 'react';
import { useInRouterContext } from 'react-router-dom';
import { useInspectorRoute, type InspectorPanel } from '../useInspectorRoute';
import {
  computeInspectorEffectiveWidth,
  computeInspectorMaxWidth,
  computeRailEffectiveWidth,
  computeRailMaxWidth,
  INSPECTOR_MAX_WIDTH,
  INSPECTOR_MIN_WIDTH,
  RAIL_MAX_WIDTH,
  RAIL_MIN_WIDTH,
  readInspectorWidthPreference,
  readRailCollapsed,
  readRailWidth,
  writeInspectorWidth,
  writeRailCollapsed,
  writeRailWidth,
  clampWidth,
  RAIL_DESKTOP_MIN_VIEWPORT,
  INSPECTOR_DOCKED_MIN_VIEWPORT,
} from '@/components/layout/panelResize';

export interface WorkspaceContextValue {
  /** 检查器 URL 状态；无 Router（单测/独立挂载）时退化为本地状态。 */
  panel?: InspectorPanel;
  runParam?: string;
  artifactId?: string;
  openPanel(panel?: InspectorPanel, options?: { replace?: boolean }): void;
  selectPanel(panel: InspectorPanel): void;
  closePanel(): void;
  selectArtifact(artifactId: string | undefined): void;
  /** 检查器生效宽度（已按视口与左栏动态 clamp）与专注模式；宽度写入 localStorage，刷新后恢复。 */
  width: number;
  /** 当前视口下检查器动态上限（用于 aria-valuemax）。 */
  inspectorMaxWidth: number;
  focused: boolean;
  setFocused(focused: boolean): void;
  changeWidth(width: number): void;
  /** 左栏生效宽度、动态上限与折叠态（localStorage 持久化）。 */
  railWidth: number;
  railMaxWidth: number;
  railCollapsed: boolean;
  setRailCollapsed(collapsed: boolean): void;
  changeRailWidth(width: number): void;
  /** 当前视口宽度（用于决定是否渲染桌面拖拽手柄）。 */
  viewportWidth: number;
}

const WorkspaceContext = createContext<WorkspaceContextValue | undefined>(undefined);

function useViewportWidth(): number {
  const [width, setWidth] = useState(() => (
    typeof window === 'undefined' ? 1440 : (window.innerWidth || 1440)
  ));
  useEffect(() => {
    const update = () => setWidth(window.innerWidth || 1440);
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return width;
}

function useWorkspaceValue(inspector: Pick<WorkspaceContextValue, 'panel' | 'runParam' | 'artifactId'
  | 'openPanel' | 'selectPanel' | 'closePanel' | 'selectArtifact'>): WorkspaceContextValue {
  const [focused, setFocused] = useState(false);
  const viewportWidth = useViewportWidth();
  const [railPreferred, setRailPreferred] = useState(readRailWidth);
  const [railCollapsed, setRailCollapsedState] = useState(readRailCollapsed);
  const [inspectorPreference, setInspectorPreference] = useState(readInspectorWidthPreference);

  const railExpanded = viewportWidth >= RAIL_DESKTOP_MIN_VIEWPORT && !railCollapsed;
  const inspectorDockedOpen = Boolean(inspector.panel) && viewportWidth >= INSPECTOR_DOCKED_MIN_VIEWPORT;

  // 先按左栏 preferred 计算右栏动态上限，再用右栏生效宽度计算左栏上限，避免互相递归抖动。
  const railWidthForInspector = clampWidth(railPreferred, RAIL_MIN_WIDTH, RAIL_MAX_WIDTH);
  const width = computeInspectorEffectiveWidth({
    viewportWidth,
    preferred: inspectorPreference.preferred,
    explicit: inspectorPreference.explicit,
    railWidth: railWidthForInspector,
    railExpanded,
  });
  const inspectorMaxWidth = viewportWidth <= 900
    ? INSPECTOR_MAX_WIDTH
    : Math.max(INSPECTOR_MIN_WIDTH, computeInspectorMaxWidth(viewportWidth, railWidthForInspector, railExpanded));
  const railWidth = computeRailEffectiveWidth({
    viewportWidth,
    preferred: railPreferred,
    inspectorWidth: width,
    inspectorDockedOpen,
  });
  const railMaxWidth = viewportWidth <= 1200
    ? RAIL_MAX_WIDTH
    : Math.max(RAIL_MIN_WIDTH, computeRailMaxWidth(viewportWidth, width, inspectorDockedOpen));

  const changeWidth = useCallback((next: number) => {
    const clamped = clampWidth(Math.round(next), INSPECTOR_MIN_WIDTH, INSPECTOR_MAX_WIDTH);
    setInspectorPreference({ preferred: clamped, explicit: true });
    writeInspectorWidth(clamped);
  }, []);

  const changeRailWidth = useCallback((next: number) => {
    const clamped = clampWidth(Math.round(next), RAIL_MIN_WIDTH, RAIL_MAX_WIDTH);
    setRailPreferred(clamped);
    writeRailWidth(clamped);
  }, []);

  const setRailCollapsed = useCallback((collapsed: boolean) => {
    setRailCollapsedState(collapsed);
    writeRailCollapsed(collapsed);
  }, []);

  return useMemo(() => ({
    ...inspector,
    width,
    inspectorMaxWidth,
    focused,
    setFocused,
    changeWidth,
    railWidth,
    railMaxWidth,
    railCollapsed,
    setRailCollapsed,
    changeRailWidth,
    viewportWidth,
  }), [
    inspector, width, inspectorMaxWidth, focused, changeWidth,
    railWidth, railMaxWidth, railCollapsed, setRailCollapsed, changeRailWidth, viewportWidth,
  ]);
}

function RoutedWorkspaceProvider({ children }: PropsWithChildren) {
  const inspector = useInspectorRoute();
  const value = useWorkspaceValue(inspector);
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

function LocalWorkspaceProvider({ children }: PropsWithChildren) {
  const [panel, setPanel] = useState<InspectorPanel>();
  const [runParam, setRunParam] = useState<string>();
  const [artifactId, setArtifactId] = useState<string>();

  const openPanel = useCallback((next: InspectorPanel = 'process') => { setPanel(next); }, []);
  const selectPanel = useCallback((next: InspectorPanel) => {
    setPanel(next);
    if (next !== 'artifacts') setArtifactId(undefined);
  }, []);
  const closePanel = useCallback(() => {
    setPanel(undefined);
    setRunParam(undefined);
    setArtifactId(undefined);
  }, []);
  const selectArtifact = useCallback((next: string | undefined) => {
    if (next) {
      setPanel('artifacts');
      setArtifactId(next);
    } else {
      setArtifactId(undefined);
    }
  }, []);

  const value = useWorkspaceValue({ panel, runParam, artifactId, openPanel, selectPanel, closePanel, selectArtifact });
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

/** 检查器面板、选中的产物与桌面预览入口的唯一所有者；URL 仍是路由模式下的唯一事实源。 */
export function WorkspaceProvider({ children }: PropsWithChildren) {
  const inRouter = useInRouterContext();
  return inRouter
    ? <RoutedWorkspaceProvider>{children}</RoutedWorkspaceProvider>
    : <LocalWorkspaceProvider>{children}</LocalWorkspaceProvider>;
}

export function useWorkspaceContext(): WorkspaceContextValue {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error('useWorkspaceContext 必须在 WorkspaceProvider 中使用。');
  return context;
}
