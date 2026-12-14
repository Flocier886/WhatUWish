import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PromptContextChips } from './PromptContextChips';
import type { CodeCommentAttachment } from './codeCommentContext';

function codeComment(id: string, startLine: number): CodeCommentAttachment {
  return {
    id, sourcePath: 'src/demo.ts', sourceTitle: 'demo.ts',
    startLine, endLine: startLine, selectedText: `const line${startLine} = ${startLine};`,
    comment: `评论 ${startLine}`, inComposer: true,
  };
}

function ChipsHarness({ initial }: { initial: CodeCommentAttachment[] }) {
  const [comments, setComments] = useState(initial);
  return <>
    <PromptContextChips codeComments={comments}
      onRemoveCodeComment={(id) => setComments((current) => current.filter((item) => item.id !== id))} />
    <textarea id="task-input" aria-label="消息" />
  </>;
}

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

  it('混合上下文：容器 aria-label 为“输入框上下文”，code chip 显示文件名/行范围/摘要与完整 title', () => {
    const longComment = '这里要做空数组保护。'.repeat(12);
    render(<PromptContextChips
      selections={[{ id: 's-1', text: '对话片段', sourceLabel: '第 1 轮 · 助手回答' }]}
      codeComments={[{
        id: 'c-1', sourcePath: 'src/demo.ts', sourceTitle: 'demo.ts',
        startLine: 21, endLine: 24, selectedText: 'export function run() {}\nreturn;', comment: longComment,
        inComposer: true,
      }]} onRemoveCodeComment={vi.fn()} />);

    expect(screen.getByRole('group', { name: '输入框上下文' })).toBeInTheDocument();
    expect(screen.getByText('demo.ts · 第 21–24 行')).toBeInTheDocument();
    const excerpt = screen.getByText(/这里要做空数组保护/);
    expect(excerpt.textContent?.endsWith('…')).toBe(true);
    expect(excerpt.closest('[title]')?.getAttribute('title'))
      .toBe(`${longComment}\n\n选中的代码：\nexport function run() {}\nreturn;`);
    expect(screen.getByRole('button', { name: '移除代码评论：demo.ts 第 21–24 行' })).toBeInTheDocument();
  });

  it('单行代码评论显示“第 12 行”，键盘 Enter 删除并回调', async () => {
    const onRemove = vi.fn();
    render(<PromptContextChips codeComments={[{
      id: 'c-1', sourcePath: 'src/demo.ts', sourceTitle: 'demo.ts',
      startLine: 12, endLine: 12, selectedText: 'const a = 1;', comment: '改成 const', inComposer: true,
    }]} onRemoveCodeComment={onRemove} />);

    expect(screen.getByText('demo.ts · 第 12 行')).toBeInTheDocument();
    const remove = screen.getByRole('button', { name: '移除代码评论：demo.ts 第 12 行' });
    remove.focus();
    expect(remove).toHaveFocus();
    await userEvent.setup().keyboard('{Enter}');
    expect(onRemove).toHaveBeenCalledWith('c-1');
  });

  it('W5-P2-2 键盘移除代码评论：播报保留说明，焦点到下一 chip，最后回输入框', async () => {
    const user = userEvent.setup();
    render(<ChipsHarness initial={[codeComment('c-1', 12), codeComment('c-2', 20)]} />);

    const first = screen.getByRole('button', { name: '移除代码评论：demo.ts 第 12 行' });
    first.focus();
    await user.keyboard('{Enter}');

    expect(screen.getByRole('status')).toHaveTextContent('已从输入框移除代码评论，评论仍保留在代码中。');
    const second = screen.getByRole('button', { name: '移除代码评论：demo.ts 第 20 行' });
    expect(second).toHaveFocus();

    await user.keyboard('{Enter}');
    expect(screen.queryByRole('button', { name: /移除代码评论/ })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '消息' })).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('已从输入框移除代码评论，评论仍保留在代码中。');
  });
});
