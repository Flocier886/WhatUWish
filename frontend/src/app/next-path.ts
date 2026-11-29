/** 只接受站内绝对路径；拒绝协议、协议相对地址和登录页自身，避免开放重定向。 */
export function sanitizeNextPath(raw: string | null | undefined): string {
  if (!raw) return '/';
  const value = raw.trim();
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('://')) return '/';
  if (value === '/login' || value.startsWith('/login?') || value.startsWith('/login/') || value.startsWith('/login#')) return '/';
  return value;
}

/** 未登录跳转时使用的 next：当前路径 + 查询串。 */
export function currentPathWithSearch(pathname: string, search: string): string {
  return sanitizeNextPath(`${pathname}${search}`);
}
