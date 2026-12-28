import { Minimize2 } from 'lucide-react';
import {
  useEffect, useLayoutEffect, useRef, useState, type RefObject,
} from 'react';
import type { ArtifactRendererProps } from './MarkdownArtifactRenderer';
import { SandboxedHtmlFrame, type HtmlPickerMountOptions } from './SandboxedHtmlArtifactRenderer';
import {
  SlidesPreviewProvider, useSlidesPreview,
} from '../slides/SlidesPreviewContext';
import styles from './SlidesArtifactRenderer.module.css';

interface SlidesArtifactRendererProps extends ArtifactRendererProps {
  picker?: boolean | HtmlPickerMountOptions;
}

/**
 * 全屏回退态把背景兄弟节点标为 inert：从舞台壳层沿祖先链向上，逐层标记
 * 不在路径上的兄弟节点，退出时恢复。浏览器原生 fullscreen 由 UA 隔离背景。
 */
function useInertBackground(active: boolean, rootRef: RefObject<HTMLElement | null> | undefined) {
  useEffect(() => {
    if (!active) return;
    const root = rootRef?.current;
    if (!root) return;
    const changed: Element[] = [];
    let node: Element | null = root;
    while (node && node !== document.body) {
      const parent: Element | null = node.parentElement;
      if (!parent) break;
      for (const sibling of Array.from(parent.children)) {
        if (sibling === node) continue;
        if (sibling.hasAttribute('inert')) continue;
        sibling.setAttribute('inert', '');
        changed.push(sibling);
      }
      node = parent;
    }
    return () => {
      for (const element of changed) element.removeAttribute('inert');
    };
  }, [active, rootRef]);
}

function SlidesStage({ preview, picker, scrollRootRef }: SlidesArtifactRendererProps) {
  const slides = useSlidesPreview();
  const viewportRef = useRef<HTMLDivElement>(null);
  const exitButtonRef = useRef<HTMLButtonElement>(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const measure = () => {
      const rect = element.getBoundingClientRect();
      const width = element.clientWidth || rect.width;
      const height = element.clientHeight || rect.height;
      setViewport((previous) => (
        previous.width === width && previous.height === height ? previous : { width, height }
      ));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!slides?.fullscreen) return;
    exitButtonRef.current?.focus();
  }, [slides?.fullscreen]);

  useEffect(() => {
    const root = scrollRootRef.current;
    if (!root) return;
    root.scrollTop = 0;
    root.scrollLeft = 0;
  }, [scrollRootRef, slides?.fitRevision]);

  useInertBackground(slides?.fullscreenMode === 'fallback', slides?.stageShellRef);

  if (!slides) return null;

  const availW = Math.max(0, viewport.width);
  const availH = Math.max(0, viewport.height);
  // 独立预览弹层/库内联预览的高度由内容撑开时，先用可用宽度按 16:9 定舞台高度。
  const fitW = availH > 0 ? Math.min(availW, (availH * 16) / 9) : availW;
  const fitH = (fitW * 9) / 16;
  const stageW = fitW * slides.zoom;
  const stageH = fitH * slides.zoom;
  const overflowing = stageW > availW + 0.5 || stageH > availH + 0.5;
  const fallback = slides.fullscreenMode === 'fallback';

  return <div className={styles.root}>
    <div
      ref={slides.stageShellRef}
      className={styles.shell}
      data-testid="slides-shell"
      data-fullscreen={slides.fullscreenMode === 'inline' ? undefined : slides.fullscreenMode}
      role={fallback ? 'dialog' : undefined}
      aria-modal={fallback ? true : undefined}
      aria-label={fallback ? '全屏演示' : undefined}
    >
      <div
        ref={viewportRef}
        className={styles.viewport}
        data-testid="slides-viewport"
        data-overflow={overflowing ? 'true' : 'false'}
      >
        <div
          className={styles.stage}
          data-testid="slides-stage"
          style={{ width: `${stageW}px`, height: `${stageH}px` }}
        >
          <SandboxedHtmlFrame preview={preview} picker={picker} className={styles.frame} />
        </div>
      </div>
      {slides.fullscreen && <button
        ref={exitButtonRef}
        type="button"
        className={styles.exitButton}
        onClick={() => { void slides.exitFullscreen(); }}
      >
        <Minimize2 size={16} aria-hidden="true" /><span>退出全屏</span>
      </button>}
    </div>
  </div>;
}

/**
 * T-20261228-502：`html-slides` 专用演示预览宿主。
 * 16:9 舞台按可用区域「适应窗口」居中；文档自身翻页/播放控件保持原样可点；
 * 宿主不注入/改写文档脚本，也不伪造页码或翻页按钮。
 * 单独挂在 ArtifactViewerPane 外时自建默认控制器，避免依赖宿主工具栏。
 */
export function SlidesArtifactRenderer(props: SlidesArtifactRendererProps) {
  const existing = useSlidesPreview();
  if (existing) return <SlidesStage {...props} />;
  return <SlidesPreviewProvider><SlidesStage {...props} /></SlidesPreviewProvider>;
}
