/** 单查看器的显示状态；切换产物时按 artifactId 保留，避免重复调整。 */
export interface ArtifactViewerState {
  mode: 'preview' | 'source';
  zoom: number;
  fitWidth: boolean;
  /** JSON 展开路径；初始只展开根。 */
  expandedPaths: string[];
  /** 代码自动换行。 */
  wrap: boolean;
}

export const DEFAULT_VIEWER_STATE: ArtifactViewerState = {
  mode: 'preview',
  zoom: 1,
  fitWidth: false,
  expandedPaths: ['$'],
  wrap: false,
};

export function viewerStateFor(states: Record<string, ArtifactViewerState>, key: string): ArtifactViewerState {
  return states[key] ?? DEFAULT_VIEWER_STATE;
}

export function zoomIn(zoom: number): number {
  return Math.min(4, Math.round((zoom + 0.25) * 100) / 100);
}

export function zoomOut(zoom: number): number {
  return Math.max(0.25, Math.round((zoom - 0.25) * 100) / 100);
}

export function zoomLabel(zoom: number): string {
  return `${Math.round(zoom * 100)}%`;
}
