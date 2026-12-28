/**
 * T-20261228-503：左右面板宽度持久化与动态 clamp（纯函数，便于单测）。
 *
 * 最终 localStorage key：
 * - 左栏：whatuwish:rail-width
 * - 右栏：whatuwish:inspector-width
 * 旧 sessionStorage['runtime-workspace-width'] 仅在新 key 缺失且旧值有效时迁移一次并移除。
 */
export const RAIL_WIDTH_KEY = 'whatuwish:rail-width';
export const INSPECTOR_WIDTH_KEY = 'whatuwish:inspector-width';
export const LEGACY_INSPECTOR_WIDTH_KEY = 'runtime-workspace-width';
export const DESKTOP_NAV_COLLAPSED_STORAGE_KEY = 'whatuwish:desktop-nav-collapsed';

export const RAIL_MIN_WIDTH = 208;
export const RAIL_MAX_WIDTH = 360;
export const RAIL_DEFAULT_WIDTH = 264;
export const RAIL_COLLAPSED_WIDTH = 56;
export const INSPECTOR_MIN_WIDTH = 320;
export const INSPECTOR_MAX_WIDTH = 720;
export const INSPECTOR_DEFAULT_WIDTH = 560;
/** 主对话区最小宽度：左右面板动态上限共同预留。 */
export const MIN_CHAT_WIDTH = 420;
export const RAIL_DESKTOP_MIN_VIEWPORT = 1201;
export const INSPECTOR_DOCKED_MIN_VIEWPORT = 901;
export const RESIZE_KEYBOARD_STEP = 16;
export const RESIZE_KEYBOARD_STEP_LARGE = 48;

export function clampWidth(value: number, min: number, max: number): number {
  if (max < min) return max;
  return Math.min(Math.max(value, min), max);
}

function clampEffective(value: number, min: number, max: number): number {
  if (max < min) return Math.max(0, max);
  return clampWidth(value, min, max);
}

