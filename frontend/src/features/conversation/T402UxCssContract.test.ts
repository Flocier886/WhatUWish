import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import runTimelineCss from './RunTimeline.module.css?raw';
import turnActionCss from './TurnActionBar.module.css?raw';
import workbenchCss from '@/styles/workbench.css?raw';
import libraryHeaderCss from '@/components/layout/LibraryHeader.module.css?raw';
import artifactViewerPaneCss from '@/features/artifacts/workspace/ArtifactViewerPane.module.css?raw';

const workbenchLayoutSource = readFileSync('src/components/layout/WorkbenchLayout.tsx', 'utf8');

function mediaBlock(css: string, marker: string): string {
  const start = css.lastIndexOf(marker);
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

describe('T-20261217-402 UX 390 降噪与工具详情可读性', () => {
  it('C1：≤640 工具详情允许两行折行，仍保留 13px 层级', () => {
    const narrow = mediaBlock(runTimelineCss, '@media (max-width: 640px)');
    expect(narrow).toMatch(/\.toolDetail\s*\{[^}]*white-space:\s*normal/u);
    expect(narrow).toMatch(/\.toolDetail\s*\{[^}]*line-clamp:\s*2/u);
    expect(narrow).toMatch(/\.toolDetail\s*\{[^}]*overflow-wrap:\s*anywhere/u);
    const base = runTimelineCss.slice(runTimelineCss.indexOf('.toolDetail {'));
    expect(base.slice(0, base.indexOf('}'))).toContain('font-size: var(--text-sm)');
  });

  it('C5：≤560 “回到最新”与“最后一轮操作”降低视觉存在感但保留触控尺寸', () => {
    const mobile = mediaBlock(workbenchCss, '@media (max-width: 560px)');
    expect(mobile).toMatch(/\.chat-composer-shell > \.return-latest-button\[data-variant='secondary'\]\s*\{[^}]*border-color:\s*transparent/u);
    expect(mobile).toMatch(/\.chat-composer-shell > \.return-latest-button\[data-variant='secondary'\]\s*\{[^}]*background:\s*transparent/u);
    const actionMobile = mediaBlock(turnActionCss, '@media (max-width: 560px)');
    expect(actionMobile).toMatch(/\.trigger\s*\{[^}]*border-color:\s*transparent/u);
    expect(actionMobile).toMatch(/\.trigger\s*\{[^}]*background:\s*transparent/u);
    expect(mediaBlock(turnActionCss, '@media (max-width: 760px)')).toMatch(/\.trigger\s*\{[^}]*min-height:\s*44px/u);
    // 源码确认“回到最新”仅在上翻/未读状态出现，不是常驻控件。
    const chatPage = readFileSync('src/pages/ChatPage.tsx', 'utf8');
    expect(chatPage).toContain('{hasUnreadOutput && <Button size="sm" variant="secondary" className="return-latest-button"');
  });

  it('P3：顶栏“能力”隐藏，只保留输入区能力入口，避免重复；页头标题带省略号与完整标题提示', () => {
    expect(workbenchCss).toMatch(/\.wb-topbar \.wb-capability-menu\s*\{[^}]*display:\s*none;/u);
    expect(workbenchCss).toMatch(/\.wb-title-text\s*\{[^}]*text-overflow:\s*ellipsis;/su);
    expect(workbenchLayoutSource).toContain('className="wb-title-text" title={title}');
  });

  it('P3：390 文件库标题与“全部下载”同排，说明占整行；查看器文档头按 B 单行，窄屏隐藏翻页索引', () => {
    const headerMobile = mediaBlock(libraryHeaderCss, '@media (max-width: 560px)');
    expect(headerMobile).toMatch(/\.header\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto;/u);
    expect(headerMobile).toMatch(/\.heading\s*\{[^}]*display:\s*contents;/u);
    expect(headerMobile).toMatch(/\.actions\s*\{[^}]*grid-row:\s*1;/u);
    expect(headerMobile).toMatch(/\.heading p\s*\{[^}]*grid-column:\s*1 \/ -1;/u);

    const viewerMobile = mediaBlock(artifactViewerPaneCss, '@media (max-width: 640px)');
    expect(viewerMobile).toMatch(/\.header\s*\{[^}]*flex-wrap:\s*nowrap;/u);
    expect(viewerMobile).toMatch(/\.pageNav\s*\{\s*display:\s*none;/u);
    expect(viewerMobile).toMatch(/\.actions\s*\{[^}]*justify-content:\s*flex-end;/u);
  });
});
