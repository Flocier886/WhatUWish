import { cloneElement, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import styles from './ui.module.css';

interface TooltipChildProps {
  'aria-describedby'?: string;
  onMouseEnter?(event: React.MouseEvent): void;
  onMouseLeave?(event: React.MouseEvent): void;
  onFocus?(event: React.FocusEvent): void;
  onBlur?(event: React.FocusEvent): void;
  onKeyDown?(event: React.KeyboardEvent): void;
}

export interface TooltipProps {
  content: ReactNode;
  children: ReactElement<TooltipChildProps>;
  /** hover 延迟，默认 400ms；focus 立即显示。 */
  delay?: number;
}

/** Tooltip：hover 延迟、focus 立即、Esc 关闭；目标始终保留焦点。 */
export function Tooltip({ content, children, delay = 400 }: TooltipProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number }>();
  const timer = useRef<number | undefined>(undefined);
  const anchorRef = useRef<HTMLElement | null>(null);

  const show = () => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    setPosition({ top: rect.bottom + 8, left: Math.max(8, rect.left) });
    setOpen(true);
  };

  const hide = () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = undefined;
    setOpen(false);
  };

  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') hide(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const child = children;
  return <>
    {cloneElement(child, {
      ref: (element: HTMLElement | null) => { anchorRef.current = element; },
      'aria-describedby': [child.props['aria-describedby'], open ? id : undefined].filter(Boolean).join(' ') || undefined,
      onMouseEnter: (event: React.MouseEvent) => {
        child.props.onMouseEnter?.(event);
        if (timer.current) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(show, delay);
      },
      onMouseLeave: (event: React.MouseEvent) => { child.props.onMouseLeave?.(event); hide(); },
      onFocus: (event: React.FocusEvent) => { child.props.onFocus?.(event); show(); },
      onBlur: (event: React.FocusEvent) => { child.props.onBlur?.(event); hide(); },
    } as TooltipChildProps)}
    {open && position && createPortal(
      <div className={styles.tooltip} role="tooltip" id={id} data-open="true" style={{ top: position.top, left: position.left }}>
        {content}
      </div>, document.body)}
  </>;
}
