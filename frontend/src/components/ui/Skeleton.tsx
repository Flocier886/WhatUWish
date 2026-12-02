import classNames from 'classnames';
import styles from './ui.module.css';

export interface SkeletonProps {
  variant?: 'text' | 'title' | 'block' | 'list';
  lines?: number;
  label?: string;
  className?: string;
}

/** 加载占位：外层 role=status + 可读文案；reduced-motion 下不闪烁。 */
export function Skeleton({ variant = 'text', lines = 3, label = '正在加载…', className }: SkeletonProps) {
  if (variant === 'list') {
    return <div className={classNames(styles.skeletonWrap, className)} role="status" aria-live="polite">
      <span className={styles.visuallyHidden}>{label}</span>
      {Array.from({ length: Math.max(1, lines) }).map((_, index) => <div className={styles.skeletonRow} key={index} aria-hidden="true">
        <span className={classNames(styles.skeleton, styles.skeletonLineShort)} data-variant="text" />
        <span className={styles.skeleton} data-variant="text" />
      </div>)}
    </div>;
  }
  if (variant === 'block') {
    return <div className={classNames(styles.skeletonWrap, className)} role="status" aria-live="polite">
      <span className={styles.visuallyHidden}>{label}</span>
      <span className={styles.skeleton} data-variant="block" aria-hidden="true" />
    </div>;
  }
  return <div className={classNames(styles.skeletonWrap, className)} role="status" aria-live="polite">
    <span className={styles.visuallyHidden}>{label}</span>
    {Array.from({ length: Math.max(1, lines) }).map((_, index) => <span key={index}
      className={styles.skeleton} data-variant={variant} aria-hidden="true" />)}
  </div>;
}
