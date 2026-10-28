// 令牌只用于同一浏览器会话内的受控文件请求；sessionId 本身不具备文件访问权。
const tokenPrefix = 'conversation-file-token:';
const pendingKey = 'conversation-file-pending-sessions';
const memoryTokens = new Map<string, string>();

export function fileSessionToken(sessionId: string): string | undefined {
  try { return window.sessionStorage.getItem(tokenPrefix + sessionId) || memoryTokens.get(sessionId); }
  catch { return memoryTokens.get(sessionId); }
}

/** 新建文件会话后保存令牌及待入账会话 ID，刷新页面仍能恢复本标签页中的会话。 */
export function rememberFileSession(sessionId: string, token: string): void {
  memoryTokens.set(sessionId, token);
  try {
    window.sessionStorage.setItem(tokenPrefix + sessionId, token);
    const pending = pendingFileSessions();
    window.sessionStorage.setItem(pendingKey, JSON.stringify([sessionId, ...pending.filter((id) => id !== sessionId)]));
  } catch { /* A private browser session can deny storage; this tab still holds the token in memory. */ }
}

export function pendingFileSessions(): string[] {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(pendingKey) || '[]') as unknown;
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
  } catch { return []; }
}

export function forgetPendingFileSession(sessionId: string): void {
  try { window.sessionStorage.setItem(pendingKey, JSON.stringify(pendingFileSessions().filter((id) => id !== sessionId))); }
  catch { /* Storage may be unavailable. */ }
}
