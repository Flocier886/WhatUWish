import { describe, expect, it } from 'vitest';
import css from './ToolDetailPanel.module.css?raw';

function mediaBlock(marker: string): string {
  const start = css.indexOf(marker);
  expect(start, `缺少媒体块 ${marker}`).toBeGreaterThanOrEqual(0);
  const open = css.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < css.length; index += 1) {
    if (css[index] === '{') depth += 1;
    if (css[index] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(open + 1, index);
    }
  }
  throw new Error(`媒体块未闭合 ${marker}`);
}

describe('T-20261216-249 390 检查器次级工具条触控契约', () => {
  it('≤760px 下 ToolDetailPanel 内复用的 DiffView 按钮（复制 diff/自动换行/hunk 开关等）≥40px', () => {
    const narrow = mediaBlock('@media (max-width: 760px)');
    expect(narrow).toMatch(/\.body\s+\.fileGroup\s+:global\(button\)\s*\{[^}]*min-height:\s*40px/u);
    // 覆盖 .actions button（0,1,1）与 .hunkHeader 等既有类，桌面默认仍沿用既有密度规则。
    expect(css).toMatch(/\.fileGroup\s*\{/u);
    // 新增的 40px 规则仅位于窄屏媒体块，桌面基础样式不被改写。
    const base = css.slice(0, css.indexOf('@media (max-width: 760px)'));
    expect(base).not.toMatch(/\.fileGroup\s+:global\(button\)/u);
  });

  it('检查器样式源码不新增标题层级/硬编码颜色；仅使用既有主题变量', () => {
    const narrow = mediaBlock('@media (max-width: 760px)');
    expect(narrow).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/u);
  });
});
