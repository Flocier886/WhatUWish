import { beforeEach, describe, expect, it } from 'vitest';
import {
  computeInspectorEffectiveWidth,
  computeInspectorMaxWidth,
  computeRailEffectiveWidth,
  computeRailMaxWidth,
  INSPECTOR_DEFAULT_WIDTH,
  INSPECTOR_MAX_WIDTH,
  INSPECTOR_MIN_WIDTH,
  INSPECTOR_WIDTH_KEY,
  LEGACY_INSPECTOR_WIDTH_KEY,
  parseStoredWidth,
  RAIL_DEFAULT_WIDTH,
  RAIL_MAX_WIDTH,
  RAIL_MIN_WIDTH,
  RAIL_WIDTH_KEY,
  readInspectorWidthPreference,
  readRailCollapsed,
  readRailWidth,
  responsiveInspectorWidth,
  writeInspectorWidth,
  writeRailCollapsed,
  writeRailWidth,
} from './panelResize';

describe('T-20261228-503 panelResize 纯函数', () => {
  it('parseStoredWidth：空/非法回退 undefined，越界夹取，整数化', () => {
    expect(parseStoredWidth(null, 208, 360)).toBeUndefined();
    expect(parseStoredWidth('', 208, 360)).toBeUndefined();
    expect(parseStoredWidth('   ', 208, 360)).toBeUndefined();
    expect(parseStoredWidth('abc', 208, 360)).toBeUndefined();
    expect(parseStoredWidth('NaN', 208, 360)).toBeUndefined();
    expect(parseStoredWidth('Infinity', 208, 360)).toBeUndefined();
    expect(parseStoredWidth('264', 208, 360)).toBe(264);
    expect(parseStoredWidth('264.4', 208, 360)).toBe(264);
    expect(parseStoredWidth('100', 208, 360)).toBe(208);
    expect(parseStoredWidth('999', 208, 360)).toBe(360);
  });

  it('响应式默认宽度：1440=560，1201–1400/901–1200 沿用 D-074 clamp', () => {
    expect(responsiveInspectorWidth(1440)).toBe(560);
    expect(responsiveInspectorWidth(1401)).toBe(560);
    expect(responsiveInspectorWidth(1400)).toBe(500);
    expect(responsiveInspectorWidth(1300)).toBe(400);
    expect(responsiveInspectorWidth(1201)).toBe(301);
    expect(responsiveInspectorWidth(1200)).toBe(560);
    expect(responsiveInspectorWidth(1024)).toBe(388);
    expect(responsiveInspectorWidth(901)).toBe(265);
  });

  it('左栏生效宽度：绝对范围 208–360，收起/抽屉态不应用桌面动态上限', () => {
    expect(computeRailEffectiveWidth({ viewportWidth: 1440, preferred: 300, inspectorWidth: 560, inspectorDockedOpen: false })).toBe(300);
    expect(computeRailEffectiveWidth({ viewportWidth: 1440, preferred: 100, inspectorWidth: 560, inspectorDockedOpen: false })).toBe(RAIL_MIN_WIDTH);
    expect(computeRailEffectiveWidth({ viewportWidth: 1440, preferred: 999, inspectorWidth: 560, inspectorDockedOpen: false })).toBe(RAIL_MAX_WIDTH);
    // 1201 + 检查器 560 打开：左栏上限 = min(360, 1201-560-420)=221
    expect(computeRailEffectiveWidth({ viewportWidth: 1201, preferred: 264, inspectorWidth: 560, inspectorDockedOpen: true })).toBe(221);
    // 1200 为抽屉态：不应用动态上限
    expect(computeRailEffectiveWidth({ viewportWidth: 1200, preferred: 360, inspectorWidth: 560, inspectorDockedOpen: true })).toBe(360);
  });

  it('右栏生效宽度：320–720，动态上限预留最小对话区 420 与左栏', () => {
    expect(computeInspectorEffectiveWidth({ viewportWidth: 1440, preferred: 560, explicit: true, railWidth: 264, railExpanded: true })).toBe(560);
    expect(computeInspectorEffectiveWidth({ viewportWidth: 1440, preferred: 100, explicit: true, railWidth: 264, railExpanded: true })).toBe(INSPECTOR_MIN_WIDTH);
    expect(computeInspectorEffectiveWidth({ viewportWidth: 1440, preferred: 9999, explicit: true, railWidth: 264, railExpanded: true })).toBe(INSPECTOR_MAX_WIDTH);
    // 1300 - 264 - 420 = 616
    expect(computeInspectorEffectiveWidth({ viewportWidth: 1300, preferred: 720, explicit: true, railWidth: 264, railExpanded: true })).toBe(616);
    // 视口恢复后恢复 preferred
    expect(computeInspectorEffectiveWidth({ viewportWidth: 1440, preferred: 720, explicit: true, railWidth: 264, railExpanded: true })).toBe(720);
    // 901–1200 左栏为抽屉不计宽；1024 无显式值走响应式默认 388
    expect(computeInspectorEffectiveWidth({ viewportWidth: 1024, preferred: 560, explicit: false, railWidth: 264, railExpanded: false })).toBe(388);
    // 901 默认 265 夹到绝对最小 320
    expect(computeInspectorEffectiveWidth({ viewportWidth: 901, preferred: 560, explicit: false, railWidth: 264, railExpanded: false })).toBe(320);
    // ≤900 全屏 sheet 不参与停靠动态 clamp
    expect(computeInspectorEffectiveWidth({ viewportWidth: 390, preferred: 720, explicit: true, railWidth: 264, railExpanded: false })).toBe(720);
    expect(computeInspectorMaxWidth(1440, 264, true)).toBe(720);
    expect(computeInspectorMaxWidth(1300, 264, true)).toBe(616);
    expect(computeRailMaxWidth(1440, 560, true)).toBe(360);
    expect(computeRailMaxWidth(1201, 560, true)).toBe(221);
  });

  it('动态上限小于绝对最小值的极小视口兜底不溢出', () => {
    expect(computeInspectorMaxWidth(600, 0, false)).toBe(180);
    expect(computeInspectorEffectiveWidth({ viewportWidth: 800, preferred: 560, explicit: false, railWidth: 264, railExpanded: false })).toBe(560);
    expect(computeInspectorEffectiveWidth({ viewportWidth: 500, preferred: 560, explicit: true, railWidth: 0, railExpanded: false })).toBe(560);
    // 直接验证停靠态极小上限分支
    expect(computeInspectorEffectiveWidth({ viewportWidth: 901, preferred: 720, explicit: true, railWidth: 264, railExpanded: false })).toBe(481);
  });
});

