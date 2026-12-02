import { CircleAlert } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import styles from './ui.module.css';

export interface FormFieldProps {
  label: string;
  htmlFor?: string;
  required?: boolean;
  help?: string;
  error?: string;
  children: ReactNode;
  /** 用于把 help/error 的 id 交给控件设置 aria-describedby。 */
  describedBy?: string;
  className?: string;
}

/** 表单字段容器：label 在上，help/error 在下；错误优先于帮助文案。 */
export function FormField({ label, htmlFor, required = false, help, error, children, describedBy, className }: FormFieldProps) {
  const autoId = useId();
  const helpId = `${describedBy ?? autoId}-help`;
  const errorId = `${describedBy ?? autoId}-error`;
  return <div className={[styles.field, className].filter(Boolean).join(' ')}>
    <label className={styles.label} htmlFor={htmlFor}>
      {label}{required && <span className={styles.required} aria-hidden="true">*</span>}
    </label>
    {children}
    {help && <p className={styles.help} id={helpId}>{help}</p>}
    {error && <p className={styles.fieldError} id={errorId} role="alert">
      <CircleAlert className={styles.errorIcon} size={13} aria-hidden="true" />{error}
    </p>}
  </div>;
}
