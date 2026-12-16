/**
 * T-20261215-236（方向 A）：行内展开状态按 operationId 存于模块级 keyed store。
 * 虚拟列表回收/重挂工具行时 expanded 不丢失；同一组可多行同时展开，由用户控制。
 */
const expandedOperationIds = new Set<string>();
const listeners = new Set<() => void>();

function notify(): void {
  listeners.forEach((listener) => listener());
}

export function isToolInlineExpanded(operationId: string): boolean {
  return expandedOperationIds.has(operationId);
}

export function setToolInlineExpanded(operationId: string, open: boolean): void {
  if (open) {
    if (expandedOperationIds.has(operationId)) return;
    expandedOperationIds.add(operationId);
  } else {
    if (!expandedOperationIds.delete(operationId)) return;
  }
  notify();
}

export function toggleToolInlineExpanded(operationId: string): void {
  setToolInlineExpanded(operationId, !isToolInlineExpanded(operationId));
}

export function subscribeToolInlineStore(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function resetToolInlineStoreForTests(): void {
  expandedOperationIds.clear();
  notify();
}
