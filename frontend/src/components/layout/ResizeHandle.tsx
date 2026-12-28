import { useResizeHandle } from './useResizeHandle';
import styles from './ResizeHandle.module.css';

export interface ResizeHandleProps {
  side: 'rail' | 'inspector';
  label: string;
  value: number;
  min: number;
  max: number;
  /** 右栏分隔线：向左拖变宽。 */
  invert?: boolean;
  cssVariable: string;
  controlsId?: string;
  onChange(next: number): void;
  onFocus?(): void;
  onBlur?(): void;
}

/** 垂直分隔线拖拽手柄：pointer capture + rAF 节流 + 键盘/ARIA。 */
export function ResizeHandle({
  side, label, value, min, max, invert = false, cssVariable, controlsId, onChange, onFocus, onBlur,
}: ResizeHandleProps) {
  const { handleProps, dragging } = useResizeHandle({
    label, value, min, max, invert, cssVariable, controlsId, onCommit: onChange, onFocus, onBlur,
  });
  return <div
    {...handleProps}
    className={`${styles.handle} ${side === 'rail' ? styles.rail : styles.inspector}`}
    data-side={side}
    data-dragging={dragging ? 'true' : undefined}
  />;
}
