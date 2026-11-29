import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '@/app/useAuth';
import { currentPathWithSearch } from './next-path';
import { AuthLoadingScreen } from '@/components/layout/RouteState';

/**
 * 受保护路由守卫：恢复登录态时显示启动页；未登录跳转登录页并携带 next；
 * 已登录时渲染子节点或嵌套路由出口。
 */
export function RequireAuth({ children }: { children?: ReactNode }) {
  const { status } = useAuth();
  const location = useLocation();

  if (status === 'loading') return <AuthLoadingScreen />;
  if (status === 'anonymous') {
    const next = currentPathWithSearch(location.pathname, location.search);
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }
  return <>{children ?? <Outlet />}</>;
}
