import classNames from 'classnames';
import { CircleAlert } from 'lucide-react';
import { forwardRef, useEffect, useId, useRef, type TextareaHTMLAttributes } from 'react';
import styles from './ui.module.css';

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  hideLabel?: boolean;
  help?: string;
  error?: string;
  showCount?: boolean;
  autoGrow?: boolean;
  /** 交给外层容器绘制边框/焦点环时使用（如工作台 Composer）。 */
  bare?: boolean;
  containerClassName?: string;
}

/** 多行输入：Enter 换行；字数与帮助/错误均通过 aria-describedby 关联。 */
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea({
  label, hideLabel = false, help, error, showCount = false, autoGrow = false, bare = false,
  containerClassName, className, id, value, disabled, maxLength, rows = 3, onChange, ...rest
}, forwardedRef) {
  const autoId = useId();
  const textareaId = id ?? `${autoId}-textarea`;
  const helpId = `${autoId}-help`;
  const errorId = `${autoId}-error`;
  const countId = `${autoId}-count`;
  const localRef = useRef<HTMLTextAreaElement | null>(null);
  const describedBy = [help && helpId, error && errorId, showCount && maxLength && countId]
    .filter(Boolean).join(' ') || undefined;
  const length = typeof value === 'string' ? value.length : 0;
  const over = Boolean(maxLength && length > maxLength);

  useEffect(() => {
    if (!autoGrow) return;
    const element = localRef.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, 240)}px`;
  }, [autoGrow, value]);

  return <div className={classNames(styles.field, containerClassName)}>
    {label && (hideLabel
      ? <label className={styles.visuallyHidden} htmlFor={textareaId}>{label}</label>
      : <label className={styles.label} htmlFor={textareaId}>{label}</label>)}
    <div className={styles.textareaShell}
      data-invalid={error ? 'true' : undefined}
      data-disabled={disabled ? 'true' : undefined}
      data-bare={bare ? 'true' : undefined}>
      <textarea
        {...rest}
        ref={(element) => {
          localRef.current = element;
          if (typeof forwardedRef === 'function') forwardedRef(element);
          else if (forwardedRef) forwardedRef.current = element;
        }}
        id={textareaId}
        className={classNames(styles.textarea, className)}
        value={value}
        rows={rows}
        maxLength={maxLength}
        disabled={disabled}
        data-resize={autoGrow ? 'none' : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        onChange={onChange}
      />
      {showCount && maxLength && <span className={styles.counter} id={countId} data-over={over ? 'true' : undefined}>
        {length} / {maxLength}
      </span>}
    </div>
    {help && <p className={styles.help} id={helpId}>{help}</p>}
    {error && <p className={styles.fieldError} id={errorId} role="alert">
      <CircleAlert className={styles.errorIcon} size={13} aria-hidden="true" />{error}
    </p>}
  </div>;
});
