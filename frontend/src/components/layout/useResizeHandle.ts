import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { RESIZE_KEYBOARD_STEP, RESIZE_KEYBOARD_STEP_LARGE } from './panelResize';

export interface UseResizeHandleOptions {
  label: string;
  value: number;
  min: number;
  max: number;
  /** 右栏分隔线：向左拖/按 ArrowLeft 变宽。 */
  invert?: boolean;
  /** 拖拽中直接写入的 CSS 变量（在最近的 .wb-app 上），避免 React 高频重渲染。 */
  cssVariable: string;
  controlsId?: string;
  onCommit(next: number): void;
  onFocus?(): void;
  onBlur?(): void;
}

interface DragState {
  pointerId: number;
  startX: number;
  latestX: number;
  startWidth: number;
  current: number;
  frame: number | null;
  element: HTMLDivElement;
  target: HTMLElement;
  onMove: (event: PointerEvent) => void;
  onUp: (event: PointerEvent) => void;
  onCancel: (event: PointerEvent) => void;
  onLost: (event: PointerEvent) => void;
}

export function useResizeHandle({
  label, value, min, max, invert = false, cssVariable, controlsId, onCommit, onFocus, onBlur,
}: UseResizeHandleOptions) {
  const handleRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const [dragging, setDragging] = useState(false);

  const valueRef = useRef(value);
  valueRef.current = value;
  const rangeRef = useRef({ min, max });
  rangeRef.current = { min, max };
  const invertRef = useRef(invert);
  invertRef.current = invert;
  const cssVariableRef = useRef(cssVariable);
  cssVariableRef.current = cssVariable;
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;

  const clampToRange = useCallback((next: number) => {
    const { min: lo, max: hi } = rangeRef.current;
    if (hi < lo) return Math.max(0, hi);
    return Math.min(Math.max(next, lo), hi);
  }, []);

  const applyDrag = useCallback((drag: DragState) => {
    const delta = drag.latestX - drag.startX;
    const signed = invertRef.current ? -delta : delta;
    const next = clampToRange(drag.startWidth + signed);
    drag.current = next;
    drag.target.style.setProperty(cssVariableRef.current, `${next}px`);
    drag.element.setAttribute('aria-valuenow', String(Math.round(next)));
  }, [clampToRange]);

  const finishDrag = useCallback((drag: DragState, commit: boolean) => {
    if (dragRef.current !== drag) return;
    if (drag.frame !== null) {
      cancelAnimationFrame(drag.frame);
      drag.frame = null;
      applyDrag(drag);
    }
    dragRef.current = null;
    window.removeEventListener('pointermove', drag.onMove);
    window.removeEventListener('pointerup', drag.onUp);
    window.removeEventListener('pointercancel', drag.onCancel);
    window.removeEventListener('lostpointercapture', drag.onLost);
    try { drag.element.releasePointerCapture(drag.pointerId); } catch { /* 无 capture 能力时忽略。 */ }
    delete document.documentElement.dataset.resizing;
    setDragging(false);
    if (commit) onCommitRef.current(clampToRange(drag.current));
  }, [applyDrag, clampToRange]);

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if ((typeof event.button === 'number' && event.button !== 0) || dragRef.current) return;
    const element = event.currentTarget;
    event.preventDefault();
    const target = element.closest<HTMLElement>('.wb-app') ?? element;
    try { element.setPointerCapture(event.pointerId); } catch { /* jsdom/旧浏览器无 capture。 */ }

    const drag: DragState = {
      pointerId: event.pointerId,
      startX: event.clientX,
      latestX: event.clientX,
      startWidth: valueRef.current,
      current: valueRef.current,
      frame: null,
      element,
      target,
      onMove: (moveEvent) => {
        const current = dragRef.current;
        if (!current || current.pointerId !== moveEvent.pointerId) return;
        current.latestX = moveEvent.clientX;
        if (current.frame !== null) return;
        current.frame = requestAnimationFrame(() => {
          const active = dragRef.current;
          if (!active) return;
          active.frame = null;
          applyDrag(active);
        });
      },
      onUp: (upEvent) => {
        const current = dragRef.current;
        if (!current || current.pointerId !== upEvent.pointerId) return;
        current.latestX = upEvent.clientX;
        finishDrag(current, true);
      },
      onCancel: (cancelEvent) => {
        const current = dragRef.current;
        if (!current || current.pointerId !== cancelEvent.pointerId) return;
        finishDrag(current, true);
      },
      onLost: (lostEvent) => {
        const current = dragRef.current;
        if (!current || current.pointerId !== lostEvent.pointerId) return;
        finishDrag(current, true);
      },
    };
    dragRef.current = drag;
    document.documentElement.dataset.resizing = 'col';
    setDragging(true);
    window.addEventListener('pointermove', drag.onMove);
    window.addEventListener('pointerup', drag.onUp);
    window.addEventListener('pointercancel', drag.onCancel);
    window.addEventListener('lostpointercapture', drag.onLost);
  }, [applyDrag, finishDrag]);

  const onKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    const { min: lo, max: hi } = rangeRef.current;
    const step = event.shiftKey ? RESIZE_KEYBOARD_STEP_LARGE : RESIZE_KEYBOARD_STEP;
    const growKey = invertRef.current ? 'ArrowLeft' : 'ArrowRight';
    const shrinkKey = invertRef.current ? 'ArrowRight' : 'ArrowLeft';
    let next: number | undefined;
    if (event.key === growKey) next = valueRef.current + step;
    else if (event.key === shrinkKey) next = valueRef.current - step;
    else if (event.key === 'Home') next = lo;
    else if (event.key === 'End') next = hi;
    if (next === undefined) return;
    event.preventDefault();
    onCommitRef.current(clampToRange(next));
  }, [clampToRange]);

  useEffect(() => () => {
    const drag = dragRef.current;
    if (drag) finishDrag(drag, false);
  }, [finishDrag]);

  const handleProps = {
    ref: handleRef,
    role: 'separator' as const,
    tabIndex: 0,
    'aria-label': label,
    'aria-orientation': 'vertical' as const,
    'aria-valuenow': Math.round(value),
    'aria-valuemin': Math.round(min),
    'aria-valuemax': Math.round(max),
    'aria-valuetext': `${Math.round(value)} 像素`,
    'aria-controls': controlsId,
    'data-dragging': dragging ? 'true' : undefined,
    onPointerDown,
    onKeyDown,
    onFocus: onFocus ? () => onFocus() : undefined,
    onBlur: onBlur ? () => onBlur() : undefined,
  };

  return { handleRef, dragging, handleProps };
}
