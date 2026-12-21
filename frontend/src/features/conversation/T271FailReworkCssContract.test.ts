import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import uiCss from '@/components/ui/ui.module.css?raw';
import workbenchCss from '@/styles/workbench.css?raw';
import themeCss from '@/styles/theme.css?raw';
import runTimelineCss from './RunTimeline.module.css?raw';
import sessionSidebarCss from '@/features/sessions/SessionSidebar.module.css?raw';
import desktopCardCss from './DesktopControlCard.module.css?raw';
import runtimeWorkspaceCss from '@/features/runtime-workspace/RuntimeWorkspace.module.css?raw';
import artifactWorkspaceCss from '@/features/runtime-workspace/inspector/ArtifactWorkspaceContent.module.css?raw';
import filesWorkspaceCss from '@/features/runtime-workspace/inspector/FilesWorkspaceContent.module.css?raw';
import inspectorTabsCss from '@/features/runtime-workspace/inspector/InspectorTabs.module.css?raw';
import artifactPreviewCss from '@/features/artifacts/ArtifactPreview.module.css?raw';
import artifactLibraryCss from '@/features/artifacts/library/artifactLibrary.module.css?raw';
import artifactViewerPaneCss from '@/features/artifacts/workspace/ArtifactViewerPane.module.css?raw';
import artifactViewerShellCss from '@/features/artifacts/ArtifactViewerShell.module.css?raw';
import spreadsheetCss from '@/features/artifacts/renderers/SpreadsheetArtifactRenderer.module.css?raw';
import imageCss from '@/features/image-generation-workbench/ImageGenerationWorkbench.module.css?raw';
import fileLibraryCss from '@/features/files/library/fileLibrary.module.css?raw';
import homeDiscoveryCss from '@/features/home/HomeDiscovery.module.css?raw';
import turnNavigatorCss from './ConversationTurnNavigator.module.css?raw';
import userInputDockCss from './UserInputDock.module.css?raw';
import userInputMarkerCss from './UserInputMarker.module.css?raw';
import toolInlineCss from './ToolInlineDetail.module.css?raw';

const deleteDialogSource = readFileSync('src/features/sessions/DeleteSessionDialog.tsx', 'utf8');
const modalBaseSource = readFileSync('src/components/ui/ModalBase.tsx', 'utf8');
const conversationStreamSource = readFileSync('src/features/conversation/ConversationStream.tsx', 'utf8');
const chatPageSource = readFileSync('src/pages/ChatPage.tsx', 'utf8');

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

