import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import inlineCss from './ToolInlineDetail.module.css?raw';
import runTimelineCss from './RunTimeline.module.css?raw';

function blockFor(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 's'));
  expect(match, `缺少选择器 ${selector}`).not.toBeNull();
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

const streamSource = readFileSync('src/features/conversation/ConversationStream.tsx', 'utf8');
const inlineSource = readFileSync('src/features/conversation/ToolInlineDetail.tsx', 'utf8');
const virtualizedSource = readFileSync('src/features/conversation/VirtualizedTurnList.tsx', 'utf8');

describe('T-20261215-236 方向 A 样式契约：token/限高/390 触控/无原型硬编码', () => {
  it('内联详情全部走 theme token，不复制原型硬编码颜色/字号', () => {
    expect(inlineCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(inlineCss).not.toMatch(/rgba?\(/);
    expect(inlineSource).not.toContain('style={{');
    expect(blockFor(inlineCss, '.inlineDetail')).toMatch(/min-width:\s*0/u);
    expect(blockFor(inlineCss, '.inlineDetail')).toMatch(/overflow-wrap:\s*anywhere/u);
    expect(blockFor(inlineCss, '.inlineDetail')).toMatch(/margin:\s*var\(--space-1\)\s+0\s+var\(--space-3\)\s+var\(--space-6\)/u);
  });

  it('内联预览限高/内部滚动：diff 前 2 hunk 且 240px、Read 220px、Search 240px', () => {
    expect(inlineSource).toContain('const INLINE_HUNK_LIMIT = 2;');
    expect(inlineSource).toContain('const INLINE_READ_LIMIT = 8;');
    expect(inlineSource).toContain('const INLINE_SEARCH_LIMIT = 3;');
    expect(inlineSource).toContain('parsed.entries.slice(0, INLINE_HUNK_LIMIT)');
    expect(inlineSource).toContain('lines.slice(0, INLINE_READ_LIMIT)');
    expect(inlineSource).toContain('hits.slice(0, INLINE_SEARCH_LIMIT)');

    expect(blockFor(inlineCss, '.diffScroll')).toMatch(/max-height:\s*240px/u);
    expect(blockFor(inlineCss, '.diffScroll')).toMatch(/overflow:\s*auto/u);
    expect(blockFor(inlineCss, '.codeView')).toMatch(/max-height:\s*220px/u);
    expect(blockFor(inlineCss, '.codeView')).toMatch(/overflow:\s*auto/u);
    expect(blockFor(inlineCss, '.hitScroll')).toMatch(/max-height:\s*240px/u);
    expect(blockFor(inlineCss, '.hitScroll')).toMatch(/overflow:\s*auto/u);
    expect(blockFor(inlineCss, '.searchScroll')).toMatch(/max-height:\s*240px/u);
    expect(blockFor(inlineCss, '.searchScroll')).toMatch(/overflow:\s*auto/u);
    // 长 diff 行只在内部横向滚动，外层用 minmax(0,1fr) / anywhere 防止撑宽 390。
    expect(blockFor(inlineCss, '.diffLine,\n.codeLine')).toMatch(/min-width:\s*max-content/u);
    expect(blockFor(runTimelineCss, '.toolRowWrap')).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto/u);
    expect(blockFor(runTimelineCss, '.toolDetail')).toMatch(/min-width:\s*0/u);
  });

  it('390（≤760px）内联全宽、触控 ≥40px、行尾次级按钮 40px', () => {
    const narrow = mediaBlockFor(inlineCss, '@media (max-width: 760px)');
    expect(narrow).toMatch(/\.inlineDetail\s*\{[^}]*margin-left:\s*var\(--space-1\)/u);
    expect(narrow).toMatch(/\.inlineDetail\s*\{[^}]*padding:\s*var\(--space-2\)/u);
    expect(narrow).toMatch(/\.toolbarButton,\s*\.hunkToggle,\s*\.inspectorButton\s*\{[^}]*min-height:\s*40px/u);
    const timelineNarrow = mediaBlockFor(runTimelineCss, '@media (max-width: 760px)');
    expect(timelineNarrow).toMatch(/\.toolSideButton\s*\{[^}]*width:\s*40px/u);
    expect(timelineNarrow).toMatch(/\.toolSideButton\s*\{[^}]*height:\s*40px/u);
    expect(timelineNarrow).toMatch(/\.toolCard\s*\{[^}]*min-height:\s*40px/u);
  });

  it('桌面行尾次级按钮 32px 与明确 focus-visible；独立兄弟按钮不嵌套在行按钮内', () => {
    expect(blockFor(runTimelineCss, '.toolSideButton')).toMatch(/width:\s*32px/u);
    expect(blockFor(runTimelineCss, '.toolSideButton')).toMatch(/height:\s*32px/u);
    expect(blockFor(runTimelineCss, '.toolSideButton:focus-visible')).toMatch(/outline:\s*none/u);
    expect(blockFor(runTimelineCss, '.toolSideButton:focus-visible')).toMatch(/box-shadow:\s*var\(--focus-shadow\)/u);
    const inlineButtons = blockFor(inlineCss, '.toolbarButton:focus-visible,\n.hunkToggle:focus-visible,\n.inspectorButton:focus-visible');
    expect(inlineButtons).toMatch(/outline:\s*none/u);
    expect(inlineButtons).toMatch(/box-shadow:\s*var\(--focus-shadow\)/u);
    const inlineScrolls = blockFor(inlineCss, '.diffScroll:focus-visible,\n.codeView:focus-visible,\n.hitScroll:focus-visible,\n.searchScroll:focus-visible');
    expect(inlineScrolls).toMatch(/outline:\s*none/u);
    expect(inlineScrolls).toMatch(/box-shadow:\s*var\(--focus-shadow-inset\)/u);
    expect(streamSource).toContain('data-testid={`tool-inspect-${operationId}`}');
    expect(streamSource).toContain('aria-controls={inlineOpen ? detailId : undefined}');
  });

  it('思考正文 14/1.6 token、240px 内部滚动、流式光标与 reduced-motion 静止', () => {
    const body = blockFor(runTimelineCss, '.reasoningBody');
    expect(body).toMatch(/max-height:\s*240px/u);
    expect(body).toMatch(/overflow:\s*auto/u);
    expect(body).toMatch(/font-size:\s*var\(--text-body\)/u);
    expect(body).toMatch(/line-height:\s*var\(--lh-ui\)/u);
    expect(body).toMatch(/color:\s*var\(--ink-soft\)/u);
    expect(blockFor(runTimelineCss, '.reasoningBody:focus-visible')).toMatch(/outline:\s*none/u);
    expect(blockFor(runTimelineCss, '.reasoningBody:focus-visible')).toMatch(/box-shadow:\s*var\(--focus-shadow-inset\)/u);
    const cursor = blockFor(runTimelineCss, '.reasoningBodyStreaming > :last-child > :last-child::after');
    expect(cursor).toMatch(/background:\s*var\(--brand\)/u);
    expect(cursor).toMatch(/animation:\s*live-cursor/u);
    const reduced = mediaBlockFor(runTimelineCss, '@media (prefers-reduced-motion: reduce)');
    expect(reduced).toMatch(/\.reasoningBodyStreaming > :last-child > :last-child::after\s*\{[^}]*animation:\s*none/u);
    expect(reduced).toMatch(/\.reasoningBodyStreaming > :last-child > :last-child::after\s*\{[^}]*opacity:\s*\.8/u);
  });

  it('虚拟列表继续 measureElement 量测展开后行高，贴底逻辑沿用', () => {
    expect(virtualizedSource).toContain('ref={virtualizer.measureElement}');
    expect(virtualizedSource).toContain('stickToBottom');
  });
});