describe('T-20261228-503 持久化与迁移', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('左栏 key whatuwish:rail-width：读写夹取，非法回退 264', () => {
    expect(readRailWidth()).toBe(RAIL_DEFAULT_WIDTH);
    writeRailWidth(320);
    expect(window.localStorage.getItem(RAIL_WIDTH_KEY)).toBe('320');
    expect(readRailWidth()).toBe(320);
    writeRailWidth(10);
    expect(window.localStorage.getItem(RAIL_WIDTH_KEY)).toBe('208');
    writeRailWidth(999);
    expect(window.localStorage.getItem(RAIL_WIDTH_KEY)).toBe('360');
    window.localStorage.setItem(RAIL_WIDTH_KEY, 'not-a-number');
    expect(readRailWidth()).toBe(RAIL_DEFAULT_WIDTH);
  });

  it('右栏 key whatuwish:inspector-width：读写夹取，非法回退响应式默认', () => {
    expect(readInspectorWidthPreference()).toEqual({ preferred: INSPECTOR_DEFAULT_WIDTH, explicit: false });
    writeInspectorWidth(640);
    expect(window.localStorage.getItem(INSPECTOR_WIDTH_KEY)).toBe('640');
    expect(readInspectorWidthPreference()).toEqual({ preferred: 640, explicit: true });
    writeInspectorWidth(10);
    expect(window.localStorage.getItem(INSPECTOR_WIDTH_KEY)).toBe('320');
    window.localStorage.setItem(INSPECTOR_WIDTH_KEY, 'bad');
    expect(readInspectorWidthPreference()).toEqual({ preferred: INSPECTOR_DEFAULT_WIDTH, explicit: false });
  });

  it('旧 sessionStorage runtime-workspace-width 只迁移一次并移除旧 key', () => {
    window.sessionStorage.setItem(LEGACY_INSPECTOR_WIDTH_KEY, '480');
    const first = readInspectorWidthPreference();
    expect(first).toEqual({ preferred: 480, explicit: true });
    expect(window.localStorage.getItem(INSPECTOR_WIDTH_KEY)).toBe('480');
    expect(window.sessionStorage.getItem(LEGACY_INSPECTOR_WIDTH_KEY)).toBeNull();

    // 新 key 已存在时不再读写旧 key
    window.sessionStorage.setItem(LEGACY_INSPECTOR_WIDTH_KEY, '600');
    expect(readInspectorWidthPreference()).toEqual({ preferred: 480, explicit: true });
    expect(window.localStorage.getItem(INSPECTOR_WIDTH_KEY)).toBe('480');
    expect(window.sessionStorage.getItem(LEGACY_INSPECTOR_WIDTH_KEY)).toBe('600');
  });

  it('旧 key 越界值迁移时夹取；非法旧值不迁移并移除', () => {
    window.sessionStorage.setItem(LEGACY_INSPECTOR_WIDTH_KEY, '9999');
    expect(readInspectorWidthPreference()).toEqual({ preferred: 720, explicit: true });
    expect(window.localStorage.getItem(INSPECTOR_WIDTH_KEY)).toBe('720');
    expect(window.sessionStorage.getItem(LEGACY_INSPECTOR_WIDTH_KEY)).toBeNull();

    window.localStorage.clear();
    window.sessionStorage.setItem(LEGACY_INSPECTOR_WIDTH_KEY, 'NaN');
    expect(readInspectorWidthPreference()).toEqual({ preferred: INSPECTOR_DEFAULT_WIDTH, explicit: false });
    expect(window.localStorage.getItem(INSPECTOR_WIDTH_KEY)).toBeNull();
    expect(window.sessionStorage.getItem(LEGACY_INSPECTOR_WIDTH_KEY)).toBeNull();
  });

  it('左栏折叠偏好持久化', () => {
    expect(readRailCollapsed()).toBe(false);
    writeRailCollapsed(true);
    expect(readRailCollapsed()).toBe(true);
    writeRailCollapsed(false);
    expect(readRailCollapsed()).toBe(false);
  });

  it('存储抛错时不抛异常，仅保留内存态', () => {
    const originalSet = Storage.prototype.setItem;
    const originalGet = Storage.prototype.getItem;
    Storage.prototype.setItem = () => { throw new Error('quota'); };
    Storage.prototype.getItem = () => { throw new Error('denied'); };
    try {
      expect(() => writeRailWidth(300)).not.toThrow();
      expect(() => writeInspectorWidth(500)).not.toThrow();
      expect(() => writeRailCollapsed(true)).not.toThrow();
      expect(readRailWidth()).toBe(RAIL_DEFAULT_WIDTH);
      expect(readInspectorWidthPreference()).toEqual({ preferred: INSPECTOR_DEFAULT_WIDTH, explicit: false });
      expect(readRailCollapsed()).toBe(false);
    } finally {
      Storage.prototype.setItem = originalSet;
      Storage.prototype.getItem = originalGet;
    }
  });
});
