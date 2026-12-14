import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PromptContextChips } from './PromptContextChips';

describe('PromptContextChips', () => {
  it('显示来源与截断引文，完整引文保留在 title', () => {
    const longText = '这是一段很长的回答内容。'.repeat(10);
    render(<PromptContextChips selections={[
      { id: 's-1', text: longText, sourceLabel: '第 2 轮 · 助手回答' },
    ]} />);

    expect(screen.getByRole('group', { name: '引用的对话片段' })).toBeInTheDocument();
    expect(screen.getByText('第 2 轮 · 助手回答')).toBeInTheDocument();
    const excerpt = screen.getByText(/这是一段很长的回答内容/);
    expect(excerpt.textContent?.endsWith('…')).toBe(true);
    expect(excerpt.closest('[title]')?.getAttribute('title')).toBe(`第 2 轮 · 助手回答\n${longText}`);
  });

  it('删除按钮可键盘聚焦并用 Enter 移除', async () => {
    const onRemove = vi.fn();
    render(<PromptContextChips selections={[
      { id: 's-1', text: '待移除的引用', sourceLabel: '助手回答' },
    ]} onRemove={onRemove} />);

    const remove = screen.getByRole('button', { name: /移除引用/ });
    remove.focus();
    expect(remove).toHaveFocus();
    await userEvent.setup().keyboard('{Enter}');
    expect(onRemove).toHaveBeenCalledWith('s-1');
  });

  it('没有引用时不渲染 chip 行', () => {
    const { container } = render(<PromptContextChips selections={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
