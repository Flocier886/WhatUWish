import { apiUrl } from './api-base';

export interface AuthAccount {
  userId: string;
  loginName: string;
  nickname: string;
  role: 'USER' | 'ADMIN';
}

export interface AuthSession {
  accessToken: string;
  expiresIn: number;
  account: AuthAccount;
}

export interface RegisterInput {
  loginName: string;
  password: string;
  nickname: string;
}

export class AuthApiError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'AuthApiError';
    this.code = code;
  }
}

interface ApiEnvelope<T> {
  code?: string;
  info?: string;
  data?: T;
}

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(apiUrl(path), {
    ...init,
    // 刷新令牌走 HttpOnly Cookie；跨端口开发时也需要携带。
    credentials: 'include',
    headers: { ...JSON_HEADERS, ...(init.headers as Record<string, string> | undefined) },
  });
  let envelope: ApiEnvelope<T> | undefined;
  try {
    envelope = (await response.json()) as ApiEnvelope<T>;
  } catch {
    envelope = undefined;
  }
  if (!response.ok || !envelope || envelope.code !== '0000') {
    throw new AuthApiError(envelope?.code ?? `HTTP_${response.status}`, envelope?.info ?? '请求失败');
  }
  return envelope.data as T;
}

export const AuthApi = {
  register(input: RegisterInput): Promise<AuthSession> {
    return request<AuthSession>('/api/auth/register', { method: 'POST', body: JSON.stringify(input) });
  },

  login(loginName: string, password: string): Promise<AuthSession> {
    return request<AuthSession>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ loginName, password }),
    });
  },

  refresh(): Promise<AuthSession> {
    return request<AuthSession>('/api/auth/refresh', { method: 'POST' });
  },

  logout(): Promise<void> {
    return request<void>('/api/auth/logout', { method: 'POST' });
  },

  logoutAll(): Promise<void> {
    return request<void>('/api/auth/logout-all', { method: 'POST' });
  },

  changePassword(oldPassword: string, newPassword: string): Promise<void> {
    return request<void>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ oldPassword, newPassword }),
    });
  },
};
