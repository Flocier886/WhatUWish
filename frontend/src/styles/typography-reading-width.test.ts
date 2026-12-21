import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import themeCss from '@/styles/theme.css?raw';
import workbenchCss from '@/styles/workbench.css?raw';
import uiCss from '@/components/ui/ui.module.css?raw';
import artifactLibraryCss from '@/features/artifacts/library/artifactLibrary.module.css?raw';
import runTimelineCss from '@/features/conversation/RunTimeline.module.css?raw';
import fileLibraryCss from '@/features/files/library/fileLibrary.module.css?raw';

/** 取 :root 内的 token 值。 */
function rootToken(css: string, name: string): string {
  const start = css.indexOf(':root');
  expect(start, '缺少 :root').toBeGreaterThanOrEqual(0);
  const end = css.indexOf('}', start);
  const root = css.slice(start, end);
  const match = root.match(new RegExp(`${name}:\\s*([^;]+);`));
  expect(match, `缺少 token ${name}`).not.toBeNull();
  return match![1].trim();
}

/** 取出选择器后紧跟的第一个 `{...}` 块，用于对样式规则做契约断言。 */
function blockFor(css: string, selector: string): string {
  const start = css.indexOf(selector);
  expect(start, `缺少选择器 ${selector}`).toBeGreaterThanOrEqual(0);
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
}

/** 取出媒体查询块内容（到下一个 `@media` 或文件末尾）。 */
function mediaFor(css: string, query: string): string {
  const start = css.indexOf(query);
  expect(start, `缺少媒体查询 ${query}`).toBeGreaterThanOrEqual(0);
  const open = css.indexOf('{', start);
  const next = css.indexOf('@media', open);
  return css.slice(open, next === -1 ? undefined : next);
}

describe('T-61 字号 token', () => {
  it('chrome 小字 13px 独立成层，--text-xs 保持 12px', () => {
    expect(rootToken(themeCss, '--fs-sm')).toBe('13px');
    expect(rootToken(themeCss, '--text-sm')).toBe('var(--fs-sm)');
    expect(rootToken(themeCss, '--text-xs')).toBe('var(--fs-meta)');
    expect(rootToken(themeCss, '--fs-meta')).toBe('12px');
  });

  it('正文字号层级仍是 14/16，不被 13px 污染', () => {
    expect(rootToken(themeCss, '--fs-ui')).toBe('14px');
    expect(rootToken(themeCss, '--fs-read')).toBe('16px');
    expect(rootToken(themeCss, '--text-body-sm')).toBe('var(--fs-ui)');
    expect(rootToken(themeCss, '--text-body')).toBe('var(--fs-ui)');
    expect(rootToken(themeCss, '--text-lg')).toBe('var(--fs-read)');
  });

  it('高风险元信息保持 12px，避免 150px 列与 nowrap 行截断', () => {
    expect(blockFor(artifactLibraryCss, '.rowSource')).toContain('font-size: var(--text-xs)');
    expect(blockFor(artifactLibraryCss, '.rowMeta')).toContain('font-size: var(--text-xs)');
    expect(blockFor(artifactLibraryCss, '.previewIdentity p')).toContain('font-size: var(--text-xs)');
    expect(blockFor(runTimelineCss, '.replayFlag')).toContain('font-size: var(--text-xs)');
    expect(blockFor(runTimelineCss, '.duration')).toContain('font-size: var(--text-xs)');
    expect(blockFor(runTimelineCss, '.artifactEntryCopy small')).toContain('font-size: var(--text-xs)');
    expect(blockFor(runTimelineCss, '.nextItem small')).toContain('font-size: var(--text-xs)');
    expect(blockFor(workbenchCss, '.wb-home-recent-row small')).toContain('font-size: var(--text-xs)');
  });

  it('chrome 小字使用点保留 --text-sm（解析为 13px）', () => {
    for (const selector of ['.help', '.fieldError', '.selectEmpty', '.tooltip', '.segment {']) {
      expect(blockFor(uiCss, selector), selector).toContain('font-size: var(--text-sm)');
    }
    expect(blockFor(artifactLibraryCss, '.pageError')).toContain('font-size: var(--text-sm)');
    expect(blockFor(artifactLibraryCss, '.endOfList')).toContain('font-size: var(--text-sm)');
    expect(blockFor(runTimelineCss, '.toolDetail')).toContain('font-size: var(--text-sm)');
    expect(blockFor(runTimelineCss, '.progress')).toContain('font-size: var(--text-sm)');
    expect(blockFor(fileLibraryCss, '.quota strong')).toContain('font-size: var(--text-sm)');
    expect(blockFor(fileLibraryCss, '.pageError')).toContain('font-size: var(--text-sm)');
    expect(blockFor(workbenchCss, '.wb-home-recent-title')).toContain('font-size: var(--text-sm)');
  });
});

describe('T-61 阅读宽度 token 与几何', () => {
  it('阅读列 760、文字行宽 640、检查器根默认 480，工作台桌面 560', () => {
    expect(rootToken(themeCss, '--content-width')).toBe('760px');
    expect(rootToken(themeCss, '--reading-measure')).toBe('640px');
    expect(rootToken(themeCss, '--inspector-width')).toBe('480px');
    expect(blockFor(workbenchCss, '.wb-app')).toContain('--inspector-width: 560px');
  });

  it('终答与过程正文受 --reading-measure 限制', () => {
    expect(blockFor(runTimelineCss, '.answerBody')).toContain('max-width: var(--reading-measure)');
    expect(blockFor(runTimelineCss, '.answerBody')).not.toContain('var(--content-width)');
    expect(blockFor(runTimelineCss, '.narrative')).toContain('max-width: var(--reading-measure)');
  });

  it('检查器面板与 docked flex-basis 统一读 --inspector-width，不再有 560 兜底', () => {
    expect(blockFor(workbenchCss, '.wb-app')).toContain('--shell-inspector-width: var(--inspector-width)');
    expect(blockFor(workbenchCss, '.wb-inspector-panel')).toContain('width: min(var(--inspector-width, 480px), 100%)');
    const docked = blockFor(workbenchCss, '.wb-inspector-panel-docked');
    expect(docked).toContain('flex: 0 0 min(var(--inspector-width, 480px), 100%)');
    expect(docked).toContain('width: min(var(--inspector-width, 480px), 100%)');
    expect(workbenchCss).not.toContain('--shell-inspector-width: 560px');
  });

  it('停靠后正文和输入框同按聊天列宽计算，不叠加滚动条边距', () => {
    expect(blockFor(workbenchCss, '.wb-chat-host-docked .conversation-stream'))
      .toContain('width: min(100%, calc(100cqw - 48px), var(--reading-measure))');
  });

  it('响应式四档按 D-074 / T-20261218-404 接线', () => {
    expect(mediaFor(workbenchCss, '@media (max-width: 1400px)'))
      .toContain('--inspector-width: clamp(301px, calc(100vw - 900px), 560px)');
    const narrow = mediaFor(workbenchCss, '@media (max-width: 1200px)');
    expect(narrow).toContain('--inspector-width: clamp(265px, calc(100vw - 636px), 560px)');
    expect(narrow).toContain('.wb-app > .wb-rail');
    expect(narrow).toContain('display: none');
    expect(mediaFor(workbenchCss, '@media (max-width: 900px)')).toContain('width: 100%');
  });

  it('ChatPage 的检查器宽度 prop 与 CSS token 一致', () => {
    const chatPage = readFileSync('src/pages/ChatPage.tsx', 'utf8');
    expect(chatPage).toContain('width={480}');
    expect(chatPage).not.toContain('width={560}');
  });
});
