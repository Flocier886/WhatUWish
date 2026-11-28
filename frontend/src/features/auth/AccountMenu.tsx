import { LogOut, UserRound } from 'lucide-react';
import { useAuth } from '@/app/useAuth';

/** 顶栏账号入口：展示当前账号，并提供清理登录态的登出动作。 */
export function AccountMenu() {
  const { account, logout } = useAuth();
  if (!account) return null;
  return <div className="account-menu">
    <span className="account-name" title={`${account.nickname}（${account.loginName}）`}>
      <UserRound size={14} aria-hidden="true" />{account.nickname}
    </span>
    <button type="button" className="account-logout" aria-label="登出" title="登出"
      onClick={() => { void logout(); }}><LogOut size={15} aria-hidden="true" /></button>
  </div>;
}
