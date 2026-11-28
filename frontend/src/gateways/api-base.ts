/**
 * 统一前端访问后端时使用的同源地址，避免 localhost / 127.0.0.1 混用导致 Cookie 丢失。
 * 页面与后端都是 loopback 时，把后端 host 对齐到页面 host：
 * 端口不同仍算同站（Cookie 可用），跨主机名则会被浏览器视为跨站，SameSite=Lax 的刷新 Cookie 不会写入。
 */
export function resolveServiceBaseUrl(configuredBaseUrl?: string): string {
  const normalized = (configuredBaseUrl || '').trim();
  if (!normalized) return normalized;
  try {
    const parsed = new URL(normalized);
    if (typeof window !== 'undefined') {
      const currentHost = window.location.hostname;
      const isLoopbackHost = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
      const currentIsLoopback = currentHost === '127.0.0.1' || currentHost === 'localhost';
      if (isLoopbackHost && currentIsLoopback && parsed.hostname !== currentHost) {
        parsed.hostname = currentHost;
      }
    }
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return normalized.replace(/\/$/, '');
  }
}

export function apiUrl(path: string): string {
  const configuredBaseUrl = import.meta.env.VITE_AGENT_API_BASE_URL;
  const baseUrl = resolveServiceBaseUrl(configuredBaseUrl ?? (import.meta.env.DEV ? 'http://127.0.0.1:8091' : ''));
  return `${baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
}
