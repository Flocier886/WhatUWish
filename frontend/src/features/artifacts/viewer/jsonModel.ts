/**
 * T-20261216-267 S7 RENDER-01：JSON 查看器共享纯逻辑（解析 / 容器描述 / 全部展开收集）。
 *
 * 与工具详情 `JsonResultBlock` 共享的限制口径：
 * - 每个容器最多渲染 300 个直接子项；
 * - 最大层级 40，更深层折叠为说明；
 * - 全部展开只收集上限内前 220 个容器，避免大 JSON 一次展开过多节点。
 */
export const JSON_MAX_CHILDREN = 300;
export const JSON_MAX_DEPTH = 40;
export const JSON_MAX_EXPAND_ALL = 220;

export type JsonPrimitive = string | number | boolean | null;
export type JsonObject = { [key: string]: JsonValue };
export type JsonArray = JsonValue[];
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;

export type JsonParseResult =
  | { ok: true; value: JsonValue }
  | { ok: false; invalid: boolean };

export function isJsonContainer(value: JsonValue): value is JsonObject | JsonArray {
  return value !== null && typeof value === 'object';
}

export function isJsonArray(value: JsonValue): value is JsonArray {
  return Array.isArray(value);
}

/** 仅空白（或空字节）视为空 JSON，进入查看器空态。 */
export function isJsonContentEmpty(text: string): boolean {
  return text.trim().length === 0;
}

export function parseJsonContent(text: string): JsonParseResult {
  if (isJsonContentEmpty(text)) return { ok: false, invalid: false };
  try {
    return { ok: true, value: JSON.parse(text) as JsonValue };
  } catch {
    return { ok: false, invalid: true };
  }
}

/** 原生对象键序（与 JSON.stringify 输出一致，不额外排序）。 */
export function jsonObjectEntries(value: JsonObject): Array<[string, JsonValue]> {
  return Object.keys(value).map((key) => [key, value[key]]);
}

/** 容器直接子项数（未截断前的真实数量）。 */
export function jsonContainerSize(value: JsonObject | JsonArray): number {
  return Array.isArray(value) ? value.length : Object.keys(value).length;
}

/** aria-label 用的容器描述：`数组，N 项` / `对象，N 个字段`。 */
export function jsonContainerDescription(value: JsonObject | JsonArray): string {
  return Array.isArray(value) ? `数组，${value.length} 项` : `对象，${Object.keys(value).length} 个字段`;
}

/** 容器收起行右侧摘要：`[N]` / `{N}`（原型视觉语义）。 */
export function jsonContainerSummary(value: JsonObject | JsonArray): string {
  return Array.isArray(value) ? `[${value.length}]` : `{${Object.keys(value).length}}`;
}

/**
 * 收集“全部展开”要展开的容器路径：深度优先，含根容器，最多 220 个；
 * 不进入深度达到 MAX_DEPTH 的折叠边界，也不展开空容器，顺序与树渲染一致。
 */
export function collectJsonContainerPaths(
  root: JsonValue,
  limit = JSON_MAX_EXPAND_ALL,
  maxDepth = JSON_MAX_DEPTH,
): string[] {
  const paths: string[] = [];
  if (!isJsonContainer(root) || limit <= 0) return paths;

  const visit = (value: JsonValue, path: string, depth: number) => {
    if (paths.length >= limit) return;
    if (!isJsonContainer(value)) return;
    if (jsonContainerSize(value) === 0) return;
    if (depth > maxDepth) return;
    paths.push(path);
    if (paths.length >= limit) return;
    if (depth === maxDepth) return;

    if (Array.isArray(value)) {
      const visible = Math.min(value.length, JSON_MAX_CHILDREN);
      for (let index = 0; index < visible; index += 1) {
        visit(value[index], `${path}[${index}]`, depth + 1);
        if (paths.length >= limit) return;
      }
      return;
    }

    const entries = jsonObjectEntries(value).slice(0, JSON_MAX_CHILDREN);
    for (const [key, child] of entries) {
      visit(child, `${path}.${key}`, depth + 1);
      if (paths.length >= limit) return;
    }
  };

  visit(root, '$', 0);
  return paths;
}

/** 路径/键名显示辅助：仅 JSON 键与索引，不含任何文件系统路径。 */
export function jsonChildPath(parentPath: string, key: string | number): string {
  return typeof key === 'number' ? `${parentPath}[${key}]` : `${parentPath}.${key}`;
}
