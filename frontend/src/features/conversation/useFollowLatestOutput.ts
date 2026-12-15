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

export function useFollowLatestOutput(
  containerRef: RefObject<HTMLElement | null>,
  changeKey: string,
  sessionKey?: string,
) {
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [hasUnreadOutput, setHasUnreadOutput] = useState(false);
  const frame = useRef(0);
  const activeSession = useRef(sessionKey);
  const returningToLatest = useRef(false);
  const onScroll = useCallback(() => {
    const node = containerRef.current;
    if (!node) return;
    const nearBottom = node.scrollHeight - node.scrollTop - node.clientHeight < threshold;
    setIsNearBottom(nearBottom);
    if (nearBottom) {
      returningToLatest.current = false;
      setHasUnreadOutput(false);
    } else if (!returningToLatest.current) {
      // T-229：长会话里用户上翻后即使没有新输出，也要显示“回到最新”入口。
      setHasUnreadOutput(true);
    }
  }, [containerRef]);
  useEffect(() => {
    const node = containerRef.current;
    if (!node || typeof node.addEventListener !== 'function') return;
    const cancelReturning = () => { returningToLatest.current = false; };
    node.addEventListener('wheel', cancelReturning, { passive: true });
    node.addEventListener('touchstart', cancelReturning, { passive: true });
    return () => {
      node.removeEventListener('wheel', cancelReturning);
      node.removeEventListener('touchstart', cancelReturning);
    };
  }, [containerRef]);
  useEffect(() => {
    const node = containerRef.current;
    const switchedSession = sessionKey !== undefined && activeSession.current !== sessionKey;
    if (switchedSession) {
      // T-229：切会话（尤其从空会话/欢迎页 SPA 进入长会话）必须重置上翻暂停状态，
      // 并在同一帧重新贴底；不能沿用上一会话的 isNearBottom / unread。
      // 容器尚未挂载（LOADING → READY）时也要先重置状态，避免旧会话的上翻状态残留。
      activeSession.current = sessionKey;
      window.cancelAnimationFrame(frame.current);
      returningToLatest.current = false;
      setIsNearBottom(true);
      setHasUnreadOutput(false);
      if (!node) return;
      frame.current = window.requestAnimationFrame(() => {
        scrollToLatest(node, 'auto');
        returningToLatest.current = false;
      });
      return () => window.cancelAnimationFrame(frame.current);
    }
    if (!node) return;
    if (!isNearBottom) {
      if (!returningToLatest.current) setHasUnreadOutput(true);
      return;
    }
    window.cancelAnimationFrame(frame.current);
    frame.current = window.requestAnimationFrame(() => {
      scrollToLatest(node, 'auto');
      returningToLatest.current = false;
    });
    return () => window.cancelAnimationFrame(frame.current);
  }, [changeKey, containerRef, isNearBottom, sessionKey]);
  const returnToLatest = useCallback(() => {
    const node = containerRef.current;
    if (!node) return;
    returningToLatest.current = true;
    scrollToLatest(node, prefersReducedMotion() ? 'auto' : 'smooth');
    setIsNearBottom(true);
    setHasUnreadOutput(false);
  }, [containerRef]);
  return { onScroll, hasUnreadOutput, returnToLatest };
}