/** 解析存储值：空/非数字/NaN/非有限返回 undefined；越界夹到 [min,max]。 */
export function parseStoredWidth(raw: string | null | undefined, min: number, max: number): number | undefined {
  if (raw === null || raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return undefined;
  return clampWidth(Math.round(parsed), min, max);
}

function getStorage(kind: 'local' | 'session'): Storage | undefined {
  try {
    if (typeof window === 'undefined') return undefined;
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return undefined;
  }
}

function safeGet(storage: Storage | undefined, key: string): string | null {
  try { return storage?.getItem(key) ?? null; } catch { return null; }
}

function safeSet(storage: Storage | undefined, key: string, value: string): boolean {
  if (!storage) return false;
  try { storage.setItem(key, value); return true; } catch { return false; }
}

function safeRemove(storage: Storage | undefined, key: string): void {
  try { storage?.removeItem(key); } catch { /* 存储不可用时忽略。 */ }
}

export function readRailWidth(): number {
  return parseStoredWidth(safeGet(getStorage('local'), RAIL_WIDTH_KEY), RAIL_MIN_WIDTH, RAIL_MAX_WIDTH)
    ?? RAIL_DEFAULT_WIDTH;
}

export function writeRailWidth(width: number): void {
  const clamped = clampWidth(Math.round(width), RAIL_MIN_WIDTH, RAIL_MAX_WIDTH);
  safeSet(getStorage('local'), RAIL_WIDTH_KEY, String(clamped));
}

export interface InspectorWidthPreference {
  preferred: number;
  /** 是否有用户显式值（新 key 或迁移后的旧 key）；无显式值时沿用响应式默认。 */
  explicit: boolean;
}

export function readInspectorWidthPreference(): InspectorWidthPreference {
  const local = getStorage('local');
  const stored = parseStoredWidth(
    safeGet(local, INSPECTOR_WIDTH_KEY), INSPECTOR_MIN_WIDTH, INSPECTOR_MAX_WIDTH,
  );
  if (stored !== undefined) return { preferred: stored, explicit: true };

  const session = getStorage('session');
  const legacyRaw = safeGet(session, LEGACY_INSPECTOR_WIDTH_KEY);
  if (legacyRaw !== null) {
    const legacy = parseStoredWidth(legacyRaw, INSPECTOR_MIN_WIDTH, INSPECTOR_MAX_WIDTH);
    if (legacy !== undefined) {
      const persisted = safeSet(local, INSPECTOR_WIDTH_KEY, String(legacy));
      // 新 key 成功落盘后移除旧 key；存储不可用时保留旧值，避免双写且下次仍可迁移。
      if (persisted) safeRemove(session, LEGACY_INSPECTOR_WIDTH_KEY);
      return { preferred: legacy, explicit: true };
    }
    // 旧值非法：不再重复读取，移除旧 key。
    safeRemove(session, LEGACY_INSPECTOR_WIDTH_KEY);
  }
  return { preferred: INSPECTOR_DEFAULT_WIDTH, explicit: false };
}

export function writeInspectorWidth(width: number): void {
  const clamped = clampWidth(Math.round(width), INSPECTOR_MIN_WIDTH, INSPECTOR_MAX_WIDTH);
  safeSet(getStorage('local'), INSPECTOR_WIDTH_KEY, String(clamped));
}

export function readRailCollapsed(): boolean {
  return safeGet(getStorage('local'), DESKTOP_NAV_COLLAPSED_STORAGE_KEY) === 'true';
}

export function writeRailCollapsed(collapsed: boolean): void {
  safeSet(getStorage('local'), DESKTOP_NAV_COLLAPSED_STORAGE_KEY, String(collapsed));
}

/** 无显式存储时沿用 D-074/T-404 响应式默认，避免本卡回归。 */
export function responsiveInspectorWidth(viewportWidth: number): number {
  if (viewportWidth > 1400) return INSPECTOR_DEFAULT_WIDTH;
  if (viewportWidth > 1200) return clampWidth(viewportWidth - 900, 301, INSPECTOR_DEFAULT_WIDTH);
  if (viewportWidth > 900) return clampWidth(viewportWidth - 636, 265, INSPECTOR_DEFAULT_WIDTH);
  return INSPECTOR_DEFAULT_WIDTH;
}

export function computeInspectorMaxWidth(
  viewportWidth: number,
  railWidth: number,
  railExpanded: boolean,
): number {
  const rail = railExpanded ? railWidth : 0;
  return Math.min(INSPECTOR_MAX_WIDTH, viewportWidth - rail - MIN_CHAT_WIDTH);
}

export interface InspectorEffectiveInput {
  viewportWidth: number;
  preferred: number;
  explicit: boolean;
  railWidth: number;
  railExpanded: boolean;
}

export function computeInspectorEffectiveWidth(input: InspectorEffectiveInput): number {
  const preferred = input.explicit
    ? input.preferred
    : responsiveInspectorWidth(input.viewportWidth);
  // ≤900 为全屏 sheet，不参与停靠动态 clamp。
  if (input.viewportWidth <= 900) {
    return clampWidth(preferred, INSPECTOR_MIN_WIDTH, INSPECTOR_MAX_WIDTH);
  }
  const max = computeInspectorMaxWidth(input.viewportWidth, input.railWidth, input.railExpanded);
  return clampEffective(preferred, INSPECTOR_MIN_WIDTH, max);
}

export function computeRailMaxWidth(
  viewportWidth: number,
  inspectorWidth: number,
  inspectorDockedOpen: boolean,
): number {
  const inspector = inspectorDockedOpen ? inspectorWidth : 0;
  return Math.min(RAIL_MAX_WIDTH, viewportWidth - inspector - MIN_CHAT_WIDTH);
}

export interface RailEffectiveInput {
  viewportWidth: number;
  preferred: number;
  inspectorWidth: number;
  inspectorDockedOpen: boolean;
}

export function computeRailEffectiveWidth(input: RailEffectiveInput): number {
  // ≤1200 侧栏是抽屉，不使用桌面停靠宽度与动态上限。
  if (input.viewportWidth <= 1200) {
    return clampWidth(input.preferred, RAIL_MIN_WIDTH, RAIL_MAX_WIDTH);
  }
  const max = computeRailMaxWidth(input.viewportWidth, input.inspectorWidth, input.inspectorDockedOpen);
  return clampEffective(input.preferred, RAIL_MIN_WIDTH, max);
}
