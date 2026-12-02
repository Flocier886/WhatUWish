import { createContext, useCallback, useContext, useMemo, useState, type PropsWithChildren } from 'react';
import { useInRouterContext } from 'react-router-dom';
import { useInspectorRoute, type InspectorPanel } from '../useInspectorRoute';

export interface WorkspaceContextValue {
  /** 检查器 URL 状态；无 Router（单测/独立挂载）时退化为本地状态。 */
  panel?: InspectorPanel;
  runParam?: string;
  artifactId?: string;
  openPanel(panel?: InspectorPanel, options?: { replace?: boolean }): void;
  selectPanel(panel: InspectorPanel): void;
  closePanel(): void;
  selectArtifact(artifactId: string | undefined): void;
  /** 检查器宽度与专注模式；宽度写入 sessionStorage，刷新后恢复。 */
  width: number;
  focused: boolean;
  setFocused(focused: boolean): void;
  changeWidth(width: number): void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | undefined>(undefined);

const workspaceWidthKey = 'runtime-workspace-width';

function initialWidth(): number {
  const stored = typeof window === 'undefined' ? undefined : window.sessionStorage.getItem(workspaceWidthKey);
  const parsed = stored ? Number(stored) : 480;
  return Number.isFinite(parsed) ? Math.max(360, Math.min(640, parsed)) : 480;
}

function useWorkspaceValue(inspector: Pick<WorkspaceContextValue, 'panel' | 'runParam' | 'artifactId'
  | 'openPanel' | 'selectPanel' | 'closePanel' | 'selectArtifact'>): WorkspaceContextValue {
  const [focused, setFocused] = useState(false);
  const [width, setWidth] = useState(initialWidth);
  const changeWidth = useCallback((next: number) => {
    setWidth(next);
    try { window.sessionStorage.setItem(workspaceWidthKey, String(Math.round(next))); }
    catch { /* 禁用存储时只在本次会话内生效。 */ }
  }, []);
  return useMemo(() => ({ ...inspector, width, focused, setFocused, changeWidth }),
    [inspector, width, focused, changeWidth]);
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

  const openPanel = useCallback((next: InspectorPanel = 'overview') => { setPanel(next); }, []);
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
