import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import surface from './ConversationSurface.module.css';
import surfaceCss from './ConversationSurface.module.css?raw';
import workbenchCss from '@/styles/workbench.css?raw';
import indexCss from '@/styles/index.css?raw';
import { PendingRunMessage } from './PendingRunMessage';

/** 取出选择器后紧跟的第一个 `{...}` 块，用于对样式规则做回归断言。 */
function blockFor(css: string, selector: string): string {
  const lines = css.split('\n');
  const lineIndex = lines.findIndex((line) => line.trim().startsWith(selector));
  expect(lineIndex, `缺少选择器 ${selector}`).toBeGreaterThanOrEqual(0);
  const start = lines.slice(lineIndex).join('\n');
  const open = start.indexOf('{');
  const close = start.indexOf('}', open);
  return start.slice(open + 1, close);
}

describe('PendingRunMessage', () => {
  it('展示任务、阶段文案与附件名/本地状态', () => {
    render(<PendingRunMessage task="读取附件并总结" stage="uploading-attachments" attachments={[
      { name: 'acceptance-notes.txt', status: '上传中' },
    ]} />);

    expect(screen.getByTestId('pending-run')).toBeInTheDocument();
    expect(screen.getByTestId('pending-run')).toHaveClass(surface.run, 'conversation-run');
    expect(screen.getByText('读取附件并总结')).toBeInTheDocument();
    const status = screen.getByTestId('pending-run-status');
    expect(status).toHaveClass(surface.liveStatus);
    // 兼容 hook：现有 e2e / a11y baseline 仍按此名定位；样式只由 module 提供。
    expect(status).toHaveClass('agent-live-status');
    expect(status).toHaveAttribute('data-state', 'pending');
    expect(status).toHaveTextContent('正在上传附件…');
    expect(status.querySelector(`.${surface.liveStatusIcon}`)).not.toBeNull();
    expect(status.querySelector(`.${surface.liveStatusDots}`)).not.toBeNull();
    expect(screen.getByText('acceptance-notes.txt')).toBeInTheDocument();
    expect(screen.getByText('上传中')).toBeInTheDocument();
  });
});

describe('KI-UX-004 pending 对比度样式（单一来源 module）', () => {
  it('附件状态小字改用 --ink-soft，字号落在元信息档', () => {
    const block = blockFor(surfaceCss, '.pendingAttachment small');
    expect(block).toContain('color: var(--ink-soft)');
    expect(block).not.toContain('var(--muted)');
    expect(block).toContain('font-size: var(--fs-meta)');
  });

  it('pending 的 live 状态只用位移入场，不含 opacity 淡入', () => {
    const rule = blockFor(surfaceCss, '.liveStatus {');
    expect(rule).toContain('animation: runtimeStatusEnterOffset');
    expect(rule).not.toContain('opacity');

    const keyframes = blockFor(surfaceCss, '@keyframes runtimeStatusEnterOffset');
    expect(keyframes).not.toContain('opacity');
    expect(keyframes).toContain('translateY');
  });

  it('spinner 旋转由 module 的 liveStatusIcon svg 驱动，旧 index 定义已删除', () => {
    expect(blockFor(surfaceCss, '.liveStatusIcon svg')).toContain('animation: runtimeSpin 1.15s linear infinite');
    expect(surfaceCss).not.toContain('.wb-app');
    expect(indexCss).not.toContain('.live-status-icon');
    expect(indexCss).not.toContain('.agent-live-status');
    expect(workbenchCss).not.toContain('.live-status-icon');
    expect(workbenchCss).not.toContain('.agent-live-status');
  });
});
