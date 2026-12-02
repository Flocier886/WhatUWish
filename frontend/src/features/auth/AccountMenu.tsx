import { ChevronUp, LogOut, MonitorSmartphone } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui';
import { useAuth } from '@/app/useAuth';

/** 侧栏底部账号入口：展示当前账号，菜单里提供退出登录。 */
export function AccountMenu() {
  const { account, logout, logoutAll } = useAuth();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (!account) return null;
  const initial = (account.nickname || account.loginName || '?').trim().charAt(0).toUpperCase();

  return <div className="wb-account-wrap" ref={wrapRef}>
    <Button variant="ghost" block className="wb-account" aria-haspopup="menu" aria-expanded={open} aria-label="账号菜单" onClick={() => setOpen((value) => !value)}>
      <span className="wb-avatar" aria-hidden="true">{initial}</span>
      <span className="wb-account-copy"><strong>{account.nickname}</strong><small>{account.loginName}</small></span>
      <ChevronUp size={14} aria-hidden="true" style={{ color: 'var(--muted)' }} />
    </Button>
    {open && <div className="wb-menu" role="menu" aria-label="账号菜单" style={{ bottom: 'calc(100% + 6px)', left: 0, right: 0 }}>
      <div className="wb-menu-meta">{account.nickname} · {account.role === 'ADMIN' ? '管理员' : '成员'}</div>
      {/* 管理分组只按真实权限字段渲染；管理员页面未实现时只提供既有设备管理动作。 */}
      {account.role === 'ADMIN' && <>
        <div className="wb-menu-sep" />
        <div className="wb-menu-label">管理</div>
        <Button variant="ghost" role="menuitem" aria-label="退出所有设备"
          onClick={() => { setOpen(false); void logoutAll(); }}>
          <MonitorSmartphone size={15} aria-hidden="true" />退出所有设备
        </Button>
      </>}
      <div className="wb-menu-sep" />
      <Button variant="ghost" role="menuitem" className="wb-menu-danger" aria-label="登出" onClick={() => { setOpen(false); void logout(); }}><LogOut size={15} aria-hidden="true" />退出登录</Button>
    </div>}
  </div>;
}
