import { apiUrl } from './api-base';
import { apiFetch } from './apiFetch';
import { AppError, type AppErrorInput } from './app-error';
import { readEnvelope } from './api-envelope';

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

/** 兼容旧引用；字段与 AppError 一致，登录失败保留 AUTH_FAILED。 */
export class AuthApiError extends AppError {
  constructor(code: string, message: string, extra: Partial<Omit<AppErrorInput, 'code' | 'message'>> = {}) {
    super({
      status: extra.status ?? 401,
      code,
      message,
      retryable: extra.retryable ?? false,
      action: extra.action ?? (code === 'AUTH_FAILED' ? 'FIX_INPUT' : 'LOGIN'),
      traceId: extra.traceId,
    });
    this.name = 'AuthApiError';
  }
}

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

function networkError(): AuthApiError {
  return new AuthApiError('NETWORK_ERROR', '网络连接失败，请稍后重试。', { status: 0, retryable: true, action: 'RETRY' });
}

async function readJson<T>(response: Response): Promise<T> {
  try {
    return await readEnvelope<T>(response);
  } catch (cause) {
    if (cause instanceof AppError) {
      throw new AuthApiError(cause.code, cause.message, {
        status: cause.status,
        retryable: cause.retryable,
        action: cause.action,
        traceId: cause.traceId,
      });
    }
    throw cause;
  }
}

/** 登录/注册/刷新/登出走 Cookie 凭据，401 不参与刷新或登录态回退。 */
async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(apiUrl(path), {
      ...init,
      // 刷新令牌走 HttpOnly Cookie；跨端口开发时也需要携带。
      credentials: 'include',
      headers: { ...JSON_HEADERS, ...(init.headers as Record<string, string> | undefined) },
    });
  } catch {
    throw networkError();
  }
  return readJson<T>(response);
}

/** 需要 Bearer 的认证接口统一走 apiFetch：注入令牌、401 单飞刷新重放、刷新失败通知失效。 */
async function requestWithAuth<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await apiFetch(path, {
      ...init,
      headers: { ...JSON_HEADERS, ...(init.headers as Record<string, string> | undefined) },
    });
  } catch {
    throw networkError();
  }
  return readJson<T>(response);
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
    return requestWithAuth<void>('/api/auth/logout-all', { method: 'POST' });
  },

  changePassword(oldPassword: string, newPassword: string): Promise<void> {
    return requestWithAuth<void>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ oldPassword, newPassword }),
    });
  },
};
