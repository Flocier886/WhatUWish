import { createContext } from 'react';
import type { AuthAccount, RegisterInput } from '@/gateways/AuthApi';

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

export interface AuthContextValue {
  status: AuthStatus;
  account: AuthAccount | null;
  accessToken: string | null;
  login(loginName: string, password: string): Promise<void>;
  register(input: RegisterInput): Promise<void>;
  logout(): Promise<void>;
  logoutAll(): Promise<void>;
  changePassword(oldPassword: string, newPassword: string): Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);