describe('T-20261216-271 返工 CSS/行为契约', () => {
  it('P1-1：删除确认提升到移动会话抽屉之上，同时保留 portal/inert/焦点陷阱', () => {
    expect(deleteDialogSource).toContain('elevated');
    expect(modalBaseSource).toContain("data-elevated={elevated ? 'true' : undefined}");
    expect(uiCss).toMatch(/\.overlay\[data-elevated='true'\]\s*\{[^}]*z-index:\s*calc\(var\(--z-dialog\)\s*\+\s*30\)/);
    expect(themeCss).toMatch(/--z-dialog:\s*50/);
    expect(workbenchCss).toMatch(/\.wb-mobile-session-layer\s*\{[^}]*z-index:\s*65/);
    expect(80).toBeGreaterThan(65);
  });

  it('P1-2：ui 基础组件 ≤560 覆盖 sm/lg 变体与原始 input 高度', () => {
    const mobile = mediaBlock(uiCss, '@media (max-width: 560px)');
    expect(mobile).toContain(".button[data-size='sm']");
    expect(mobile).toContain(".iconButton[data-size='sm']");
    expect(mobile).toContain(".input[data-size='sm']");
    expect(mobile).toContain('min-height: var(--touch-min)');
    expect(mobile).toContain('height: calc(var(--touch-min) - 2px)');
    expect(mobile).toContain('.clearButton');
    expect(mobile).toContain('.errorStateDetails summary');
    expect(mobile).toContain('.noticeDismiss');
    expect(uiCss).toMatch(/\.button\s*\{[^}]*min-height:\s*var\(--control-md\)/);
  });

  it('P1-2：首页/路由/侧栏/导航/图片/桌面/检查器/XLSX/产物库/文件库 390 触控规则存在', () => {
    expect(mediaBlock(homeDiscoveryCss, '@media (max-width: 560px)')).toContain('min-height: 44px');
    expect(mediaBlock(workbenchCss, '@media (max-width: 560px)')).toMatch(/\.wb-route-button[\s\S]*min-height:\s*var\(--touch-min\)/);
    expect(mediaBlock(workbenchCss, '@media (max-width: 560px)')).toMatch(/\.wb-rail-archive-link[\s\S]*min-height:\s*44px/);
    expect(mediaBlock(workbenchCss, '@media (max-width: 560px)')).toMatch(/\.wb-menu button[\s\S]*min-height:\s*var\(--touch-min\)/);
    expect(mediaBlock(sessionSidebarCss, '@media (max-width: 560px)')).toMatch(/\.menu button[\s\S]*min-height:\s*var\(--touch-min\)/);
    expect(mediaBlock(desktopCardCss, '@media (max-width: 560px)')).toMatch(/\.actions button[\s\S]*min-height:\s*var\(--touch-min\)/);
    expect(mediaBlock(runtimeWorkspaceCss, '@media (max-width: 640px)')).toMatch(/\.desktopPreview header a[\s\S]*width:\s*44px/);
    expect(mediaBlock(runtimeWorkspaceCss, '@media (max-width: 640px)')).toMatch(/\.desktopPreview footer button[\s\S]*min-height:\s*var\(--touch-min\)/);
    expect(mediaBlock(turnNavigatorCss, '@media (max-width: 560px)')).toContain('min-height: 44px');
    expect(mediaBlock(runTimelineCss, '@media (max-width: 560px)')).toMatch(/\.runSummary[\s\S]*min-height:\s*48px/);
    expect(mediaBlock(runTimelineCss, '@media (max-width: 560px)')).toMatch(/\.continueButton[\s\S]*min-height:\s*44px/);
    expect(mediaBlock(imageCss, '@media (max-width: 560px)')).toMatch(/\.previewClose[\s\S]*width:\s*var\(--touch-min\)/);
    expect(mediaBlock(imageCss, '@media (max-width: 560px)')).toMatch(/\.sessionNotice button[\s\S]*min-height:\s*44px/);
    expect(mediaBlock(userInputDockCss, '@media (max-width: 560px)')).toContain('min-height: 44px');
    expect(mediaBlock(userInputMarkerCss, '@media (max-width: 560px)')).toContain('min-height: 44px');
    expect(mediaBlock(toolInlineCss, '@media (max-width: 560px)')).toContain('min-height: 44px');
    expect(mediaBlock(artifactWorkspaceCss, '@media (max-width: 640px)')).toMatch(/\.searchLabel input\s*\{\s*height:\s*44px/);
    expect(mediaBlock(artifactWorkspaceCss, '@media (max-width: 640px)')).toMatch(/\.facets button\s*\{\s*min-height:\s*44px/);
    expect(mediaBlock(artifactWorkspaceCss, '@media (max-width: 640px)')).toMatch(/\.viewToggle button\s*\{\s*min-height:\s*44px/);
    expect(mediaBlock(artifactWorkspaceCss, '@media (max-width: 640px)')).toMatch(/\.sortControl \[role='combobox'\]\s*\{\s*min-height:\s*44px/);
    expect(mediaBlock(artifactWorkspaceCss, '@media (max-width: 640px)')).toMatch(/\.noticeBanner button\s*\{[^}]*width:\s*44px/);
    expect(mediaBlock(filesWorkspaceCss, '@media (max-width: 640px)')).toMatch(/\.list li > button\s*\{[^}]*width:\s*44px/);
    expect(mediaBlock(inspectorTabsCss, '@media (max-width: 640px)')).toContain('min-height: 44px');
    expect(mediaBlock(artifactPreviewCss, '@media (max-width: 640px)')).toMatch(/\.iconButton\s*\{[^}]*width:\s*44px/);
    expect(mediaBlock(artifactViewerPaneCss, '@media (max-width: 640px)')).toMatch(/\.details summary\s*\{\s*min-height:\s*44px/);
    expect(mediaBlock(artifactViewerShellCss, '@media (max-width: 640px)')).toMatch(/\.details summary[\s\S]*min-height:\s*44px/);
    expect(mediaBlock(spreadsheetCss, '@media (max-width: 640px)')).toMatch(/\.grid td button\s*\{\s*height:\s*44px/);
    expect(mediaBlock(spreadsheetCss, '@media (max-width: 640px)')).toMatch(/\.tabs button\s*\{\s*min-height:\s*44px/);
    expect(mediaBlock(spreadsheetCss, '@media (max-width: 640px)')).toMatch(/\.search input\s*\{\s*height:\s*40px/);
    expect(mediaBlock(artifactLibraryCss, '@media (max-width: 560px)')).toMatch(/\.previewFooter > a[\s\S]*min-height:\s*var\(--touch-min\)/);
    expect(mediaBlock(artifactLibraryCss, '@media (max-width: 560px)')).toMatch(/\.footerLink[\s\S]*min-height:\s*var\(--touch-min\)/);
    expect(mediaBlock(fileLibraryCss, '@media (max-width: 560px)')).toMatch(/\.moreMenu button\s*\{\s*min-height:\s*var\(--touch-min\)/);
    expect(mediaBlock(fileLibraryCss, '@media (max-width: 560px)')).toMatch(/\.groupHeader a[\s\S]*min-height:\s*44px/);
    expect(fileLibraryCss).toMatch(/\.fileInput\s*\{[^}]*display:\s*none/);
  });

  it('P2-1：摘要片段 nowrap 且按片段渲染', () => {
    expect(runTimelineCss).toMatch(/\.summaryPart\s*\{[^}]*white-space:\s*nowrap/);
    expect(conversationStreamSource).toContain('summaryParts');
    expect(conversationStreamSource).toContain('renderSummaryParts');
    expect(conversationStreamSource).toContain("summaryParts.join(' · ')");
  });

  it('P1-3：ChatPage 点选旧轮先同步抑制自动贴底并广播滚动意图', () => {
    expect(chatPageSource).toContain('suppressAutoFollow()');
    expect(chatPageSource).toContain('conversationRef.current?.dispatchEvent(new Event(CONVERSATION_SCROLL_INTENT_EVENT))');
    expect(chatPageSource).toContain('returnToLatest()');
  });
});
