import classNames from 'classnames';
import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import styles from './ui.module.css';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps {
  label?: string;
  hideLabel?: boolean;
  options: SelectOption[];
  value?: string;
  onChange(value: string): void;
  placeholder?: string;
  disabled?: boolean;
  emptyText?: string;
  className?: string;
}

/** 单选列表：combobox/listbox 语义，支持方向键、Home/End、Esc 与 Tab 关闭。 */
export function Select({
  label = '选择', hideLabel = false, options, value, onChange, placeholder = '请选择',
  disabled = false, emptyText = '没有可选项', className,
}: SelectProps) {
  const autoId = useId();
  const labelId = `${autoId}-label`;
  const listId = `${autoId}-list`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(() => Math.max(0, options.findIndex((option) => option.value === value)));

  const selectedIndex = options.findIndex((option) => option.value === value);
  const selected = options[selectedIndex];
  const enabledIndexes = options.map((option, index) => option.disabled ? -1 : index).filter((index) => index >= 0);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  const moveActive = (direction: 1 | -1) => {
    if (enabledIndexes.length === 0) return;
    const current = enabledIndexes.indexOf(activeIndex);
    const next = current < 0
      ? enabledIndexes[0]
      : enabledIndexes[(current + direction + enabledIndexes.length) % enabledIndexes.length];
    setActiveIndex(next);
  };

  const choose = (index: number) => {
    const option = options[index];
    if (!option || option.disabled) return;
    onChange(option.value);
    setActiveIndex(index);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(selectedIndex >= 0 ? selectedIndex : Math.max(0, enabledIndexes[0] ?? 0));
        return;
      }
      moveActive(event.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      if (!open) return;
      event.preventDefault();
      setActiveIndex(event.key === 'Home' ? enabledIndexes[0] : enabledIndexes[enabledIndexes.length - 1]);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!open) { setOpen(true); return; }
      choose(activeIndex);
      return;
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    }
  };

  return <div ref={wrapRef} className={classNames(styles.selectWrap, className)}>
    <span className={classNames(hideLabel ? styles.visuallyHidden : styles.label)} id={labelId}>{label}</span>
    <button ref={triggerRef} type="button" className={styles.selectTrigger}
      role="combobox" aria-haspopup="listbox" aria-expanded={open}
      aria-controls={listId} aria-labelledby={labelId}
      aria-activedescendant={open ? `${autoId}-option-${activeIndex}` : undefined}
      disabled={disabled}
      onClick={() => setOpen((current) => !current)}
      onKeyDown={onKeyDown}
      onBlur={(event) => { if (!wrapRef.current?.contains(event.relatedTarget as Node)) setOpen(false); }}>
      <span className={selected ? undefined : styles.selectPlaceholder}>{selected?.label ?? placeholder}</span>
      <ChevronDown className={styles.selectChevron} size={16} aria-hidden="true" />
    </button>
    {open && <ul className={styles.selectList} role="listbox" id={listId} aria-labelledby={labelId}>
      {options.length === 0 && <li className={styles.selectEmpty}>{emptyText}</li>}
      {options.map((option, index) => {
        const isSelected = option.value === value;
        return <li key={option.value}
          id={`${autoId}-option-${index}`}
          role="option"
          aria-selected={isSelected}
          aria-disabled={option.disabled || undefined}
          className={styles.selectOption}
          data-active={index === activeIndex ? 'true' : undefined}
          onMouseEnter={() => { if (!option.disabled) setActiveIndex(index); }}
          onMouseDown={(event) => { event.preventDefault(); choose(index); }}>
          <span>{option.label}</span>
          {isSelected && <Check size={15} aria-hidden="true" />}
        </li>;
      })}
    </ul>}
  </div>;
}
