/** URL 上的会话列表筛选；只管理 q/archived，其它参数（panel/run/artifact）原样保留。 */
export interface SessionFilters {
  q: string;
  archived: boolean;
}

/** `?archived=1` 与 `?archived=true` 视为归档视图，其余值按 false。 */
export function parseSessionFilters(params: URLSearchParams): SessionFilters {
  const archived = params.get('archived');
  return {
    q: (params.get('q') ?? '').trim(),
    archived: archived === '1' || archived === 'true',
  };
}

/** 返回新的 URLSearchParams，不修改入参，避免覆盖检查器路由参数。 */
export function writeSessionFilters(params: URLSearchParams, filters: SessionFilters): URLSearchParams {
  const next = new URLSearchParams(params);
  const query = filters.q.trim();
  if (query) next.set('q', query);
  else next.delete('q');
  if (filters.archived) next.set('archived', '1');
  else next.delete('archived');
  return next;
}
