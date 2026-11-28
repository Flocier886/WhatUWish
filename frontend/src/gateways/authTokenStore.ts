let accessToken: string | null = null;

/** 访问令牌只保存在内存，不写 localStorage/sessionStorage。 */
export function getAccessToken(): string | null {
  return accessToken;
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
}
