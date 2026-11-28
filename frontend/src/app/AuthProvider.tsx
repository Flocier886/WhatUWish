import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AuthApi, type AuthAccount, type AuthSession, type RegisterInput } from '@/gateways/AuthApi';
import { refreshSession, subscribeSessionExpired } from '@/gateways/apiFetch';
import { setAccessToken } from '@/gateways/authTokenStore';
import { AuthContext, type AuthContextValue, type AuthStatus } from './auth-context';

interface AuthState {
  status: AuthStatus;
  account: AuthAccount | null;
  accessToken: string | null;
}

const ANONYMOUS: AuthState = { status: 'anonymous', account: null, accessToken: null };

/** 启动时用 HttpOnly 刷新 Cookie 恢复登录态；访问令牌只保留在内存。 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading', account: null, accessToken: null });

  const applySession = useCallback((session: AuthSession) => {
    setAccessToken(session.accessToken);
    setState({ status: 'authenticated', account: session.account, accessToken: session.accessToken });
  }, []);

  const clearSession = useCallback(() => {
    setAccessToken(null);
    setState(ANONYMOUS);
  }, []);

  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeSessionExpired(() => {
      if (active) clearSession();
    });
    refreshSession().then((session) => {
      if (!active) return;
      if (session) {
        applySession(session);
      } else {
        setState(ANONYMOUS);
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [applySession, clearSession]);

  const login = useCallback(async (loginName: string, password: string) => {
    applySession(await AuthApi.login(loginName, password));
  }, [applySession]);

  const register = useCallback(async (input: RegisterInput) => {
    applySession(await AuthApi.register(input));
  }, [applySession]);

  const logout = useCallback(async () => {
    try {
      await AuthApi.logout();
    } catch {
      // 登出以本地状态清理为准；Cookie 失效与否不影响返回登录页。
    } finally {
      clearSession();
    }
  }, [clearSession]);

  const logoutAll = useCallback(async () => {
    try {
      await AuthApi.logoutAll();
    } catch {
      // 同上。
    } finally {
      clearSession();
    }
  }, [clearSession]);

  const changePassword = useCallback(async (oldPassword: string, newPassword: string) => {
    await AuthApi.changePassword(oldPassword, newPassword);
  }, []);

  const value = useMemo<AuthContextValue>(() => ({
    status: state.status,
    account: state.account,
    accessToken: state.accessToken,
    login,
    register,
    logout,
    logoutAll,
    changePassword,
  }), [state, login, register, logout, logoutAll, changePassword]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
