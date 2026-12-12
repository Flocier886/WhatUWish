import { act, fireEvent, render } from '@testing-library/react';
import { useRef } from 'react';
import { describe, expect, it } from 'vitest';
import { useActiveTurnKey } from './useActiveTurnKey';

function layout(element: HTMLElement, rect: { top: number }): void {
  element.getBoundingClientRect = () => ({
    top: rect.top, bottom: rect.top, left: 0, right: 0, width: 0, height: 0,
    x: 0, y: rect.top, toJSON: () => ({}),
  } as DOMRect);
}

function Harness({ keys, anchors }: { keys: string[]; anchors: number[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const active = useActiveTurnKey(ref, keys);
  return <div ref={ref} data-testid="scroller" data-active={active}>
    {keys.map((key, index) => <div key={key} data-turn-anchor data-turn-key={key}
      ref={(node) => { if (node) layout(node, { top: anchors[index] ?? 0 }); }} />)}
  </div>;
}

function setScrollMetrics(element: HTMLElement, metrics: { scrollHeight: number; clientHeight: number; scrollTop: number }) {
  Object.defineProperty(element, 'scrollHeight', { configurable: true, value: metrics.scrollHeight });
  Object.defineProperty(element, 'clientHeight', { configurable: true, value: metrics.clientHeight });
  Object.defineProperty(element, 'scrollTop', { configurable: true, writable: true, value: metrics.scrollTop });
}

describe('useActiveTurnKey', () => {
  it('不在底部时取跨过视口顶部的那一轮', async () => {
    const { getByTestId } = render(<Harness keys={['a', 'b', 'c']} anchors={[-120, 0, 400]} />);
    const scroller = getByTestId('scroller');
    layout(scroller, { top: 0 });
    setScrollMetrics(scroller, { scrollHeight: 1200, clientHeight: 400, scrollTop: 200 });
    await act(async () => {
      fireEvent.scroll(scroller);
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(scroller.dataset.active).toBe('b');
  });

  it('滚动到底部时当前轮固定为最后一轮', async () => {
    const { getByTestId } = render(<Harness keys={['a', 'b', 'c']} anchors={[-900, -400, 0]} />);
    const scroller = getByTestId('scroller');
    layout(scroller, { top: 0 });
    setScrollMetrics(scroller, { scrollHeight: 1200, clientHeight: 400, scrollTop: 800 });
    await act(async () => {
      fireEvent.scroll(scroller);
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(scroller.dataset.active).toBe('c');
  });
});
