import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SafeMarkdown } from './SafeMarkdown';
import safeMarkdownCss from './SafeMarkdown.module.css?raw';
import { complexMarkdown } from '@/test/fixtures/complexMarkdown';

function rect(): DOMRect {
  return {
    x: 120, y: 120, width: 160, height: 20, top: 120, bottom: 140, left: 120, right: 280,
    toJSON: () => ({}),
  } as DOMRect;
}

/** jsdom 无布局；给真实 Range 补一个可见矩形，模拟浏览器选区。 */
function selectElement(element: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(element);
  Object.defineProperty(range, 'getBoundingClientRect', { configurable: true, value: rect });
  const selection = window.getSelection();
  if (!selection) throw new Error('Selection API 不可用');
  selection.removeAllRanges();
  selection.addRange(range);
  act(() => { document.dispatchEvent(new Event('selectionchange')); });
}

function clearSelection() {
  window.getSelection()?.removeAllRanges();
  act(() => { document.dispatchEvent(new Event('selectionchange')); });
}

/**
 * jsdom 的 focus() 会清空真实选区并异步派发 selectionchange，真实浏览器不会。
 * 需要 await 的键盘用例（Enter）用稳定选区规避该环境差异，避免焦点移动误关菜单。
 */
function stubStableSelection() {
  let range: Range | null = null;
  const fake = {
    rangeCount: 0,
    isCollapsed: true,
    addRange(next: Range) { range = next; fake.rangeCount = 1; fake.isCollapsed = false; },
    removeAllRanges() { range = null; fake.rangeCount = 0; fake.isCollapsed = true; },
    getRangeAt() { return range as Range; },
    toString() { return range?.toString() ?? ''; },
  };
  vi.spyOn(window, 'getSelection').mockReturnValue(fake as unknown as Selection);
  return fake;
}

