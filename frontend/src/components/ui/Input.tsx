import classNames from 'classnames';
import { CircleAlert, Search, X } from 'lucide-react';
import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react';
import styles from './ui.module.css';

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  label?: string;
  /** 视觉隐藏 label，仍保留可访问名称。 */
  hideLabel?: boolean;
  help?: string;
  error?: string;
  variant?: 'text' | 'search';
  inputSize?: 'sm' | 'md';
  leadingIcon?: ReactNode;
  trailing?: ReactNode;
  clearable?: boolean;
  clearLabel?: string;
  onClear?(): void;
  containerClassName?: string;
}

/** 单行输入：label/help/error 通过 aria-describedby 关联，search 变体支持 Esc 清除。 */
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input({
  label, hideLabel = false, help, error, variant = 'text', inputSize = 'md',
  leadingIcon, trailing, clearable = false, clearLabel = '清除输入', onClear,
  containerClassName, className, id, value, disabled, readOnly, type, onKeyDown, ...rest
}, ref) {
  const autoId = useId();
  const inputId = id ?? `${autoId}-input`;
  const helpId = `${autoId}-help`;
  const errorId = `${autoId}-error`;
  const describedBy = [help && helpId, error && errorId].filter(Boolean).join(' ') || undefined;
  const Icon = variant === 'search' ? <Search size={16} aria-hidden="true" /> : leadingIcon;
  const showClear = clearable && Boolean(value) && !disabled && !readOnly;

  return <div className={classNames(styles.field, containerClassName)}>
    {label && (hideLabel
      ? <label className={styles.visuallyHidden} htmlFor={inputId}>{label}</label>
      : <label className={styles.label} htmlFor={inputId}>{label}</label>)}
    <div className={styles.inputShell}
      data-invalid={error ? 'true' : undefined}
      data-disabled={disabled ? 'true' : undefined}
      data-readonly={readOnly ? 'true' : undefined}>
      {Icon && <span className={styles.inputIcon}>{Icon}</span>}
      <input
        {...rest}
        ref={ref}
        id={inputId}
        className={classNames(styles.input, className)}
        data-size={inputSize}
        value={value}
        type={type ?? (variant === 'search' ? 'search' : 'text')}
        disabled={disabled}
        readOnly={readOnly}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && showClear) {
            event.preventDefault();
            onClear?.();
          }
          onKeyDown?.(event);
        }}
      />
      {showClear && <button type="button" className={styles.clearButton} aria-label={clearLabel} onClick={onClear}>
        <X size={14} aria-hidden="true" />
      </button>}
      {trailing}
    </div>
    {help && <p className={styles.help} id={helpId}>{help}</p>}
    {error && <p className={styles.fieldError} id={errorId} role="alert">
      <CircleAlert className={styles.errorIcon} size={13} aria-hidden="true" />{error}
    </p>}
  </div>;
});
