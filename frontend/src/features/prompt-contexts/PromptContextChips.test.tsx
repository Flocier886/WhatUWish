import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PromptContextChips } from './PromptContextChips';
import type { CodeCommentAttachment } from './codeCommentContext';
import type { WebElementAttachment } from './webElementContext';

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

function webElement(id: string): WebElementAttachment {
  return {
    id,
    pageUrl: 'https://shop.example.com/autumn',
    pageTitle: '纸白咖啡',
    tagName: 'button',
    accessibleName: '加入购物车',
    selector: `#buy-${id}`,
    text: '加入购物车',
    sourceFrameLabel: '主页面',
    inComposer: true,
    capturedAt: 1,
  };
}

function WebChipsHarness({ initial }: { initial: WebElementAttachment[] }) {
  const [elements, setElements] = useState(initial);
  return <>
    <PromptContextChips selections={[{ id: 's-1', text: '对话选段' }]} webElements={elements}
      onRemoveWebElement={(id) => setElements((current) => current.filter((item) => item.id !== id))} />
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

  it('T-193 仅网页元素：组名“引用的网页元素”，chip 显示 tag·名称/框架·selector 与完整 title', () => {
    render(<PromptContextChips webElements={[webElement('w-1')]} onRemoveWebElement={vi.fn()} />);

    expect(screen.getByRole('group', { name: '引用的网页元素' })).toBeInTheDocument();
    expect(screen.getByText('button · 加入购物车')).toBeInTheDocument();
    expect(screen.getByText('主页面 · #buy-w-1')).toBeInTheDocument();
    const chip = screen.getByText('button · 加入购物车').closest('[title]');
    expect(chip?.getAttribute('title')).toBe('纸白咖啡\n#buy-w-1\n加入购物车');
    expect(screen.getByRole('button', { name: '移除网页元素：button · 加入购物车' })).toBeInTheDocument();
  });

  it('T-193 混合上下文：组名为“输入框上下文”，网页元素 chip 删除后焦点归还下一 chip/输入框', async () => {
    const user = userEvent.setup();
    render(<WebChipsHarness initial={[webElement('w-1'), webElement('w-2')]} />);

    expect(screen.getByRole('group', { name: '输入框上下文' })).toBeInTheDocument();
    const first = screen.getAllByRole('button', { name: '移除网页元素：button · 加入购物车' })[0]!;
    first.focus();
    await user.keyboard('{Enter}');

    expect(screen.getByRole('status')).toHaveTextContent('已从输入框移除网页元素。');
    expect(screen.queryByText('主页面 · #buy-w-1')).not.toBeInTheDocument();

    await user.keyboard('{Enter}');
    expect(screen.queryByRole('button', { name: /移除网页元素/ })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '消息' })).toHaveFocus();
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

describe('T-198 网页元素 chip 详情', () => {
  it('点击 chip 打开详情面板并同步聚焦；Esc 关闭并归还输入框焦点', async () => {
    const user = userEvent.setup();
    render(<WebChipsHarness initial={[webElement('w-1')]} />);

    await user.click(screen.getByRole('button', { name: /^button · 加入购物车/u }));
    const detail = screen.getByTestId('web-element-chip-detail');
    expect(detail).toHaveAttribute('role', 'region');
    expect(detail).toHaveAccessibleName('网页元素详情');
    expect(detail).toHaveFocus();
    expect(detail).toHaveTextContent('标签');
    expect(detail).toHaveTextContent('角色');
    expect(detail).toHaveTextContent('#buy-w-1');
    expect(detail).toHaveTextContent('主页面');
    expect(detail).toHaveTextContent('加入购物车');

    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('web-element-chip-detail')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '消息' })).toHaveFocus();
  });

  it('详情内移除元素：回调删除、播报 live、关闭面板并归还输入框焦点', async () => {
    const user = userEvent.setup();
    render(<WebChipsHarness initial={[webElement('w-1'), webElement('w-2')]} />);

    await user.click(screen.getAllByRole('button', { name: /^button · 加入购物车/u })[0]!);
    await user.click(screen.getByRole('button', { name: '移除元素' }));

    expect(screen.getByRole('status')).toHaveTextContent('已移除网页元素：button · 加入购物车。');
    expect(screen.queryByTestId('web-element-chip-detail')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^button · 加入购物车/u })).toHaveLength(1);
    expect(screen.getByRole('textbox', { name: '消息' })).toHaveFocus();
  });

  it('关闭按钮关闭详情并归还输入框焦点；元素被外部移除时详情自动收起', async () => {
    const user = userEvent.setup();
    render(<WebChipsHarness initial={[webElement('w-1')]} />);

    await user.click(screen.getByRole('button', { name: /^button · 加入购物车/u }));
    await user.click(screen.getByRole('button', { name: '关闭网页元素详情' }));
    expect(screen.queryByTestId('web-element-chip-detail')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '消息' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: /^button · 加入购物车/u }));
    expect(screen.getByTestId('web-element-chip-detail')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '移除网页元素：button · 加入购物车' }));
    expect(screen.queryByTestId('web-element-chip-detail')).not.toBeInTheDocument();
  });
});

