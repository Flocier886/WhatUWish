import classNames from 'classnames';
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import styles from './ui.module.css';

export type IconButtonVariant = 'ghost' | 'secondary' | 'primary' | 'danger-ghost';

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
  /** 必填：描述动作而非图标。 */
  label: string;
  variant?: IconButtonVariant;
  size?: 'sm' | 'md' | 'lg';
  children: ReactNode;
}

/** 图标按钮：aria-label 必填；窄屏保持 ≥48px 点击热区。 */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton({
  label, variant = 'ghost', size = 'md', className, children, type = 'button', ...rest
}, ref) {
  return <button
    {...rest}
    ref={ref}
    type={type}
    className={classNames(styles.iconButton, className)}
    data-variant={variant}
    data-size={size}
    aria-label={label}
    title={rest.title ?? label}
  >
    {children}
  </button>;
});
