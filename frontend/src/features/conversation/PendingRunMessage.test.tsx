import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import workbenchCss from '@/styles/workbench.css?raw';
import indexCss from '@/styles/index.css?raw';
import { PendingRunMessage } from './PendingRunMessage';

/** 取出选择器后紧跟的第一个 `{...}` 块，用于对样式规则做回归断言。 */
function blockFor(css: string, selector: string): string {
  const start = css.indexOf(selector);
  expect(start, `缺少选择器 ${selector}`).toBeGreaterThanOrEqual(0);
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
}

describe('PendingRunMessage', () => {
  it('展示任务、阶段文案与附件名/本地状态', () => {
    render(<PendingRunMessage task="读取附件并总结" stage="uploading-attachments" attachments={[
      { name: 'acceptance-notes.txt', status: '上传中' },
    ]} />);

    expect(screen.getByTestId('pending-run')).toBeInTheDocument();
    expect(screen.getByText('读取附件并总结')).toBeInTheDocument();
    expect(screen.getByTestId('pending-run-status')).toHaveClass('agent-live-status');
    expect(screen.getByTestId('pending-run-status')).toHaveTextContent('正在上传附件…');
    expect(screen.getByText('acceptance-notes.txt')).toBeInTheDocument();
    expect(screen.getByText('上传中')).toBeInTheDocument();
  });
});

describe('KI-UX-004 pending 对比度样式', () => {
  it('附件状态小字改用 --ink-soft，字号落在元信息档', () => {
    const block = blockFor(workbenchCss, '.wb-app .pending-attachment small');
    expect(block).toContain('color: var(--ink-soft)');
    expect(block).not.toContain('var(--muted)');
    expect(block).toContain('font-size: var(--fs-meta)');
  });

  it('pending 的 live 状态只用位移入场，不含 opacity 淡入', () => {
    const rule = blockFor(workbenchCss, '.wb-app [data-testid="pending-run"] .agent-live-status');
    expect(rule).toContain('animation: runtime-status-enter-offset');
    expect(rule).not.toContain('opacity');

    const keyframes = blockFor(workbenchCss, '@keyframes runtime-status-enter-offset');
    expect(keyframes).not.toContain('opacity');
    expect(keyframes).toContain('translateY');
  });

  it('spinner 旋转仍由 .live-status-icon svg 驱动', () => {
    expect(blockFor(indexCss, '.live-status-icon svg')).toContain('animation: runtime-spin 1.15s linear infinite');
    // 修复只改 pending 状态容器的入场动画，不给图标容器加 animation。
    expect(blockFor(workbenchCss, '.wb-app .live-status-icon')).not.toContain('animation');
  });
});
