/**
 * T-20261215-236：深度思考块显式折叠持久化。
 *
 * 只保存 `llmInvocationId -> 'open' | 'closed'`（不保存思考正文/敏感数据）。
 * 上限 500 条，超限淘汰最旧；localStorage 不可用/quota 失败时静默回退到内存，
 * 不阻塞渲染。仅在用户显式点击时写入；流式自动展开/终态自动收起不写入。
 */
export const REASONING_FOLD_STORAGE_KEY = 'whatuwish:conv-depth:reasoning-fold:v1';
export const REASONING_FOLD_MAX_ENTRIES = 500;

export type ReasoningFoldValue = 'open' | 'closed';
export type ReasoningFoldMap = Record<string, ReasoningFoldValue>;

/** 仅在 localStorage 不可用或写入失败时作为会话内回退。 */
let memoryFallback: ReasoningFoldMap = {};

function sanitizeFoldMap(value: unknown): ReasoningFoldMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const entries: Array<[string, ReasoningFoldValue]> = [];
  Object.entries(value as Record<string, unknown>).forEach(([key, raw]) => {
    if (typeof key !== 'string' || !key) return;
    if (raw === 'open' || raw === 'closed') entries.push([key, raw]);
  });
  // 脏数据只保留合法值，并保留最近 500 条（对象插入顺序）。
  if (entries.length > REASONING_FOLD_MAX_ENTRIES) entries.splice(0, entries.length - REASONING_FOLD_MAX_ENTRIES);
  return Object.fromEntries(entries);
}

function readStorage(): ReasoningFoldMap | undefined {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return undefined;
    const raw = window.localStorage.getItem(REASONING_FOLD_STORAGE_KEY);
    if (!raw) return {};
    return sanitizeFoldMap(JSON.parse(raw) as unknown);
  } catch {
    return undefined;
  }
}

function currentFoldMap(): ReasoningFoldMap {
  const stored = readStorage();
  if (stored === undefined) return { ...memoryFallback };
  return { ...stored, ...memoryFallback };
}

/** 读取某次 LLM 调用的显式折叠选择；无记录返回 undefined（由默认策略决定）。 */
export function readReasoningFold(llmInvocationId: string): ReasoningFoldValue | undefined {
  if (!llmInvocationId) return undefined;
  return currentFoldMap()[llmInvocationId];
}

/**
 * 写入用户显式选择。写入失败不抛错，仅回退到内存态。
 * 重复设置同一 key 时刷新到最新，便于按最近使用淘汰最旧。
 */
export function writeReasoningFold(llmInvocationId: string, value: ReasoningFoldValue): void {
  if (!llmInvocationId) return;
  if (value !== 'open' && value !== 'closed') return;
  const map = currentFoldMap();
  delete map[llmInvocationId];
  map[llmInvocationId] = value;
  const keys = Object.keys(map);
  if (keys.length > REASONING_FOLD_MAX_ENTRIES) {
    keys.slice(0, keys.length - REASONING_FOLD_MAX_ENTRIES).forEach((key) => { delete map[key]; });
  }
  memoryFallback = map;
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(REASONING_FOLD_STORAGE_KEY, JSON.stringify(map));
    // 成功落盘后清空内存回退，后续读取以持久化数据为准。
    memoryFallback = {};
  } catch {
    // 隐私模式/quota/不可用：保留 memoryFallback，静默降级。
  }
}

/** 测试用：清空内存回退，不触碰 localStorage（由测试自行控制）。 */
export function resetReasoningFoldStoreForTests(): void {
  memoryFallback = {};
}
