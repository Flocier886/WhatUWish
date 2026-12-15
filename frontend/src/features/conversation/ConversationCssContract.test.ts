import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import surfaceCss from './ConversationSurface.module.css?raw';
import desktopCss from './DesktopControlCard.module.css?raw';
import runTimelineCss from './RunTimeline.module.css?raw';
import indexCss from '@/styles/index.css?raw';
import workbenchCss from '@/styles/workbench.css?raw';

const conversationSource = readFileSync('src/features/conversation/ConversationStream.tsx', 'utf8');
const pendingSource = readFileSync('src/features/conversation/PendingRunMessage.tsx', 'utf8');
const desktopSource = readFileSync('src/features/conversation/DesktopControlCard.tsx', 'utf8');
const taskComposerSource = readFileSync('src/features/agents/TaskComposer.tsx', 'utf8');
const layoutSource = readFileSync('src/components/layout/WorkbenchLayout.tsx', 'utf8');

function blockFor(css: string, selector: string): string {
  const lines = css.split('\n');
  const lineIndex = lines.findIndex((line) => line.trim().startsWith(selector));
  expect(lineIndex, `缺少选择器 ${selector}`).toBeGreaterThanOrEqual(0);
  const start = lines.slice(lineIndex).join('\n');
  const open = start.indexOf('{');
  const close = start.indexOf('}', open);
  return start.slice(open + 1, close);
}

