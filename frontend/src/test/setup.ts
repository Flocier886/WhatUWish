import '@testing-library/jest-dom/vitest';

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
