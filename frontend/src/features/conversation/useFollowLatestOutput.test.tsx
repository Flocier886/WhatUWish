import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFollowLatestOutput } from './useFollowLatestOutput';

function fakeContainer(initialScrollTop = 0) {
  const node = {
    scrollHeight: 1000,
    clientHeight: 500,
    scrollTop: initialScrollTop,
    scrollTo: vi.fn((options: ScrollToOptions) => {
      if (typeof options.top === 'number') node.scrollTop = options.top;
    }),
  };
  return node;
}

describe('useFollowLatestOutput', () => {
  beforeEach(() => {
    // jsdom 的 rAF 异步回调不利于断言；这里同步执行，模拟浏览器单帧合并。
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('贴底时每帧跟随最新，使用 auto 而不是 smooth', () => {
    const node = fakeContainer();
    const ref = { current: node as unknown as HTMLElement };
    const { result, rerender } = renderHook(({ key }) => useFollowLatestOutput(ref, key), {
      initialProps: { key: 'a' },
    });
    node.scrollTop = 480; // 距底部 20px，低于 72px 阈值
    act(() => result.current.onScroll());

    node.scrollTo.mockClear();
    rerender({ key: 'b' });

    expect(node.scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: 'auto' });
    expect(result.current.hasUnreadOutput).toBe(false);
  });

  it('上翻超过 72px 时暂停跟随并标记未读，点击回到最新恢复', () => {
    const node = fakeContainer();
    const ref = { current: node as unknown as HTMLElement };
    const { result, rerender } = renderHook(({ key }) => useFollowLatestOutput(ref, key), {
      initialProps: { key: 'a' },
    });
    node.scrollTop = 100; // 距底部 400px
    act(() => result.current.onScroll());
    node.scrollTo.mockClear();

    rerender({ key: 'b' });
    expect(node.scrollTo).not.toHaveBeenCalled();
    expect(node.scrollTop).toBe(100);
    expect(result.current.hasUnreadOutput).toBe(true);

    act(() => result.current.returnToLatest());
    expect(node.scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: 'smooth' });
    expect(result.current.hasUnreadOutput).toBe(false);
    expect(result.current.onScroll).toBeTypeOf('function');
  });

  it('T-229：上翻后即使没有新输出也显示回到最新（长会话静态历史可用）', () => {
    const node = fakeContainer();
    const ref = { current: node as unknown as HTMLElement };
    const { result } = renderHook(() => useFollowLatestOutput(ref, 'static-history', 'history-session'));
    node.scrollTop = 0;
    act(() => result.current.onScroll());
    expect(result.current.hasUnreadOutput).toBe(true);
    expect(result.current.onScroll).toBeTypeOf('function');
  });

  it('T-229：切换会话重置上翻暂停与未读，即使 changeKey 相同也重新贴底', () => {
    const node = fakeContainer();
    const ref = { current: node as unknown as HTMLElement };
    const { result, rerender } = renderHook(
      ({ key, session }) => useFollowLatestOutput(ref, key, session),
      { initialProps: { key: 'same-key', session: 'session-empty' } },
    );
    node.scrollTop = 100;
    act(() => result.current.onScroll());
    expect(result.current.hasUnreadOutput).toBe(true);

    node.scrollTo.mockClear();
    rerender({ key: 'same-key', session: 'session-long' });
    expect(node.scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: 'auto' });
    expect(result.current.hasUnreadOutput).toBe(false);

    node.scrollTop = 100;
    act(() => result.current.onScroll());
    node.scrollTo.mockClear();
    rerender({ key: 'same-key', session: 'session-long' });
    // 同一会话上翻后即使 changeKey 不变也不得被拉回底部。
    expect(node.scrollTo).not.toHaveBeenCalled();
    expect(node.scrollTop).toBe(100);
  });
});