describe('SafeMarkdown', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.getSelection()?.removeAllRanges();
  });

  it('移除任意 HTML 与危险协议', () => {
    const { container } = render(<SafeMarkdown content={'<script>alert(1)</script>\n\n<iframe src="https://bad.example"></iframe>\n\n[danger](javascript:alert(1))'} />);
    expect(container.querySelector('script, iframe')).toBeNull();
    expect(screen.getByText('danger').closest('a')).not.toHaveAttribute('href', expect.stringContaining('javascript:'));
  });

  it('为外链设置安全新窗口属性并保留标准 fragment', () => {
    render(<SafeMarkdown content={'[外链](https://example.com/report) [章节](#section)'} onFragmentNavigate={vi.fn()} />);
    expect(screen.getByRole('link', { name: '外链' })).toHaveAttribute('target', '_blank');
    expect(screen.getByRole('link', { name: '外链' })).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByRole('link', { name: '章节' })).not.toHaveAttribute('target');
  });

  it('阻止远程图片自动加载并提供受控地址入口', () => {
    const { container } = render(<SafeMarkdown content="![tracking pixel](https://tracker.example/pixel.png)" variant="document" />);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByRole('note')).toHaveTextContent('远程图片未自动加载：tracking pixel');
    expect(screen.getByRole('link', { name: '查看图片地址' })).toHaveAttribute('href', 'https://tracker.example/pixel.png');
  });

  it('渲染 GFM 表格并复制代码块纯文本', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(<SafeMarkdown variant="document" content={'| A | B |\n|---|---|\n| 1 | 2 |\n\n```ts\nconst answer = 42;\n```'} />);
    expect(screen.getByRole('region', { name: '可横向滚动的表格 1' })).toBeInTheDocument();
    expect(screen.getByText('ts')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '自动换行' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '复制代码' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('const answer = 42;'));
    expect(screen.getByRole('button', { name: '代码已复制' })).toBeInTheDocument();
  });

  it('answer 变体同样渲染标题、列表、引用、代码块与可横向滚动表格', async () => {
    const { container } = render(<SafeMarkdown variant="answer" content={
      '# 一级\n\n## 二级\n\n- 列表项\n\n> 引用\n\n---\n\n`行内`\n\n```ts\nconst answer = 42;\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |'
    } />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('一级');
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('二级');
    expect(screen.getByText('列表项').closest('li')).toBeInTheDocument();
    expect(container.querySelector('blockquote')).toHaveTextContent('引用');
    expect(container.querySelector('hr')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '复制代码' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '可横向滚动的表格 1' })).toContainElement(container.querySelector('table'));
  });

  it('多张 GFM 表格各自拥有唯一可访问名称且都保留键盘可聚焦滚动区域', () => {
    const content = [
      '| A | B |\n|---|---|\n| 1 | 2 |',
      '| C | D |\n|---|---|\n| 3 | 4 |',
      '| E | F |\n|---|---|\n| 5 | 6 |',
    ].join('\n\n');
    const { container } = render(<SafeMarkdown variant="document" content={content} />);
    const regions = screen.getAllByRole('region', { name: /可横向滚动的表格/ });
    expect(regions).toHaveLength(3);
    expect(regions.map((region) => region.getAttribute('aria-label'))).toEqual([
      '可横向滚动的表格 1', '可横向滚动的表格 2', '可横向滚动的表格 3',
    ]);
    expect(new Set(regions.map((region) => region.getAttribute('aria-label'))).size).toBe(3);
    for (const region of regions) {
      expect(region).toHaveAttribute('tabindex', '0');
      expect(within(region).getByRole('table')).toBeInTheDocument();
    }
    expect(container.querySelectorAll('table')).toHaveLength(3);
  });

  it('GFM 任务列表 checkbox 带可访问名称、保留状态且不透传 node', () => {
    const { container } = render(<SafeMarkdown variant="document" content={'- [x] 已完成项\n- [ ] 未完成项'} />);
    const boxes = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toBeDisabled();
    expect(boxes[0]).toHaveAttribute('readonly');
    expect(boxes[0].checked).toBe(true);
    expect(boxes[0]).toHaveAttribute('aria-label', '已完成任务');
    expect(boxes[1].checked).toBe(false);
    expect(boxes[1]).toHaveAttribute('aria-label', '未完成任务');
    for (const box of boxes) {
      expect(box.hasAttribute('node')).toBe(false);
    }
    expect(screen.getByRole('checkbox', { name: '已完成任务' })).toBe(boxes[0]);
    expect(screen.getByRole('checkbox', { name: '未完成任务' })).toBe(boxes[1]);
  });

  it('不把普通非链接引用编号猜测为来源', () => {
    render(<SafeMarkdown content="结论来自多个来源 [1]，但这里没有标准链接。" variant="document" />);
    expect(screen.getByText(/\[1\]/)).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('中文全角标点后的加粗标记渲染为 strong，不露出 **', () => {
    const cases: Array<[string, string]> = [
      ['**加粗**', '加粗'],
      ['这是**加粗**文字', '加粗'],
      ['**加粗：**内容', '加粗：'],
      ['**注意：**请检查', '注意：'],
      ['**加粗**，内容', '加粗'],
    ];
    for (const [content, bold] of cases) {
      const { container, unmount } = render(<SafeMarkdown content={content} />);
      expect(container.querySelector('strong')).toHaveTextContent(bold);
      expect(container.textContent).not.toContain('**');
      unmount();
    }
  });

  it('分隔符内含空格时保持 CommonMark 语义，不强行加粗', () => {
    const { container } = render(<SafeMarkdown content="** 加粗 **" />);
    expect(container.querySelector('strong')).toBeNull();
    expect(container.textContent).toContain('** 加粗 **');
  });

  it('行内代码与围栏代码里的 ** 保持原样', () => {
    const { container } = render(<SafeMarkdown variant="answer"
      content={'`**加粗：**内容`\n\n```ts\n**注意：**请检查\n```'} />);
    expect(container.querySelector('strong')).toBeNull();
    expect(container.textContent).toContain('**加粗：**内容');
    expect(container.textContent).toContain('**注意：**请检查');
  });

  it('流式分片闭合后与终答渲染 DOM 一致', () => {
    const { container, rerender } = render(<SafeMarkdown content="**注意" />);
    expect(container.querySelector('strong')).toBeNull();
    expect(container.textContent).toContain('**注意');

    rerender(<SafeMarkdown content="**注意：**" />);
    expect(container.querySelector('strong')).toHaveTextContent('注意：');
    expect(container.textContent).not.toContain('**');

    rerender(<SafeMarkdown content="**注意：**请" />);
    const streamingHtml = container.innerHTML;
    const { container: finalContainer } = render(<SafeMarkdown content="**注意：**请" />);
    expect(streamingHtml).toBe(finalContainer.innerHTML);
    expect(finalContainer.querySelector('strong')).toHaveTextContent('注意：');
    expect(finalContainer.textContent).not.toContain('**');
  });

  it('稳定渲染复杂 document 内容且宽内容只进入局部滚动容器', () => {
    const { container } = render(<SafeMarkdown content={complexMarkdown} variant="document" />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('产品级 Artifact 阅读验收');
    expect(screen.getByText('更深一层的编号项')).toBeInTheDocument();
    expect(container.querySelector('blockquote')).toHaveTextContent('引用内容');
    expect(screen.getByRole('region', { name: '可横向滚动的表格 1' })).toContainElement(container.querySelector('table'));
    expect(screen.getByRole('button', { name: '复制代码' })).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent('远程图片未自动加载');
    expect(container.querySelector('img')).toBeNull();
  });

  describe('T-20261214-181 选段菜单', () => {
    it('选中正文后出现“复制 / 引用到输入框”，引用回调后关闭', async () => {
      const onQuote = vi.fn().mockReturnValue({ ok: true });
      render(<SafeMarkdown content="这是一段可以引用的回答。" onQuoteSelection={onQuote} />);

      selectElement(screen.getByText('这是一段可以引用的回答。'));
      expect(screen.getByRole('toolbar', { name: '选中文本操作' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: '引用到输入框' }));

      expect(onQuote).toHaveBeenCalledWith('这是一段可以引用的回答。');
      await waitFor(() => expect(screen.queryByRole('toolbar')).not.toBeInTheDocument());
    });

    it('复制按钮使用选区文本并给出已复制反馈', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
      render(<SafeMarkdown content="复制这一段。" onQuoteSelection={vi.fn()} />);

      selectElement(screen.getByText('复制这一段。'));
      fireEvent.click(screen.getByRole('button', { name: '复制' }));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith('复制这一段。'));
      expect(await screen.findByRole('button', { name: '已复制' })).toBeInTheDocument();
    });

    it('外部点击、Esc、选区清空都关闭菜单', async () => {
      render(<SafeMarkdown content="关闭菜单的文本。" onQuoteSelection={vi.fn()} />);
      selectElement(screen.getByText('关闭菜单的文本。'));
      expect(screen.getByRole('toolbar')).toBeInTheDocument();
      fireEvent.mouseDown(document.body);
      await waitFor(() => expect(screen.queryByRole('toolbar')).not.toBeInTheDocument());

      selectElement(screen.getByText('关闭菜单的文本。'));
      expect(screen.getByRole('toolbar')).toBeInTheDocument();
      fireEvent.keyDown(document, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('toolbar')).not.toBeInTheDocument());

      selectElement(screen.getByText('关闭菜单的文本。'));
      expect(screen.getByRole('toolbar')).toBeInTheDocument();
      clearSelection();
      await waitFor(() => expect(screen.queryByRole('toolbar')).not.toBeInTheDocument());
    });

    it('引用被拒绝时就地说明原因且不关闭菜单', () => {
      const onQuote = vi.fn().mockReturnValue({ ok: false, message: '最多引用 24 段对话，请先删除已引用的内容。' });
      render(<SafeMarkdown content="超限文本。" onQuoteSelection={onQuote} />);

      selectElement(screen.getByText('超限文本。'));
      fireEvent.click(screen.getByRole('button', { name: '引用到输入框' }));
      expect(screen.getByRole('status')).toHaveTextContent('最多引用 24 段对话');
      expect(screen.getByRole('toolbar')).toBeInTheDocument();
    });

    it('引用重复时就地说明且不重复关闭菜单', () => {
      render(<SafeMarkdown content="重复引用。" onQuoteSelection={vi.fn().mockReturnValue({ ok: true, duplicate: true })} />);
      selectElement(screen.getByText('重复引用。'));
      fireEvent.click(screen.getByRole('button', { name: '引用到输入框' }));
      expect(screen.getByRole('status')).toHaveTextContent('已引用过这段内容');
      expect(screen.getByRole('toolbar')).toBeInTheDocument();
    });

    it('菜单按钮是原生 button、可键盘聚焦并触发引用', () => {
      const onQuote = vi.fn().mockReturnValue({ ok: true });
      render(<SafeMarkdown content="键盘引用。" onQuoteSelection={onQuote} />);
      selectElement(screen.getByText('键盘引用。'));

      const quote = screen.getByRole('button', { name: '引用到输入框' });
      expect(quote.tagName).toBe('BUTTON');
      quote.focus();
      expect(quote).toHaveFocus();
      fireEvent.click(quote);
      expect(onQuote).toHaveBeenCalledWith('键盘引用。');
    });

    it('Tab 进入菜单并在按钮间循环，不关闭菜单', () => {
      const onQuote = vi.fn().mockReturnValue({ ok: true });
      render(<SafeMarkdown content="键盘导航文本。" onQuoteSelection={onQuote} />);
      selectElement(screen.getByText('键盘导航文本。'));

      const menu = screen.getByRole('toolbar', { name: '选中文本操作' });
      const copy = screen.getByRole('button', { name: '复制' });
      const quote = screen.getByRole('button', { name: '引用到输入框' });

      fireEvent.keyDown(document, { key: 'Tab' });
      expect(copy).toHaveFocus();
      expect(menu).toBeInTheDocument();
      expect(onQuote).not.toHaveBeenCalled();

      fireEvent.keyDown(document, { key: 'Tab' });
      expect(quote).toHaveFocus();

      fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
      expect(copy).toHaveFocus();
      fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
      expect(quote).toHaveFocus();
      expect(menu).toBeInTheDocument();
    });

    it('首次 Shift+Tab 聚焦菜单最后一个按钮', () => {
      render(<SafeMarkdown content="反向导航。" onQuoteSelection={vi.fn()} />);
      selectElement(screen.getByText('反向导航。'));
      fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
      expect(screen.getByRole('button', { name: '引用到输入框' })).toHaveFocus();
    });

    it('菜单内按 Escape 关闭并把焦点归还打开前元素', async () => {
      render(<SafeMarkdown content={'```ts\nconst answer = 42;\n```\n\n需要引用的正文。'} onQuoteSelection={vi.fn()} />);
      const origin = screen.getByRole('button', { name: '复制代码' });
      origin.focus();
      expect(origin).toHaveFocus();

      selectElement(screen.getByText('需要引用的正文。'));
      fireEvent.keyDown(document, { key: 'Tab' });
      expect(screen.getByRole('button', { name: '复制' })).toHaveFocus();

      fireEvent.keyDown(document, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('toolbar')).not.toBeInTheDocument());
      expect(origin).toHaveFocus();
    });

    it('菜单“引用到输入框”按钮可用 Enter 激活，焦点回到 #task-input', async () => {
      const onQuote = vi.fn().mockReturnValue({ ok: true });
      const user = userEvent.setup();
      stubStableSelection();
      render(<>
        <textarea id="task-input" aria-label="消息" />
        <SafeMarkdown content="键盘引用。" onQuoteSelection={onQuote} />
      </>);
      selectElement(screen.getByText('键盘引用。'));

      fireEvent.keyDown(document, { key: 'Tab' });
      fireEvent.keyDown(document, { key: 'Tab' });
      expect(screen.getByRole('button', { name: '引用到输入框' })).toHaveFocus();
      expect(screen.getByRole('toolbar')).toBeInTheDocument();

      await user.keyboard('{Enter}');
      expect(onQuote).toHaveBeenCalledWith('键盘引用。');
      await waitFor(() => expect(screen.queryByRole('toolbar')).not.toBeInTheDocument());
      // T-20261214-186 O1：菜单卸载后焦点不得落到 BODY。
      expect(document.getElementById('task-input')).toHaveFocus();
      expect(document.activeElement).not.toBe(document.body);
    });

    it('焦点移出菜单时关闭', async () => {
      render(<SafeMarkdown content={'```ts\nconst answer = 42;\n```\n\n焦点移出。'} onQuoteSelection={vi.fn()} />);
      const outside = screen.getByRole('button', { name: '复制代码' });
      selectElement(screen.getByText('焦点移出。'));
      const menu = screen.getByRole('toolbar');

      fireEvent.focusOut(menu, { relatedTarget: outside });
      await waitFor(() => expect(screen.queryByRole('toolbar')).not.toBeInTheDocument());
    });

    it('Selection API 不可用时隐藏菜单且不报错', () => {
      vi.spyOn(window, 'getSelection').mockReturnValue(null);
      render(<SafeMarkdown content="无法选择。" onQuoteSelection={vi.fn()} />);
      act(() => { document.dispatchEvent(new Event('selectionchange')); });
      expect(screen.queryByRole('toolbar')).not.toBeInTheDocument();
    });
  });
});

describe('D304 产物预览表格短列换行策略', () => {
  it('短表头 nowrap，单元格使用 break-word 且不逐字符竖排', () => {
    expect(safeMarkdownCss).toMatch(/\.tableScroll th\s*\{[^}]*white-space:\s*nowrap;/s);
    expect(safeMarkdownCss).toMatch(/\.tableScroll th,\s*\.tableScroll td\s*\{[^}]*overflow-wrap:\s*break-word;[^}]*word-break:\s*normal;/s);
    expect(safeMarkdownCss).not.toMatch(/\.tableScroll th[^{]*\{[^}]*(?:word-break:\s*break-all|overflow-wrap:\s*anywhere)/s);
  });
});