function wbAppSelectors(css: string): string[] {
  return css.match(/\.wb-app\b/g) ?? [];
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

describe('T-48 S4 会话 CSS 单一来源', () => {
  it('index.css 删除 conversation/Composer/account 旧定义', () => {
    const removedSelectors = [
      '.conversation-run', '.conversation-message', '.conversation-avatar', '.conversation-user',
      '.conversation-agent', '.conversation-welcome', '.conversation-stream', '.conversation-scroll',
      '.conversation-earlier', '.conversation-input-files', '.conversation-input-image',
      '.message-bubble', '.agent-avatar', '.user-avatar', '.agent-message-content',
      '.agent-live-status', '.live-status-icon', '.live-status-dots', '.suggestion-grid', '.welcome-mark',
      '.composer-tool-chip', '.composer-hint', '.field-error', '.browser-control', '.browser-reset',
      '.agent-picker', '.agent-picker-trigger', '.agent-picker-menu', '.agent-picker-option',
      '.agent-option-mark', '.agent-option-copy', '.agent-option-check', '.composer-files-panel',
      '.composer-existing-file', '.composer-file-name', '.composer-files-heading', '.composer-files-empty',
      '.desktop-control-card', '.desktop-control-card-heading', '.desktop-control-card-actions',
      '.auth-screen', '.auth-aside', '.auth-card', '.auth-tabs', '.auth-tab', '.auth-form', '.auth-field',
      '.auth-error', '.auth-submit', '.auth-hint', '.auth-loading', '.mobile-session-backdrop',
      '.mobile-session-layer', '.sheet-dismiss', '.return-latest-button', '.chat-composer-shell',
      '.answer-actions', '.eyebrow',
    ];
    for (const selector of removedSelectors) {
      expect(indexCss, `index.css 不应再定义 ${selector}`).not.toContain(selector);
    }
  });

  it('workbench.css 的 .wb-app 仅保留 ≤5 条主题根/布局规则，且不覆盖会话/Composer', () => {
    const selectors = wbAppSelectors(workbenchCss);
    expect(selectors.length).toBeLessThanOrEqual(5);
    expect(workbenchCss).not.toMatch(/\.wb-app\s+(\.conversation-|\.message-bubble|\.agent-|\.live-status|\.pending-|\.wb-composer|\.composer-|\.wb-agent-|\.auth-|\.desktop-control-card|\.wb-conversation-)/);
    expect(workbenchCss).not.toMatch(/\.wb-app\s+\[data-testid=/);
    expect(blockFor(workbenchCss, '.wb-app {')).toContain('--shell-inspector-width: var(--inspector-width)');
  });

  it('会话消息/待启动由 ConversationSurface.module.css 单一定义头像 28 与气泡 10/14', () => {
    expect(blockFor(surfaceCss, '.avatar {')).toContain('width: 28px;');
    expect(blockFor(surfaceCss, '.avatar {')).toContain('height: 28px;');
    expect(blockFor(surfaceCss, '.avatar {')).toContain('flex: 0 0 28px;');
    expect(blockFor(surfaceCss, '.bubble {')).toContain('padding: 10px 14px;');
    expect(surfaceCss).not.toContain('.wb-app');
    expect(surfaceCss).not.toContain('font-size: 34px');
    expect(workbenchCss).not.toContain('.conversation-avatar');
    expect(workbenchCss).not.toContain('.message-bubble');
    expect(indexCss).not.toContain('.conversation-avatar');
    expect(indexCss).not.toContain('.message-bubble');
  });

  it('状态条只在 ConversationSurface.module.css 定义，且位移入场无 opacity', () => {
    const statusBlock = blockFor(surfaceCss, '.liveStatus {');
    expect(statusBlock).toContain('background: var(--brand-blue-soft)');
    expect(statusBlock).toContain('color: var(--brand-blue)');
    expect(statusBlock).toContain('animation: runtimeStatusEnterOffset');
    expect(statusBlock).not.toContain('opacity');
    expect(blockFor(surfaceCss, '@keyframes runtimeStatusEnterOffset')).not.toContain('opacity');
    expect(surfaceCss).toContain('@keyframes runtimeSpin');
    expect(indexCss).not.toContain('.live-status-');
    expect(workbenchCss).not.toContain('.live-status-');
    expect(runTimelineCss).not.toContain('.liveStatus');
    expect(runTimelineCss).not.toContain('.avatar');
    expect(runTimelineCss).not.toContain('.bubble');
  });

  it('会话组件使用模块类/Pending 显式模块类，无旧全局样式依赖', () => {
    expect(conversationSource).toContain("import surface from './ConversationSurface.module.css'");
    expect(conversationSource).toContain('surface.run');
    expect(conversationSource).toContain('surface.avatar');
    expect(conversationSource).toContain('surface.bubble');
    expect(conversationSource).toContain('surface.agentContent');
    expect(conversationSource).toContain('wb-conversation-welcome');
    expect(conversationSource).not.toContain('message-bubble');
    expect(conversationSource).not.toContain('conversation-avatar');
    expect(pendingSource).toContain("import surface from './ConversationSurface.module.css'");
    expect(pendingSource).toContain('surface.liveStatus');
    expect(pendingSource).not.toContain('live-status-icon');
    expect(pendingSource).not.toContain('live-status-dots');
    expect(pendingSource).not.toContain('pending-attachment');
    expect(desktopSource).toContain("import styles from './DesktopControlCard.module.css'");
    expect(desktopSource).not.toContain('desktop-control-card');
  });

  it('Composer 私有类改显式 wb-* 并迁入 workbench.css，共享 BrowserControls 类保留单源', () => {
    for (const cls of ['wb-agent-picker', 'wb-agent-picker-trigger', 'wb-agent-picker-menu', 'wb-agent-picker-option', 'wb-agent-option-mark', 'wb-composer-files-panel', 'wb-composer-files-heading', 'wb-composer-files-empty']) {
      expect(workbenchCss).toContain(`.${cls}`);
      expect(taskComposerSource).toContain(cls);
      expect(indexCss).not.toContain(`.${cls}`);
    }
    expect(indexCss).not.toContain('.agent-picker');
    expect(indexCss).not.toContain('.composer-files');
    expect(indexCss).not.toContain('.wb-composer .agent-picker-trigger');
    expect(workbenchCss).not.toMatch(/\.agent-picker-trigger\b/);
    expect(workbenchCss).not.toContain('.wb-composer .agent-picker-trigger');
    expect(workbenchCss).toContain(".wb-composer .wb-agent-picker-trigger[data-variant='ghost']");
    expect(workbenchCss).toContain('.composer-tool-chip');
    expect(workbenchCss).toContain('.browser-control');
    expect(workbenchCss).toContain('.field-error');
    expect(workbenchCss).toContain('.composer-hint');
    expect(indexCss).not.toContain('.composer-tool-chip');
    expect(indexCss).not.toContain('.browser-control');
    expect(indexCss).not.toContain('.composer-hint');
    expect(indexCss).not.toContain('.field-error');
  });

  it('T-229：.field-error 在工具面板浏览器控件中仍为红色，普通提示保持 muted', () => {
    expect(blockFor(workbenchCss, '.wb-tools-panel .browser-control small {')).toContain('color: var(--muted);');
    expect(blockFor(workbenchCss, '.wb-tools-panel .browser-control small.field-error {')).toContain('color: var(--red);');
    expect(workbenchCss).toContain('.field-error {');
    expect(blockFor(workbenchCss, '.field-error {')).toContain('color: var(--red);');
  });

  it('T-229：移动端触控目标规则覆盖 Composer/topbar/tools/抽屉/welcome，使用 --touch-min', () => {
    const mobile = mediaBlockFor(workbenchCss, '@media (max-width: 560px)');
    const selectors = [
      ".wb-topbar .wb-mobile-nav[data-size='sm']",
      ".wb-topbar .wb-top-actions button[data-size='sm']",
      ".wb-mobile-session-layer .wb-sheet-dismiss[data-size='sm']",
      "[aria-label='更多操作'][data-size='sm']",
      '.wb-topbar .wb-capability-menu > button',
      '.wb-composer-tools .wb-composer-capability > button',
      '.wb-composer .wb-agent-picker-trigger',
      '.wb-tools-panel .composer-tool-chip',
      ".wb-mobile-session-layer input[type='search']",
      ".wb-mobile-session-layer button[aria-label='会话操作']",
    ];
    for (const selector of selectors) {
      expect(mobile, `缺少 390 触控规则 ${selector}`).toContain(selector);
    }
    expect(mobile).toMatch(/\.wb-command-trigger \{[^}]*width: var\(--touch-min\)/);
    expect(mobile).toMatch(/\.wb-command-trigger \{[^}]*height: var\(--touch-min\)/);
    expect(mobile).toMatch(/\.wb-tools-panel \.composer-tool-chip,[\s\S]*?height: var\(--touch-min\)/);
    expect(mobile).toMatch(/\.wb-mobile-session-layer input\[type='search'\] \{[^}]*height: var\(--touch-min\)/);
    expect(mobile).toMatch(/\.wb-mobile-session-layer button\[aria-label='会话操作'\] \{[^}]*width: var\(--touch-min\)/);
    const welcomeMobile = mediaBlockFor(surfaceCss, '@media (max-width: 760px)');
    expect(welcomeMobile).toMatch(/\.suggestionGrid button \{[^}]*min-height: var\(--touch-min\)/);
  });

  it('account 样式迁入 workbench.css 且不依赖 .wb-app；移动抽屉改 wb-* 类', () => {
    expect(workbenchCss).toContain('.auth-screen');
    expect(workbenchCss).toContain('.auth-card');
    expect(workbenchCss).toContain('@media (max-width: 900px)');
    expect(workbenchCss).not.toMatch(/\.wb-app[^{]*\.auth-/);
    expect(workbenchCss).toContain('.wb-mobile-session-backdrop');
    expect(workbenchCss).toContain('.wb-mobile-session-layer');
    expect(workbenchCss).toContain('.wb-sheet-dismiss');
    expect(layoutSource).toContain('wb-mobile-session-backdrop');
    expect(layoutSource).toContain('wb-mobile-session-layer');
    expect(layoutSource).toContain('wb-sheet-dismiss');
    expect(layoutSource).not.toMatch(/(^|["' ])mobile-session-layer/);
    expect(indexCss).not.toContain('.mobile-session-');
    expect(desktopCss).toContain('.card');
  });
});
