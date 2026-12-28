import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
  type ReactNode, type RefObject,
} from 'react';
import {
  VIEWER_ZOOM_MAX, VIEWER_ZOOM_MIN, zoomIn as nextZoomIn, zoomOut as nextZoomOut,
} from '../workspace/viewState';

/**
 * T-20261228-502：HTML Slides 演示预览的宿主状态（仅前端组件状态，无后端字段）。
 *
 * 百分比相对「适应窗口」基准：fit 态 = 100%；步进 25%；范围 50%–200%。
 * 全屏优先 Fullscreen API 作用于舞台壳层；被拒绝/不可用时回退到应用内 fixed 全屏 dialog。
 */
export type SlidesFullscreenMode = 'inline' | 'native' | 'fallback';

export interface SlidesPreviewController {
  fit: boolean;
  zoom: number;
  zoomPercent: number;
  /** 每次点击「适应窗口」递增，供舞台把预览区滚动重置回左上。 */
  fitRevision: number;
  fullscreen: boolean;
  fullscreenMode: SlidesFullscreenMode;
  canZoomIn: boolean;
  canZoomOut: boolean;
  stageShellRef: RefObject<HTMLDivElement | null>;
  fullscreenButtonRef: RefObject<HTMLButtonElement | null>;
  setFit(): void;
  zoomIn(): void;
  zoomOut(): void;
  enterFullscreen(): Promise<void>;
  exitFullscreen(): Promise<void>;
  toggleFullscreen(): void;
}

const SlidesPreviewContext = createContext<SlidesPreviewController | undefined>(undefined);

export function useSlidesPreviewController(resetKey?: string): SlidesPreviewController {
  const [fit, setFitState] = useState(true);
  const [zoom, setZoomState] = useState(1);
  const [fitRevision, setFitRevision] = useState(0);
  const [fullscreenMode, setFullscreenMode] = useState<SlidesFullscreenMode>('inline');
  const stageShellRef = useRef<HTMLDivElement>(null);
  const fullscreenButtonRef = useRef<HTMLButtonElement>(null);
  const fullscreenModeRef = useRef<SlidesFullscreenMode>('inline');
  fullscreenModeRef.current = fullscreenMode;
  const wasFullscreenRef = useRef(false);

  // 等子树的 inert 清理提交后再回焦，避免回退全屏态下焦点落在 inert 按钮上失败。
  useEffect(() => {
    const fullscreen = fullscreenMode !== 'inline';
    if (wasFullscreenRef.current && !fullscreen) fullscreenButtonRef.current?.focus();
    wasFullscreenRef.current = fullscreen;
  }, [fullscreenMode]);

  const setFit = useCallback(() => {
    setFitState(true);
    setZoomState(1);
    setFitRevision((value) => value + 1);
  }, []);

  const zoomIn = useCallback(() => {
    setFitState(false);
    setZoomState((value) => nextZoomIn(value));
  }, []);

  const zoomOut = useCallback(() => {
    setFitState(false);
    setZoomState((value) => nextZoomOut(value));
  }, []);

  const enterFullscreen = useCallback(async () => {
    if (fullscreenModeRef.current !== 'inline') return;
    const element = stageShellRef.current;
    if (element && typeof element.requestFullscreen === 'function' && document.fullscreenEnabled !== false) {
      try {
        await element.requestFullscreen();
        setFullscreenMode('native');
        return;
      } catch {
        // 浏览器或父级 Dialog 拒绝全屏时回退到应用内全屏态，保证始终可退出。
      }
    }
    setFullscreenMode('fallback');
  }, []);

  const exitFullscreen = useCallback(async () => {
    if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
      try {
        await document.exitFullscreen();
      } catch {
        // 浏览器可能已自行退出全屏；继续同步本地状态。
      }
    }
    setFullscreenMode('inline');
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (fullscreenModeRef.current !== 'inline') void exitFullscreen();
    else void enterFullscreen();
  }, [enterFullscreen, exitFullscreen]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      const element = stageShellRef.current;
      if (document.fullscreenElement && element && document.fullscreenElement === element) {
        setFullscreenMode('native');
        return;
      }
      if (fullscreenModeRef.current === 'native') setFullscreenMode('inline');
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  useEffect(() => {
    if (fullscreenMode === 'inline') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      void exitFullscreen();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [exitFullscreen, fullscreenMode]);

  // 切换产物时回到默认「适应窗口 100%」且退出全屏，避免旧缩放粘到新文档。
  useEffect(() => {
    setFitState(true);
    setZoomState(1);
    setFitRevision((value) => value + 1);
    if (fullscreenModeRef.current !== 'inline') {
      if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
        void document.exitFullscreen().catch(() => undefined);
      }
      setFullscreenMode('inline');
    }
  }, [resetKey]);

  return useMemo<SlidesPreviewController>(() => ({
    fit,
    zoom,
    zoomPercent: Math.round(zoom * 100),
    fitRevision,
    fullscreen: fullscreenMode !== 'inline',
    fullscreenMode,
    canZoomIn: zoom < VIEWER_ZOOM_MAX - 0.001,
    canZoomOut: zoom > VIEWER_ZOOM_MIN + 0.001,
    stageShellRef,
    fullscreenButtonRef,
    setFit,
    zoomIn,
    zoomOut,
    enterFullscreen,
    exitFullscreen,
    toggleFullscreen,
  }), [
    fit, zoom, fitRevision, fullscreenMode, setFit, zoomIn, zoomOut,
    enterFullscreen, exitFullscreen, toggleFullscreen,
  ]);
}

export function SlidesPreviewProvider({
  resetKey, children,
}: {
  resetKey?: string;
  children: ReactNode;
}) {
  const controller = useSlidesPreviewController(resetKey);
  return <SlidesPreviewContext.Provider value={controller}>{children}</SlidesPreviewContext.Provider>;
}

export function useSlidesPreview(): SlidesPreviewController | undefined {
  return useContext(SlidesPreviewContext);
}
