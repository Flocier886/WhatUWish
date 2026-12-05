import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import styles from './LibraryHeader.module.css';

interface LibraryHeaderProps {
  title: string;
  description: string;
  active: 'artifacts' | 'files';
  actions?: ReactNode;
}

/** 库页页面身份：24px 标题、用途说明与本地“产物 / 文件”导航。 */
export function LibraryHeader({ title, description, active, actions }: LibraryHeaderProps) {
  return <header className={styles.header}>
    <div className={styles.heading}>
      <h1>{title}</h1>
      <p>{description}</p>
    </div>
    {actions && <div className={styles.actions}>{actions}</div>}
    <nav className={styles.nav} aria-label="库页面">
      <NavLink to="/artifacts" className={styles.tab} aria-current={active === 'artifacts' ? 'page' : undefined}>产物</NavLink>
      <NavLink to="/files" className={styles.tab} aria-current={active === 'files' ? 'page' : undefined}>文件</NavLink>
    </nav>
  </header>;
}
