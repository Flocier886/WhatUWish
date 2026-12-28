import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/react';

// 路由页面是后加载的 chunk；首个 lazy 用例需要等待模块图冷启动转换。
// 默认 1s 会把冷启动误判为加载失败，这里只放宽异步查询等待。
configure({ asyncUtilTimeout: 4000 });

/**
 * jsdom 未实现 object URL 的完整生命周期；组件下载路径会在定时器里调用 revokeObjectURL，
 * 缺失时会在测试结束后抛未处理异常并导致 `vitest run` 非 0。这里只补最小可用实现，
 * 不改变生产代码。
 */
if (typeof URL.createObjectURL !== 'function') {
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: () => 'blob:vitest-object-url',
  });
}
if (typeof URL.revokeObjectURL !== 'function') {
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: () => undefined,
  });
}

/**
 * jsdom 未实现 PointerEvent；分隔线拖拽与测试需要 button/clientX/pointerId。
 * 仅测试环境补齐最小 MouseEvent 派生实现，不改变生产代码。
 */
if (typeof window.PointerEvent === 'undefined') {
  class PointerEventPolyfill extends MouseEvent {
    pointerId: number;
    pointerType: string;
    constructor(type: string, params: PointerEventInit = {}) {
      super(type, params);
      this.pointerId = params.pointerId ?? 0;
      this.pointerType = params.pointerType ?? 'mouse';
    }
  }
  Object.defineProperty(window, 'PointerEvent', {
    configurable: true,
    writable: true,
    value: PointerEventPolyfill,
  });
  Object.defineProperty(globalThis, 'PointerEvent', {
    configurable: true,
    writable: true,
    value: PointerEventPolyfill,
  });
}
