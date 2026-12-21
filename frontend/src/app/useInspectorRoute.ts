import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { RuntimeWorkspaceView } from '@/features/runtime-workspace/runtime-workspace-target';

/** A 单工作台视图名；overview/activity 作为 process 的兼容别名。 */
export type InspectorPanel = 'process' | 'artifacts' | 'files' | 'canvas' | 'desktop';

const panelAliases: Record<string, InspectorPanel> = {
  overview: 'process',
  process: 'process',
  activity: 'process',
  artifacts: 'artifacts',
  files: 'files',
  canvas: 'canvas',
  desktop: 'desktop',
};

export function parseInspectorPanel(value: string | null): InspectorPanel | undefined {
  if (value === null) return undefined;
  return panelAliases[value.trim().toLowerCase()] ?? 'process';
}

/** T-06 五区一一映射；activity 仅是 process 的兼容别名，由解析层归一。 */
export function viewForPanel(panel: InspectorPanel): RuntimeWorkspaceView {
  return panel;
}

export function panelForView(view: RuntimeWorkspaceView): InspectorPanel {
  return view === 'activity' ? 'process' : view;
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

  const openPanel = useCallback((next: InspectorPanel = 'process', options?: { replace?: boolean }) => {
    if (panel === next) return;
    write((params) => { params.set('panel', next); }, options?.replace ?? false);
  }, [panel, write]);

  const selectPanel = useCallback((next: InspectorPanel) => {
    // 切 tab 只表达“我要去哪个 tab”；产物列表优先，选中文件由点行单独写入 artifactId。
    write((params) => {
      params.set('panel', next);
      params.delete('artifactId');
    }, true);
  }, [write]);

  const closePanel = useCallback(() => {
    write((params) => {
      params.delete('panel');
      params.delete('run');
      params.delete('artifactId');
    }, true);
  }, [write]);

  /** 选产物：确保进入 artifacts 面板并写入 artifactId；取消选择时只删 artifactId。 */
  const selectArtifact = useCallback((nextArtifactId: string | undefined) => {
    write((params) => {
      if (nextArtifactId) {
        params.set('panel', 'artifacts');
        params.set('artifactId', nextArtifactId);
      } else {
        params.delete('artifactId');
      }
    }, true);
  }, [write]);

  // D092：返回对象保持引用稳定，避免依赖对象身份的 effect 在无关渲染中重复执行。
  return useMemo(() => ({ panel, runParam, artifactId, openPanel, selectPanel, closePanel, selectArtifact }),
    [panel, runParam, artifactId, openPanel, selectPanel, closePanel, selectArtifact]);
}
