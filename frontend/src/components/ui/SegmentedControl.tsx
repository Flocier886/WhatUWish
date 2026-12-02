import classNames from 'classnames';
import { useRef, type KeyboardEvent } from 'react';
import styles from './ui.module.css';

export interface SegmentOption {
  value: string;
  label: string;
  disabled?: boolean;
  count?: number;
}

export interface SegmentedControlProps {
  options: SegmentOption[];
  value: string;
  onChange(value: string): void;
  variant?: 'pill' | 'underline';
  ariaLabel: string;
  className?: string;
}

/** 互斥选择：radiogroup 语义，roving tabindex，方向键移动即选择。 */
export function SegmentedControl({ options, value, onChange, variant = 'pill', ariaLabel, className }: SegmentedControlProps) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const enabled = options.map((option, index) => option.disabled ? -1 : index).filter((index) => index >= 0);
    if (enabled.length === 0) return;
    let nextIndex: number | undefined;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = enabled[(enabled.indexOf(selectedIndex) + 1) % enabled.length];
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = enabled[(enabled.indexOf(selectedIndex) - 1 + enabled.length) % enabled.length];
    } else if (event.key === 'Home') {
      nextIndex = enabled[0];
    } else if (event.key === 'End') {
      nextIndex = enabled[enabled.length - 1];
    }
    if (nextIndex === undefined) return;
    event.preventDefault();
    const next = options[nextIndex];
    onChange(next.value);
    refs.current[next.value]?.focus();
  };

  return <div className={classNames(styles.segmented, className)} data-variant={variant}
    role="radiogroup" aria-label={ariaLabel} onKeyDown={move}>
    {options.map((option) => {
      const checked = option.value === value;
      return <button key={option.value} ref={(element) => { refs.current[option.value] = element; }}
        type="button" role="radio" aria-checked={checked}
        tabIndex={checked ? 0 : -1}
        disabled={option.disabled}
        className={styles.segment}
        onClick={() => onChange(option.value)}>
        {option.label}
        {option.count !== undefined && <span aria-hidden="true">{option.count}</span>}
      </button>;
    })}
  </div>;
}
