import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

const threshold = 72;

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * 流式增长使用 behavior:auto，避免 smooth 动画追不上连续增量；
 * 用户点击“回到最新”时才允许 smooth（减少动效下仍用 auto）。
 */
function scrollToLatest(node: HTMLElement, behavior: ScrollBehavior) {
  if (typeof node.scrollTo === 'function') node.scrollTo({ top: node.scrollHeight, behavior });
  else node.scrollTop = node.scrollHeight;
}

export function useFollowLatestOutput(containerRef: RefObject<HTMLElement | null>, changeKey: string) {
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [hasUnreadOutput, setHasUnreadOutput] = useState(false);
  const frame = useRef(0);
  const onScroll = useCallback(() => {
    const node = containerRef.current;
    if (!node) return;
    const nearBottom = node.scrollHeight - node.scrollTop - node.clientHeight < threshold;
    setIsNearBottom(nearBottom);
    if (nearBottom) setHasUnreadOutput(false);
  }, [containerRef]);
  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    if (!isNearBottom) { setHasUnreadOutput(true); return; }
    window.cancelAnimationFrame(frame.current);
    frame.current = window.requestAnimationFrame(() => scrollToLatest(node, 'auto'));
    return () => window.cancelAnimationFrame(frame.current);
  }, [changeKey, containerRef, isNearBottom]);
  const returnToLatest = useCallback(() => {
    const node = containerRef.current;
    if (!node) return;
    scrollToLatest(node, prefersReducedMotion() ? 'auto' : 'smooth');
    setIsNearBottom(true);
    setHasUnreadOutput(false);
  }, [containerRef]);
  return { onScroll, hasUnreadOutput, returnToLatest };
}