describe('T-20261215-221 D1/D5 详情面板修正', () => {
  it('D1：详情打开时 Esc 在 window capture 拦截，只关详情并回输入框；不触发 document capture 的检查器关闭监听（反例：详情关闭后才触发）', async () => {
    const user = userEvent.setup();
    const inspectorEscape = vi.fn();
    document.addEventListener('keydown', inspectorEscape, true);
    try {
      render(<WebChipsHarness initial={[webElement('w-1')]} />);
      await user.click(screen.getByRole('button', { name: /^button · 加入购物车/u }));
      const detail = screen.getByTestId('web-element-chip-detail');
      expect(detail).toHaveFocus();

      await user.keyboard('{Escape}');
      expect(screen.queryByTestId('web-element-chip-detail')).not.toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: '消息' })).toHaveFocus();
      // 正例：详情打开时 document capture（Radix Dialog）不得收到 Esc，检查器/URL 不会被关闭。
      expect(inspectorEscape).not.toHaveBeenCalled();

      // 反例对照：详情已关闭后 Esc 正常落到 document capture 监听，不被详情守卫吞掉。
      await user.keyboard('{Escape}');
      expect(inspectorEscape).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener('keydown', inspectorEscape, true);
    }
  });

  it('D1：关闭按钮路径不触发检查器监听并归还焦点；IME 组合中的 Esc 不关闭详情', async () => {
    const user = userEvent.setup();
    const inspectorEscape = vi.fn();
    document.addEventListener('keydown', inspectorEscape, true);
    try {
      render(<WebChipsHarness initial={[webElement('w-1')]} />);
      await user.click(screen.getByRole('button', { name: /^button · 加入购物车/u }));
      fireEvent.keyDown(screen.getByTestId('web-element-chip-detail'), { key: 'Escape', isComposing: true });
      expect(screen.getByTestId('web-element-chip-detail')).toBeInTheDocument();
      inspectorEscape.mockClear();

      await user.click(screen.getByRole('button', { name: '关闭网页元素详情' }));
      expect(screen.queryByTestId('web-element-chip-detail')).not.toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: '消息' })).toHaveFocus();
      expect(inspectorEscape).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener('keydown', inspectorEscape, true);
    }
  });

  it('D5：详情“页面”显示可读 pageTitle，而不是 about:srcdoc；无标题时回退可读值', async () => {
    const user = userEvent.setup();
    const titled: WebElementAttachment = {
      ...webElement('w-title'),
      pageTitle: '纸白咖啡 · 秋日上新',
      pageUrl: 'about:srcdoc',
    };
    render(<WebChipsHarness initial={[titled]} />);
    await user.click(screen.getByRole('button', { name: /^button · 加入购物车/u }));
    const detail = screen.getByTestId('web-element-chip-detail');
    expect(detail).toHaveTextContent('页面');
    expect(detail).toHaveTextContent('纸白咖啡 · 秋日上新');
    const pageField = screen.getByText('页面').closest('div');
    expect(pageField).toHaveTextContent('纸白咖啡 · 秋日上新');
    expect(pageField).not.toHaveTextContent('about:srcdoc');
    expect(detail.textContent).not.toContain('about:srcdoc');
  });

  it('D5：无标题且 pageUrl=about:srcdoc 时页面字段回退“当前页面”，不展示技术值', async () => {
    const user = userEvent.setup();
    const untitled: WebElementAttachment = {
      ...webElement('w-untitled'),
      pageTitle: '',
      pageUrl: 'about:srcdoc',
    };
    render(<WebChipsHarness initial={[untitled]} />);
    await user.click(screen.getByRole('button', { name: /^button · 加入购物车/u }));
    const pageField = screen.getByText('页面').closest('div');
    expect(pageField).toHaveTextContent('当前页面');
    expect(screen.getByTestId('web-element-chip-detail').textContent).not.toContain('about:srcdoc');
    const chip = screen.getByRole('button', { name: /^button · 加入购物车/u });
    expect(chip).toHaveAttribute('title', '当前页面\n#buy-w-untitled\n加入购物车');
    expect(chip.getAttribute('title')).not.toContain('about:srcdoc');
  });
});
