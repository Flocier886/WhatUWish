import { LoaderCircle, MoreHorizontal } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import styles from './TurnActionBar.module.css';

export interface TurnAction {
  key: string;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  /** 禁用原因：桌面用 title，窄屏菜单内直接可见。 */
  disabledReason?: string;
  loading?: boolean;
  onClick(): void;
}

const COMPACT_QUERY = '(max-width: 640px)';

function useCompactActions(): boolean {
  const [compact, setCompact] = useState(() => typeof window !== 'undefined'
    && Boolean(window.matchMedia?.(COMPACT_QUERY).matches));
  useEffect(() => {
    if (!window.matchMedia) return;
    const query = window.matchMedia(COMPACT_QUERY);
    const update = () => setCompact(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return compact;
}

function ActionContent({ action }: { action: TurnAction }) {
  return <>
    {action.loading
      ? <LoaderCircle className={styles.spin} size={15} aria-hidden="true" />
      : action.icon}
    <span>{action.loading ? `${action.label}中…` : action.label}</span>
  </>;
}

/**
 * T-20261212-148：回合级安静操作区。
 * - 桌面内联；≤640 收进可键盘操作的 overflow 菜单，触控目标 ≥44px。
 * - 禁用项不隐藏，title/菜单内原因说明为什么不可用，不造假按钮。
 */
export function TurnActionBar({ label, actions }: { label: string; actions: TurnAction[] }) {
  const compact = useCompactActions();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const firstEnabled = menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])');
    (firstEnabled ?? menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]'))?.focus({ preventScroll: true });
    const onPointerDown = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? []);
      if (items.length === 0) return;
      event.preventDefault();
      const index = items.indexOf(document.activeElement as HTMLElement);
      const next = event.key === 'ArrowDown' ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
      items[next].focus({ preventScroll: true });
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (actions.length === 0) return null;

  if (!compact) {
    return <div className={styles.inline} aria-label={label}>
      {actions.map((action) => <button key={action.key} type="button" className={styles.action}
        disabled={action.disabled || action.loading} title={action.disabled ? action.disabledReason : undefined}
        aria-busy={action.loading || undefined}
        onClick={() => { if (!action.disabled && !action.loading) action.onClick(); }}>
        <ActionContent action={action} />
      </button>)}
    </div>;
  }

  return <div ref={wrapRef} className={styles.wrap}>
    <button ref={triggerRef} type="button" className={styles.trigger}
      aria-haspopup="menu" aria-expanded={open}
      onClick={() => setOpen((value) => !value)}
      onKeyDown={(event) => { if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); } }}>
      <MoreHorizontal size={16} aria-hidden="true" />
      <span>{label}</span>
    </button>
    {open && <div ref={menuRef} role="menu" aria-label={label} className={styles.menu}>
      {actions.map((action) => <button key={action.key} type="button" role="menuitem" className={styles.menuItem}
        disabled={action.disabled || action.loading} aria-busy={action.loading || undefined}
        onClick={() => {
          if (action.disabled || action.loading) return;
          setOpen(false);
          // 关闭菜单后先把焦点交还稳定触发表，再打开对话框，保证关闭后焦点可返回。
          triggerRef.current?.focus({ preventScroll: true });
          action.onClick();
        }}>
        <ActionContent action={action} />
        {action.disabled && action.disabledReason && <small>{action.disabledReason}</small>}
      </button>)}
    </div>}
  </div>;
}
