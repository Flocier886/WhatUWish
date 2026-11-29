import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/app/useAuth';
import { sanitizeNextPath } from '@/app/next-path';
import { AuthLoadingScreen } from '@/components/layout/RouteState';
import { AuthScreen } from '@/features/auth/AuthScreen';

/** 登录页：已登录访问时回到 next 或首页；登录/注册成功后由状态切换触发跳转。 */
export function LoginPage() {
  const { status } = useAuth();
  const location = useLocation();
  const next = sanitizeNextPath(new URLSearchParams(location.search).get('next'));

  if (status === 'loading') return <AuthLoadingScreen />;
  if (status === 'authenticated') return <Navigate to={next} replace />;
  return <AuthScreen />;
}
