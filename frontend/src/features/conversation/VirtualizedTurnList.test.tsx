import { act, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CONVERSATION_SCROLL_INTENT_EVENT, VirtualizedTurnList } from './VirtualizedTurnList';

function makeScroller(initialTop: number) {
  const node = document.createElement('div');
  let top = initialTop;
  Object.defineProperty(node, 'clientHeight', { configurable: true, value: 500 });
  Object.defineProperty(node, 'clientWidth', { configurable: true, value: 600 });
  Object.defineProperty(node, 'scrollHeight', { configurable: true, value: 2000 });
  Object.defineProperty(node, 'scrollTop', {
    configurable: true,
    get: () => top,
    set: (value: number) => { top = Math.max(0, Math.min(1500, value)); },
  });
  node.getBoundingClientRect = () => ({
    width: 600, height: 500, top: 0, left: 0, right: 600, bottom: 500, x: 0, y: 0,
    toJSON: () => ({}),
  });
  document.body.appendChild(node);
  return {
    node,
    getTop: () => top,
    setTop: (value: number) => { top = value; },
  };
}

function makeTurns(count: number) {
  return Array.from({ length: count }, (_, index) => ({ key: `turn-${index}` }));
}

function renderList(scroller: HTMLElement, sessionKey: string, turns: { key: string }[]) {
  return render(
    <VirtualizedTurnList
      turns={turns}
      liveTailKey={turns.at(-1)?.key}
      sessionKey={sessionKey}
      scrollElement={scroller}
      renderTurn={(turn) => <div>{turn.key}</div>}
    />,
  );
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('T-229 长会话虚拟列表首屏锚定', () => {
  it('挂载进入长会话时首屏贴底；程序化测高滚动造成的 gap>400 不关闭首次贴底', async () => {
    const scroller = makeScroller(349);
    try {
      const turns = makeTurns(12);
      const { rerender } = renderList(scroller.node, 'session-states', turns);
      await waitFor(() => expect(scroller.getTop()).toBe(1500));

      // 模拟虚拟化测高/程序化定位产生的中间滚动，没有用户上翻意图。
      act(() => {
        scroller.setTop(200);
        scroller.node.dispatchEvent(new Event('scroll'));
      });
      expect(scroller.getTop()).toBe(200);

      rerender(
        <VirtualizedTurnList
          turns={makeTurns(13)}
          liveTailKey="turn-12"
          sessionKey="session-states"
          scrollElement={scroller.node}
          renderTurn={(turn) => <div>{turn.key}</div>}
        />,
      );
      await waitFor(() => expect(scroller.getTop()).toBe(1500));
    } finally {
      scroller.node.remove();
    }
  });

  it('切会话同步重置上翻状态并重新贴底；用户上翻后测高不得拉回底部', async () => {
    const scroller = makeScroller(349);
    try {
      const { rerender } = renderList(scroller.node, 'session-a', makeTurns(12));
      await waitFor(() => expect(scroller.getTop()).toBe(1500));

      // 用户滚轮上翻：标记真实滚动意图并离开底部。
      act(() => {
        scroller.node.dispatchEvent(new WheelEvent('wheel', { deltaY: -1200, bubbles: true }));
        scroller.setTop(100);
        scroller.node.dispatchEvent(new Event('scroll'));
      });

      // 同一会话新增回合：必须保持用户上翻位置。
      rerender(
        <VirtualizedTurnList
          turns={makeTurns(13)}
          liveTailKey="turn-12"
          sessionKey="session-a"
          scrollElement={scroller.node}
          renderTurn={(turn) => <div>{turn.key}</div>}
        />,
      );
      await act(async () => { await Promise.resolve(); });
      expect(scroller.getTop()).toBe(100);

      // 切换到另一长会话（保留 DOM 滚动残留）：同步重置并贴底。
      scroller.setTop(420);
      rerender(
        <VirtualizedTurnList
          turns={makeTurns(12)}
          liveTailKey="turn-11"
          sessionKey="session-b"
          scrollElement={scroller.node}
          renderTurn={(turn) => <div>{turn.key}</div>}
        />,
      );
      await waitFor(() => expect(scroller.getTop()).toBe(1500));
    } finally {
      scroller.node.remove();
    }
  });

  it('显式深链定位广播滚动意图后，后续测高不得把视图拉回底部', async () => {
    const scroller = makeScroller(0);
    try {
      const { rerender } = renderList(scroller.node, 'session-deeplink', makeTurns(12));
      await waitFor(() => expect(scroller.getTop()).toBe(1500));

      act(() => {
        scroller.node.dispatchEvent(new Event(CONVERSATION_SCROLL_INTENT_EVENT));
        scroller.setTop(300);
        scroller.node.dispatchEvent(new Event('scroll'));
      });
      rerender(
        <VirtualizedTurnList
          turns={makeTurns(13)}
          liveTailKey="turn-12"
          sessionKey="session-deeplink"
          scrollElement={scroller.node}
          renderTurn={(turn) => <div>{turn.key}</div>}
        />,
      );
      await act(async () => { await Promise.resolve(); });
      expect(scroller.getTop()).toBe(300);
    } finally {
      scroller.node.remove();
    }
  });
});
