import classNames from 'classnames';
import {
  forwardRef, useCallback, useEffect, useId, useRef, useState,
  type ButtonHTMLAttributes, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import styles from './ui.module.css';

export type IconButtonVariant = 'ghost' | 'secondary' | 'primary' | 'danger-ghost';

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
  /** 必填：描述动作而非图标。 */
  label: string;
  variant?: IconButtonVariant;
  size?: 'sm' | 'md' | 'lg';
  children: ReactNode;
  /** 可选悬浮提示：hover 延迟显示、focus 立即显示、Esc 关闭；可访问名称仍由 label 提供。 */
  tooltip?: ReactNode;
  /** hover 延迟，默认 400ms；focus 立即显示。 */
  tooltipDelay?: number;
}

/** 图标按钮：aria-label 必填；窄屏保持 ≥48px 点击热区；内建可选 Tooltip。 */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton({
  label, variant = 'ghost', size = 'md', className, children, type = 'button',
  tooltip, tooltipDelay = 400, title,
  onFocus, onBlur, onMouseEnter, onMouseLeave, onKeyDown, 'aria-describedby': ariaDescribedBy,
  ...rest
}, ref) {
  const tooltipId = useId();
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number }>();
  const timer = useRef<number | undefined>(undefined);
  const anchorRef = useRef<HTMLButtonElement | null>(null);

  const setRef = useCallback((node: HTMLButtonElement | null) => {
    anchorRef.current = node;
    if (typeof ref === 'function') ref(node);
    else if (ref) ref.current = node;
  }, [ref]);

  const showTooltip = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const maxLeft = Math.max(8, window.innerWidth - 240 - 8);
    setPosition({ top: rect.bottom + 8, left: Math.min(Math.max(8, rect.left), maxLeft) });
    setTooltipOpen(true);
  }, []);

  const hideTooltip = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = undefined;
    setTooltipOpen(false);
  }, []);

  useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current);
  }, []);

  useEffect(() => {
    if (!tooltip) hideTooltip();
  }, [tooltip, hideTooltip]);

  useEffect(() => {
    if (!tooltipOpen) return;
    const onKeyDownWindow = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') hideTooltip();
    };
    window.addEventListener('keydown', onKeyDownWindow);
    return () => window.removeEventListener('keydown', onKeyDownWindow);
  }, [tooltipOpen, hideTooltip]);

  const handleMouseEnter = (event: MouseEvent<HTMLButtonElement>) => {
    onMouseEnter?.(event);
    if (!tooltip) return;
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(showTooltip, tooltipDelay);
  };

  const handleMouseLeave = (event: MouseEvent<HTMLButtonElement>) => {
    onMouseLeave?.(event);
    if (tooltip) hideTooltip();
  };

  const handleFocus = (event: FocusEvent<HTMLButtonElement>) => {
    onFocus?.(event);
    if (tooltip) showTooltip();
  };

  const handleBlur = (event: FocusEvent<HTMLButtonElement>) => {
    onBlur?.(event);
    if (tooltip) hideTooltip();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    onKeyDown?.(event);
    if (tooltip && event.key === 'Escape') hideTooltip();
  };

  return <>
    <button
      {...rest}
      ref={setRef}
      type={type}
      className={classNames(styles.iconButton, className)}
      data-variant={variant}
      data-size={size}
      aria-label={label}
      aria-describedby={[ariaDescribedBy, tooltip && tooltipOpen ? tooltipId : undefined].filter(Boolean).join(' ') || undefined}
      title={title ?? (tooltip ? undefined : label)}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
    >
      {children}
    </button>
    {tooltip && tooltipOpen && position && createPortal(
      <div className={styles.tooltip} role="tooltip" id={tooltipId} data-open="true" style={{ top: position.top, left: position.left }}>
        {tooltip}
      </div>, document.body)}
  </>;
});
