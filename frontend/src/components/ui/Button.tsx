import classNames from 'classnames';
import { LoaderCircle } from 'lucide-react';
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import styles from './ui.module.css';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  /** loading 时替换的进行时文案；缺省沿用 children。 */
  loadingLabel?: string;
  block?: boolean;
  leadingIcon?: ReactNode;
  trailingIcon?: ReactNode;
}

/** 基础按钮：原生 button 语义，loading 时 aria-busy 且禁止重复提交。 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({
  variant = 'secondary', size = 'md', loading = false, loadingLabel, block = false,
  leadingIcon, trailingIcon, className, children, disabled, type = 'button', ...rest
}, ref) {
  return <button
    {...rest}
    ref={ref}
    type={type}
    className={classNames(styles.button, className)}
    data-variant={variant}
    data-size={size}
    data-block={block ? 'true' : undefined}
    data-loading={loading ? 'true' : undefined}
    disabled={disabled || loading}
    aria-busy={loading || undefined}
  >
    {loading
      ? <LoaderCircle className={styles.spin} size={16} aria-hidden="true" />
      : leadingIcon}
    <span className={styles.buttonLabel}>{loading && loadingLabel ? loadingLabel : children}</span>
    {!loading && trailingIcon}
  </button>;
});
