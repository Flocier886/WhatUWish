/**
 * T-20261216-249：虚拟化回合卸载/重挂后的可见展开态（仅内存 keyed store）。
 *
 * 只记录用户显式开合的 Run 过程与操作组；不写 localStorage，避免把默认折叠的历史
 * Run 变成刷新后自动展开。工具内联由 toolInlineStore（operationId）持有；思考块
 * 显式选择仍由 reasoningFoldStore（既有 localStorage key）持有。
 *
 * 每条记录同时按会话视图作用域（ConversationStream 实例的 useId）隔离：虚拟列表
 * 回收并重挂单个 Run 行时作用域不变，显式状态可恢复；整页/整段会话流重新挂载时
 * 不继承上一实例的内存状态（不是持久化偏好）。
 */
interface ExpansionScopeMaps {
  runProcessOpen: Map<string, boolean>;
  toolGroupOpen: Map<string, boolean>;
}

const scopes = new Map<string, ExpansionScopeMaps>();
const listeners = new Set<() => void>();

function notifyExpansionChanged(): void {
  listeners.forEach((listener) => listener());
}

/** 订阅内存展开态变化：失败聚合定位需要强制展开已挂载的批次组。 */
export function subscribeConversationExpansion(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function mapsFor(scope: string): ExpansionScopeMaps {
  const existing = scopes.get(scope);
  if (existing) return existing;
  const created: ExpansionScopeMaps = { runProcessOpen: new Map(), toolGroupOpen: new Map() };
  scopes.set(scope, created);
  return created;
}

function scopedKey(scope: string, sessionId: string, runId: string, groupKey?: string): string {
  const base = `${scope}\u0000${sessionId}\u0000${runId}`;
  return groupKey === undefined ? base : `${base}\u0000group:${groupKey}`;
}

/** 读取用户显式选择；无记录返回 undefined，由既有默认策略（运行中展开/终态折叠等）决定。 */
export function readRunProcessOpen(scope: string, sessionId: string, runId: string): boolean | undefined {
  if (!scope || !sessionId || !runId) return undefined;
  return scopes.get(scope)?.runProcessOpen.get(scopedKey(scope, sessionId, runId));
}

export function writeRunProcessOpen(scope: string, sessionId: string, runId: string, open: boolean): void {
  if (!scope || !sessionId || !runId) return;
  mapsFor(scope).runProcessOpen.set(scopedKey(scope, sessionId, runId), open);
  notifyExpansionChanged();
}

/** 操作组按会话 + Run + 组 key（step-N / unspecified）隔离；无记录走运行中展开/终态折叠默认。 */
export function readToolGroupOpen(
  scope: string, sessionId: string, runId: string, groupKey: string,
): boolean | undefined {
  if (!scope || !sessionId || !runId || !groupKey) return undefined;
  return scopes.get(scope)?.toolGroupOpen.get(scopedKey(scope, sessionId, runId, groupKey));
}

export function writeToolGroupOpen(
  scope: string, sessionId: string, runId: string, groupKey: string, open: boolean,
): void {
  if (!scope || !sessionId || !runId || !groupKey) return;
  mapsFor(scope).toolGroupOpen.set(scopedKey(scope, sessionId, runId, groupKey), open);
  notifyExpansionChanged();
}

/** 会话流卸载时清理该视图作用域；虚拟列表内部行卸载不会触发。 */
export function clearConversationExpansionScope(scope: string): void {
  if (!scope) return;
  scopes.delete(scope);
  notifyExpansionChanged();
}

export function resetConversationExpansionStoreForTests(): void {
  scopes.clear();
  listeners.clear();
}
