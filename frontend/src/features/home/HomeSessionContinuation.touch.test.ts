import { describe, expect, it } from 'vitest';
import css from './HomeSessionContinuation.module.css?raw';

function mediaBlock(query: string): string {
  const start = css.indexOf(`@media (${query})`);
  expect(start).toBeGreaterThanOrEqual(0);
  return css.slice(start);
}

/**
 * T-20261214-203 P1-2：390 下确认条“继续/取消”与通知动作（重试/重新登录/去回答）≥44px。
 * vitest 不加载 CSS modules，因此校验移动端规则的最小高度与足够特异性，
 * 防止被 components/ui 的 `.button[data-size='sm']`（0,2,0）重新压回 32px。
 */
describe('HomeSessionContinuation 390 触控目标', () => {
  it('≤760 的 noticeAction（含 svg Button）与 cancelButton 最小高度 ≥44px', () => {
    const mobile = mediaBlock('max-width: 760px');
    expect(mobile).toMatch(/\.noticeAction\.noticeAction\[data-size='sm'\]\s*\{[^}]*min-height:\s*44px/s);
    expect(mobile).toMatch(/\.cancelButton\.cancelButton\s*\{[^}]*min-height:\s*44px/s);
    // 旧 40px 规则不得残留。
    expect(mobile).not.toMatch(/\.noticeAction\s*\{[^}]*min-height:\s*40px/s);
    expect(mobile).not.toMatch(/\.cancelButton\s*\{[^}]*min-height:\s*40px/s);
  });
});
