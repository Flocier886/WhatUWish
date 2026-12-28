import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/features/conversation/RunTimeline.module.css', 'utf8');

function block(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 's'))?.[1] ?? '';
}

const narrow = css.match(/@media \(max-width: 640px\) \{([\s\S]*?)\n\}/)?.[1] ?? '';

describe('T-156 R2 草稿行触控与窄屏布局', () => {
  it('桌面“在检查器中查看”至少 32px，且行内可收缩避免挤压', () => {
    const height = Number(block('.draftInspect').match(/min-height:\s*(\d+)px/u)?.[1]);
    expect(height).toBeGreaterThanOrEqual(32);
    expect(height).toBeLessThanOrEqual(36);
    expect(block('.draftRow')).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto/u);
  });

  it('T-20261213-167 草稿参数滚动区有可见焦点环并沿用全局 focus token', () => {
    expect(block('.draftArgsPre')).toMatch(/max-height:\s*220px/u);
    expect(block('.draftArgsPre')).toMatch(/overflow:\s*auto/u);
    expect(block('.draftArgsPre:focus-visible')).toMatch(/outline:\s*none/u);
    expect(block('.draftArgsPre:focus-visible')).toMatch(/box-shadow:\s*var\(--focus-shadow-inset\)/u);
  });

  it('≤640px 触控目标 ≥40px，隐藏按钮文字但保留 aria-label', () => {
    expect(narrow).toMatch(/\.draftInspect\s*\{[^}]*min-height:\s*40px/u);
    expect(narrow).toMatch(/\.draftInspectLabel\s*\{[^}]*display:\s*none/u);
    // 窄屏长标题收缩省略，不把 390 宽会话列撑出横向滚动。
    expect(narrow).toMatch(/\.draftRow \.toolAction\s*\{[^}]*min-width:\s*0/u);
    expect(narrow).toMatch(/\.draftRow \.toolAction\s*\{[^}]*text-overflow:\s*ellipsis/u);
    expect(narrow).toMatch(/\.draftRow \.toolAction\s*\{[^}]*overflow:\s*hidden/u);
  });
});
