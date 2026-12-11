import { lazy, Suspense } from 'react';
import type { GenUiCanvas } from './projectGenUiCanvases';

/**
 * T-20261211-109：GenUI 画布（含 motion 动效）只在真正出现画布内容时加载。
 * 首屏无 GenUI 时不得请求 `vendor-motion`；动态 import 是唯一的 motion 入口边界。
 */
const GenUiCanvasView = lazy(() => import('./GenUiCanvasView').then((module) => ({ default: module.GenUiCanvasView })));

export function LazyGenUiCanvasView({ canvas, onOpenWorkspace, compactEntry = false }: {
  canvas: GenUiCanvas;
  onOpenWorkspace?: () => void;
  compactEntry?: boolean;
}) {
  if (compactEntry) {
    return <Suspense fallback={<div className="genui-entry" role="status" aria-live="polite">正在加载交互画布…</div>}>
      <GenUiCanvasView canvas={canvas} onOpenWorkspace={onOpenWorkspace} compactEntry />
    </Suspense>;
  }
  return <Suspense fallback={<section className="genui-surface" role="status" aria-live="polite"><p>正在加载交互画布…</p></section>}>
    <GenUiCanvasView canvas={canvas} onOpenWorkspace={onOpenWorkspace} />
  </Suspense>;
}
