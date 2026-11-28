import type { ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import { useAuth } from '@/app/useAuth';
import { AuthScreen } from './AuthScreen';

/** 工作台入口：启动恢复完成前不渲染工作台；未登录只渲染账号界面。 */
export function AuthGate({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  if (status === 'loading') {
    return (
      <main className="auth-screen" aria-label="正在恢复登录状态">
        <span className="auth-loading"><LoaderCircle size={18} className="spin" aria-hidden="true" />正在恢复登录状态…</span>
      </main>
    );
  }
  if (status === 'anonymous') return <AuthScreen />;
  return <>{children}</>;
}
