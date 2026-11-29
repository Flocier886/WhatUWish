import { LoaderCircle } from 'lucide-react';
import type { ReactNode } from 'react';

/** 登录态恢复期间的全屏启动页。 */
export function AuthLoadingScreen() {
  return (
    <main className="auth-screen" aria-label="正在恢复登录状态">
      <span className="auth-loading"><LoaderCircle size={18} className="spin" aria-hidden="true" />正在恢复登录状态…</span>
    </main>
  );
}

/** 全屏过渡态：用于不渲染工作台外壳的内部路由（如新建会话）。 */
export function FullScreenLoading({ label }: { label: string }) {
  return (
    <main className="auth-screen" aria-label={label}>
      <span className="auth-loading"><LoaderCircle size={18} className="spin" aria-hidden="true" />{label}</span>
    </main>
  );
}

/** 路由级加载态：用于会话 hydrate 与新建会话过渡。 */
export function RouteLoading({ label, description }: { label: string; description?: string }) {
  return (
    <section className="wb-route-state" role="status" aria-live="polite">
      <LoaderCircle size={20} className="spin" aria-hidden="true" />
      <h2>{label}</h2>
      {description && <p>{description}</p>}
    </section>
  );
}

/** 路由级说明态：会话不存在、加载失败等，可在不离开当前 URL 的情况下给出重试/返回入口。 */
export function RouteMessage({ title, description, tone = 'neutral', actions }: {
  title: string; description?: string; tone?: 'neutral' | 'warning'; actions?: ReactNode;
}) {
  return (
    <section className={`wb-route-state ${tone === 'warning' ? 'wb-route-state-warning' : ''}`} role={tone === 'warning' ? 'alert' : 'status'}>
      <h2>{title}</h2>
      {description && <p>{description}</p>}
      {actions && <div className="wb-route-actions">{actions}</div>}
    </section>
  );
}
