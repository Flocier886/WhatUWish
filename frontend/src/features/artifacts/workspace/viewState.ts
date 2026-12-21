/** 单查看器的显示状态；切换产物时按文档标签保留，避免重复调整。 */
export interface ArtifactViewerState {
  mode: 'preview' | 'source';
  zoom: number;
  fitWidth: boolean;
  /** JSON 展开路径；初始只展开根。 */
  expandedPaths: string[];
  /** 代码自动换行。 */
  wrap: boolean;
  /** T-20261214-192：滚动位置（切走时快照，切回在内容 READY 后恢复）。 */
  scrollTop?: number;
  /** T-20261214-192：PDF 页码/缩放；keep-alive 下保留，刷新后 best-effort。 */
  pdfPage?: number;
  pdfZoom?: number;
  /** T-20261214-192：媒体播放位置；切走暂停、切回不自动播放。 */
  mediaTime?: number;
  mediaPaused?: boolean;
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

/** 图片/SVG 缩放边界（spec §4.3：0.5–2.0，步进 0.25）。 */
export const VIEWER_ZOOM_MIN = 0.5;
export const VIEWER_ZOOM_MAX = 2;
export const VIEWER_ZOOM_STEP = 0.25;

export function zoomIn(zoom: number): number {
  return Math.min(VIEWER_ZOOM_MAX, Math.round((zoom + VIEWER_ZOOM_STEP) * 100) / 100);
}

export function zoomOut(zoom: number): number {
  return Math.max(VIEWER_ZOOM_MIN, Math.round((zoom - VIEWER_ZOOM_STEP) * 100) / 100);
}

export function zoomLabel(zoom: number): string {
  return `${Math.round(zoom * 100)}%`;
}
