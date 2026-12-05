import { Sparkles } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { capabilities } from './capabilities';
import styles from './CapabilityMenu.module.css';

interface CapabilityMenuProps {
  /** 顶栏用 text；输入区用 compact，保持与其它工具按钮同高。 */
  variant?: 'topbar' | 'compact';
  className?: string;
  /** 输入区贴近视口底部，菜单向上展开，避免被裁掉。 */
  placement?: 'down' | 'up';
}

/**
 * 可见的“能力”入口。菜单同时回答“是什么 / 什么时候用 / 第一次怎么用”，
 * 链接全部指向真实路由，不造占位。
 */
export function CapabilityMenu({ variant = 'topbar', className, placement = 'down' }: CapabilityMenuProps) {
  const [open, setOpen] = useState(false);
  const [menuLeft, setMenuLeft] = useState<number | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const close = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
  };

  /**
   * 菜单默认右对齐触发按钮；窄屏顶栏/输入区按钮右侧还有其它控件，
   * 360px 菜单会从视口左侧溢出。打开时按视口边界收敛，保持 12px 安全边距。
   */
  useLayoutEffect(() => {
    if (!open) { setMenuLeft(null); return; }
    const update = () => {
      const wrap = wrapRef.current;
      const menu = menuRef.current;
      if (!wrap || !menu) return;
      const wrapRect = wrap.getBoundingClientRect();
      const width = menu.offsetWidth;
      const viewport = document.documentElement.clientWidth || window.innerWidth;
      const margin = 12;
      const desired = wrapRect.right - width;
      const clamped = Math.min(Math.max(desired, margin), Math.max(margin, viewport - margin - width));
      setMenuLeft(clamped - wrapRect.left);
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
    const onPointerDown = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); close(true); return; }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
      if (items.length === 0) return;
      const index = items.indexOf(document.activeElement as HTMLElement);
      const next = event.key === 'ArrowDown' ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
      items[next].focus();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return <div ref={wrapRef} className={`${styles.wrap} ${className ?? ''}`}>
    <button ref={triggerRef} type="button" className={`${styles.trigger} ${variant === 'compact' ? styles.compact : ''}`}
      aria-haspopup="menu" aria-expanded={open}
      onClick={() => setOpen((value) => !value)}
      onKeyDown={(event) => { if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); } }}>
      <Sparkles size={15} aria-hidden="true" /><span>能力</span>
    </button>
    {open && <div ref={menuRef} role="menu" aria-label="特殊能力"
      className={`${styles.menu} ${placement === 'up' ? styles.menuUp : ''}`}
      style={menuLeft == null ? undefined : { left: menuLeft, right: 'auto' }}>
      <p className={styles.menuTitle}>特殊能力</p>
      {capabilities.map((capability) => {
        const Icon = capability.icon;
        return <Link key={capability.id} role="menuitem" to={capability.to} className={styles.item} onClick={() => close()}>
          <span className={styles.itemIcon} aria-hidden="true"><Icon size={17} /></span>
          <span className={styles.itemCopy}>
            <strong>{capability.title}</strong>
            <small>{capability.description}</small>
            <span className={styles.when}>什么时候用：{capability.when}</span>
            <span className={styles.first}>第一次：{capability.first}</span>
          </span>
        </Link>;
      })}
    </div>}
  </div>;
}
