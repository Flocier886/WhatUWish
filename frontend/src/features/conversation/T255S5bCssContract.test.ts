import { describe, expect, it } from 'vitest';
import surfaceCss from './ConversationSurface.module.css?raw';
import desktopCss from './DesktopControlCard.module.css?raw';
import dockCss from './UserInputDock.module.css?raw';
import workspaceCss from '@/features/runtime-workspace/RuntimeWorkspace.module.css?raw';
import themeCss from '@/styles/theme.css?raw';

function escapeSelector(selector: string): string {
  return selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function ruleFor(css: string, selector: string): string {
  const match = css.match(new RegExp(`${escapeSelector(selector)}\\s*\\{([^}]*)\\}`));
  expect(match, `缺少规则 ${selector}`).not.toBeNull();
  return match![1];
}

function mediaBlockFor(css: string, marker: string): string {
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

describe('T-20261216-255 S5b：conversation/runtime-workspace 状态 token 契约', () => {
  it('四个 S5b 文件无 hex/rgb/hsl 硬编码色', () => {
    for (const [name, css] of [
      ['ConversationSurface.module.css', surfaceCss],
      ['DesktopControlCard.module.css', desktopCss],
      ['UserInputDock.module.css', dockCss],
      ['RuntimeWorkspace.module.css', workspaceCss],
    ] as const) {
      expect(css, `${name} 仍有硬编码色`).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
    }
  });

  it('新增焦点环与浮层阴影 token 只在 theme.css 定义', () => {
    expect(themeCss).toContain('--focus-ring: 0 0 0 3px rgba(47, 93, 138, .12);');
    expect(themeCss).toContain('--shadow-sheet: 0 -10px 28px rgba(28, 26, 23, .14);');
    expect(themeCss).toContain('--shadow-sheet-lg: 0 -16px 50px rgba(10, 15, 20, .22);');
  });

  it('ConversationSurface 输入附件/图片/建议按钮改用语义 token 与 color-mix', () => {
    const inputFile = ruleFor(surfaceCss, '.inputFiles button');
    expect(inputFile).toContain('border: 1px solid var(--line-strong);');
    expect(inputFile).toContain('background: var(--surface-soft);');
    expect(inputFile).toContain('color: var(--ink-soft);');
    expect(ruleFor(surfaceCss, '.inputImage')).toContain('background: var(--surface);');
    expect(ruleFor(surfaceCss, '.suggestionGrid button')).toContain('border: 1px solid var(--line);');
    const hover = ruleFor(surfaceCss, '.suggestionGrid button:hover');
    expect(hover).toContain('border-color: color-mix(in srgb, var(--brand) 26%, var(--surface));');
    expect(hover).toContain('background: var(--surface);');
  });

  it('DesktopControlCard 卡片/按钮改用语义 token，状态徽标只负责推进对齐', () => {
    const card = ruleFor(desktopCss, '.card');
    expect(card).toContain('border: 1px solid var(--line-strong);');
    expect(card).toContain('background: var(--surface-soft);');
    const primary = ruleFor(desktopCss, '.actions button:last-child');
    expect(primary).toContain('border-color: var(--brand);');
    expect(primary).toContain('color: var(--surface);');
    expect(primary).toContain('background: var(--brand);');
    expect(ruleFor(desktopCss, '.statusBadge')).toContain('margin-left: auto;');
    expect(desktopCss).not.toContain('.heading span');
  });

  it('UserInputDock 焦点环与移动 sheet 阴影走 token', () => {
    expect(ruleFor(dockCss, '.option:focus-within')).toContain('box-shadow: var(--focus-ring);');
    expect(ruleFor(dockCss, '.freeText textarea:focus')).toContain('box-shadow: var(--focus-ring);');
    const mobile = mediaBlockFor(dockCss, '@media (max-width: 980px)');
    expect(mobile).toContain('box-shadow: var(--shadow-sheet);');
  });

  it('RuntimeWorkspace 桌面预览/mobile overlay/sheet 改用 token', () => {
    expect(ruleFor(workspaceCss, '.desktopPreview')).toContain('background: var(--media-preview-bg);');
    expect(ruleFor(workspaceCss, '.desktopPreview iframe')).toContain('background: var(--media-preview-bg);');
    expect(ruleFor(workspaceCss, '.overlay')).toContain('background: var(--overlay);');
    expect(ruleFor(workspaceCss, '.mobile')).toContain('box-shadow: var(--shadow-sheet-lg);');
  });
});
