import { MoreHorizontal } from 'lucide-react';
import { Fragment, useEffect, useId, useRef, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { IconButton } from '@/components/ui';
import { implementedTargets } from './command-targets';

interface MoreMenuProps {
  open: boolean;
  onOpenChange(open: boolean): void;
}

/** 顶栏“更多”：与命令面板共用入口清单，只列已实现路由，无数量装饰。 */
export function MoreMenu({ open, onOpenChange }: MoreMenuProps) {
  const navigate = useNavigate();
  const menuId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const menu = menuRef.current;
    menu?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onPointerDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node) && !triggerRef.current?.contains(event.target as Node)) {
        onOpenChange(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [onOpenChange, open]);

  const close = (returnFocus: boolean) => {
    onOpenChange(false);
    if (returnFocus) triggerRef.current?.focus({ preventScroll: true });
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Escape') { event.preventDefault(); close(true); return; }
    if (event.key === 'Tab') { close(false); return; }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!items.length) return;
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      items[(current + delta + items.length) % items.length]?.focus();
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      items[event.key === 'Home' ? 0 : items.length - 1]?.focus();
    }
  };

  return <>
    <IconButton ref={triggerRef} label="更多入口" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
      onClick={() => onOpenChange(!open)}><MoreHorizontal size={18} aria-hidden="true" /></IconButton>
    {/* 顶栏 backdrop-filter 会创建层叠上下文；菜单 portal 到 body，保留毛玻璃且不被聊天层拦截。 */}
    {open && createPortal(<div ref={menuRef} id={menuId} className="wb-menu wb-more-menu" role="menu" aria-label="更多入口"
      onKeyDown={onMenuKeyDown}>
      {implementedTargets.map((target, index) => {
        const Icon = target.icon;
        return <Fragment key={target.id}>
          {(index === 0 || implementedTargets[index - 1].group !== target.group)
            && <div className="wb-menu-label">{target.group}</div>}
          <button type="button" role="menuitem" tabIndex={-1} onClick={() => { close(false); navigate(target.path); }}>
            <Icon size={16} aria-hidden="true" />
            <span>{target.label}</span>
            <small>{target.description}</small>
          </button>
        </Fragment>;
      })}
    </div>, document.body)}
  </>;
}
