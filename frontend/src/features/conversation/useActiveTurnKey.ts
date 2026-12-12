import { useEffect, useRef, useState, type RefObject } from 'react';

/** 距底部小于该值视为“在底部”，当前轮取最后一轮。 */
const BOTTOM_THRESHOLD_PX = 24;

/**
 * 随滚动测量当前轮。
 *
 * 虚拟化后离屏轮没有 DOM，但“当前轮”一定在视口内，所以只用已挂载的
 * `[data-turn-anchor]` 做测量即可；不引入第二套滚动状态机。
 */
export function useActiveTurnKey(
  containerRef: RefObject<HTMLElement | null>,
  turnKeys: readonly string[],
): string | undefined {
  const [activeKey, setActiveKey] = useState<string | undefined>(turnKeys.at(-1));
  const frame = useRef(0);
  const keysRef = useRef(turnKeys);
  keysRef.current = turnKeys;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || turnKeys.length === 0) {
      setActiveKey(undefined);
      return;
    }

    const sync = () => {
      frame.current = 0;
      const atBottom = container.scrollHeight - container.scrollTop - container.clientHeight < BOTTOM_THRESHOLD_PX;
      if (atBottom) {
        const last = keysRef.current.at(-1);
        if (last) setActiveKey((current) => (current === last ? current : last));
        return;
      }
      const anchors = container.querySelectorAll<HTMLElement>('[data-turn-anchor]');
      if (anchors.length === 0) return;
      const top = container.getBoundingClientRect().top;
      let candidate: string | undefined;
      for (const anchor of anchors) {
        const key = anchor.dataset.turnKey;
        if (!key) continue;
        if (anchor.getBoundingClientRect().top - top <= 8) candidate = key;
        else break;
      }
      // 全部轮次都在视口下方（首屏顶部）时取第一轮。
      if (!candidate) candidate = anchors[0]?.dataset.turnKey;
      if (candidate) setActiveKey((current) => (current === candidate ? current : candidate));
    };

    const schedule = () => {
      if (frame.current) return;
      frame.current = window.requestAnimationFrame(sync);
    };

    sync();
    container.addEventListener('scroll', schedule, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    observer?.observe(container);
    if (container.firstElementChild) observer?.observe(container.firstElementChild);
    // 点选跳转后锚点会整批换掉；DOM 变化时补一次测量。
    const mutations = typeof MutationObserver === 'undefined' ? null : new MutationObserver(schedule);
    mutations?.observe(container, { childList: true, subtree: true });

    return () => {
      if (frame.current) window.cancelAnimationFrame(frame.current);
      container.removeEventListener('scroll', schedule);
      observer?.disconnect();
      mutations?.disconnect();
    };
  }, [containerRef, turnKeys]);

  return activeKey;
}
