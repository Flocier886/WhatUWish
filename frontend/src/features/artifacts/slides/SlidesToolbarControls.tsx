import { Maximize2, Minimize2, ZoomIn, ZoomOut } from 'lucide-react';
import { ToolbarIconButton } from '../viewer/ViewerToolbar';
import toolbarStyles from '../viewer/ViewerToolbar.module.css';
import { useSlidesPreview } from './SlidesPreviewContext';

/**
 * T-20261228-502：Slides 演示预览工具条控件。
 * 只做「适应窗口 / 缩小 / 百分比 / 放大 / 全屏」，不出现页码或宿主假翻页按钮。
 */
export function SlidesToolbarControls() {
  const slides = useSlidesPreview();
  if (!slides) return null;
  const fullscreenLabel = slides.fullscreen ? '退出全屏' : '全屏';
  return <>
    <button
      type="button"
      className={`${toolbarStyles.toolButton} ${toolbarStyles.fitText}`}
      aria-label="适应窗口"
      title="适应窗口"
      aria-pressed={slides.fit}
      onClick={slides.setFit}
    >适应窗口</button>
    <div className={toolbarStyles.zoomGroup} role="group" aria-label="缩放">
      <ToolbarIconButton label="缩小" title="缩小" disabled={!slides.canZoomOut} onClick={slides.zoomOut}>
        <ZoomOut size={16} aria-hidden="true" />
      </ToolbarIconButton>
      <span
        className={toolbarStyles.zoomValue}
        aria-live="polite"
        data-testid="slides-zoom-value"
        title={`缩放 ${slides.zoomPercent}%（相对适应窗口）`}
      >{slides.zoomPercent}%</span>
      <ToolbarIconButton label="放大" title="放大" disabled={!slides.canZoomIn} onClick={slides.zoomIn}>
        <ZoomIn size={16} aria-hidden="true" />
      </ToolbarIconButton>
    </div>
    <ToolbarIconButton
      ref={slides.fullscreenButtonRef}
      label={fullscreenLabel}
      title={fullscreenLabel}
      pressed={slides.fullscreen}
      className={toolbarStyles.labeled}
      onClick={slides.toggleFullscreen}
    >
      {slides.fullscreen
        ? <Minimize2 size={16} aria-hidden="true" />
        : <Maximize2 size={16} aria-hidden="true" />}
      <span>{fullscreenLabel}</span>
    </ToolbarIconButton>
  </>;
}
