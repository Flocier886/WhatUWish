import classNames from 'classnames';
import { LoaderCircle } from 'lucide-react';
import styles from './ui.module.css';

export interface SpinnerProps {
  /** 直径（px）。 */
  size?: number;
  /** 可读名称；提供时作为 status 播报，省略时视为装饰性（aria-hidden）。 */
  label?: string;
  className?: string;
}

/**
 * 统一加载指示。旋转动效复用 ui.module.css 的 `.spin`，其 reduced-motion 规则会关闭动画；
 * 可用性由调用方在按钮 disabled/文字中补足，不单独阻止操作。
 */
export function Spinner({ size = 16, label, className }: SpinnerProps) {
  return <LoaderCircle
    className={classNames(styles.spin, className)}
    size={size}
    role={label ? 'status' : undefined}
    aria-label={label}
    aria-hidden={label ? undefined : true}
  />;
}
