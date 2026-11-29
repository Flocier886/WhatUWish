import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { RuntimeWorkspaceView } from '@/features/runtime-workspace/runtime-workspace-target';

/** T-01 冻结的检查器视图名；activity 仅作为 process 的兼容别名。 */
export type InspectorPanel = 'overview' | 'process' | 'artifacts' | 'files' | 'desktop';

const panelAliases: Record<string, InspectorPanel> = {
  overview: 'overview',
  process: 'process',
  activity: 'process',
  artifacts: 'artifacts',
  files: 'files',
  desktop: 'desktop',
};

export function parseInspectorPanel(value: string | null): InspectorPanel | undefined {
  if (value === null) return undefined;
  return panelAliases[value.trim().toLowerCase()] ?? 'overview';
}

/** 本轮把面板映射到现有运行时工作区视图；五区 IA 由 T-06 接手。 */
export function viewForPanel(panel: InspectorPanel): RuntimeWorkspaceView {
  if (panel === 'artifacts' || panel === 'files') return 'files';
  if (panel === 'desktop') return 'desktop';
  return 'activity';
}

export function panelForView(view: RuntimeWorkspaceView): InspectorPanel {
  if (view === 'files') return 'files';
  if (view === 'desktop') return 'desktop';
  return 'process';
}

/**
 * URL 是检查器状态的唯一事实源：panel/run/artifactId 只从查询串读取。
 * 关闭与切 tab 使用 replace，避免后退历史被面板切换污染。
 */
export function useInspectorRoute() {
  const [searchParams, setSearchParams] = useSearchParams();
  const panel = parseInspectorPanel(searchParams.get('panel'));
  const runParam = searchParams.get('run') || undefined;
  const artifactId = searchParams.get('artifactId') || undefined;

  const write = useCallback((mutate: (params: URLSearchParams) => void, replace: boolean) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      mutate(next);
      return next;
    }, { replace });
  }, [setSearchParams]);

  const openPanel = useCallback((next: InspectorPanel = 'overview', options?: { replace?: boolean }) => {
    if (parseInspectorPanel(searchParams.get('panel')) === next) return;
    write((params) => { params.set('panel', next); }, options?.replace ?? false);
  }, [searchParams, write]);

  const selectPanel = useCallback((next: InspectorPanel) => {
    write((params) => {
      params.set('panel', next);
      if (next !== 'artifacts') params.delete('artifactId');
    }, true);
  }, [write]);

  const closePanel = useCallback(() => {
    write((params) => {
      params.delete('panel');
      params.delete('run');
      params.delete('artifactId');
    }, true);
  }, [write]);

  return { panel, runParam, artifactId, openPanel, selectPanel, closePanel };
}
