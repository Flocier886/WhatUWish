import { useEffect, useState } from 'react';

const query = '(prefers-reduced-motion: reduce)';

/** 只在客户端读取媒体查询；无 matchMedia（旧环境/测试）时按“允许动效”处理。 */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(query);
    setReduced(media.matches);
    const listener = (event: MediaQueryListEvent) => setReduced(event.matches);
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', listener);
      return () => media.removeEventListener('change', listener);
    }
    // jsdom/旧浏览器只提供已废弃的 addListener。
    media.addListener?.(listener);
    return () => media.removeListener?.(listener);
  }, []);

  return reduced;
}
