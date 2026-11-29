import { Outlet } from 'react-router-dom';
import type { RuntimeDataSource } from '@/gateways/RuntimeDataSource';
import { RequireAuth } from './RequireAuth';
import { RuntimeProvider } from './RuntimeProvider';

/** 登录后才有意义的应用外壳：路由守卫 + Runtime Provider + 子路由出口。 */
export function ProtectedWorkspace({ dataSource }: { dataSource?: RuntimeDataSource }) {
  return <RequireAuth>
    <RuntimeProvider dataSource={dataSource}><Outlet /></RuntimeProvider>
  </RequireAuth>;
}
