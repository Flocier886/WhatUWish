import { createRef, useMemo, useState, type ReactNode } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { CodeArtifactRenderer, HIGHLIGHT_LIMIT_BYTES } from './CodeArtifactRenderer';
import { CodeCommentWorkspaceContext, type CodeCommentWorkspaceValue } from '@/features/prompt-contexts/codeCommentBridge';
import {
  addCodeComment, removeCodeComment, setCodeCommentInComposer, updateCodeComment,
  type CodeCommentAttachment,
} from '@/features/prompt-contexts/codeCommentContext';
import type { ConversationSelectionAttachment } from '@/features/prompt-contexts/conversationSelectionContext';

const scrollRootRef = createRef<HTMLDivElement>();
const CODE = Array.from({ length: 30 }, (_, index) => `const line${index + 1} = ${index + 1};`).join('\n');

function comment(overrides: Partial<CodeCommentAttachment> = {}): CodeCommentAttachment {
  return {
    id: 'c-1',
    sourcePath: 'src/demo.ts',
    sourceTitle: 'demo.ts',
    startLine: 21,
    endLine: 24,
    selectedText: 'const line21 = 21;\nconst line22 = 22;\nconst line23 = 23;\nconst line24 = 24;',
    comment: '这里要处理空数组',
    inComposer: true,
    ...overrides,
  };
}

function Harness({ initialComments = [], selections = [], children }: {
  initialComments?: CodeCommentAttachment[];
  selections?: ConversationSelectionAttachment[];
  children: ReactNode;
}) {
  const [comments, setComments] = useState<CodeCommentAttachment[]>(initialComments);
  const workspace = useMemo<CodeCommentWorkspaceValue>(() => ({
    comments,
    addComment: (input) => {
      const result = addCodeComment(comments, selections, input);
      if (result.ok && result.attachment) setComments((current) => [...current, result.attachment!]);
      return result;
    },
    updateComment: (id, text) => {
      const result = updateCodeComment(comments, selections, id, text);
      if (result.ok && result.attachment) {
        setComments((current) => current.map((item) => item.id === id ? result.attachment! : item));
      }
      return result;
    },
    removeComment: (id) => setComments((current) => removeCodeComment(current, id)),
    setInComposer: (id, inComposer) => {
      const result = setCodeCommentInComposer(comments, selections, id, inComposer);
      if (result.ok && result.attachment) {
        setComments((current) => current.map((item) => item.id === id ? result.attachment! : item));
      }
      return result;
    },
  }), [comments, selections]);
  return <CodeCommentWorkspaceContext.Provider value={workspace}>{children}</CodeCommentWorkspaceContext.Provider>;
}

function renderCode(options: {
  content?: string;
  relativePath?: string;
  size?: number;
  initialComments?: CodeCommentAttachment[];
  selections?: ConversationSelectionAttachment[];
  onWrapChange?: (wrap: boolean) => void;
} = {}) {
  const props = {
    preview: { kind: 'text' as const, content: options.content ?? CODE },
    scrollRootRef,
    descriptor: { kind: 'code', schemaVersion: 'v1', params: { language: 'ts' } },
    fileName: 'demo.ts',
    relativePath: options.relativePath ?? 'src/demo.ts',
    size: options.size,
    onWrapChange: options.onWrapChange,
  };
  return render(<Harness initialComments={options.initialComments} selections={options.selections}>
    <CodeArtifactRenderer {...props} />
  </Harness>);
}

function lineRow(container: HTMLElement, lineNumber: number): HTMLElement {
  const row = container.querySelector<HTMLElement>(`[data-line-number="${lineNumber}"]`);
  if (!row) throw new Error(`line ${lineNumber} not found`);
  return row;
}

function lineHandle(container: HTMLElement, lineNumber: number): HTMLElement {
  const handle = container.querySelector<HTMLElement>(`[data-line-handle="${lineNumber}"]`);
  if (!handle) throw new Error(`line handle ${lineNumber} not found`);
  return handle;
}

describe('CodeArtifactRenderer 行评论（T-20261214-185）', () => {
  it('无源路径显示原因，不提供行选择/假评论入口', () => {
    const { container } = renderCode({ relativePath: '' });
    expect(screen.getByText('这个文件没有源路径，无法添加代码评论。')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '代码内容' })).not.toHaveAttribute('data-interactive');
    fireEvent.mouseDown(lineRow(container, 21).querySelector('span')!);
    expect(screen.queryByRole('button', { name: /添加评论/ })).not.toBeInTheDocument();
  });

  it('≥256KB 关闭行评论与语法高亮并给出原因', () => {
    renderCode({ size: HIGHLIGHT_LIMIT_BYTES });
    expect(screen.getByText(/文件较大/)).toHaveTextContent('已关闭行评论与语法高亮');
    expect(screen.getByRole('region', { name: '代码内容' })).not.toHaveAttribute('data-interactive');
    expect(screen.queryByRole('button', { name: /添加评论/ })).not.toBeInTheDocument();
  });

  it('空文件给出空态和下一步，不显示评论入口', () => {
    renderCode({ content: '   ' });
    expect(screen.getByText('这个文件没有可显示的内容。')).toBeInTheDocument();
    expect(screen.getByText('换一个文件，或重新运行生成内容。')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /添加评论/ })).not.toBeInTheDocument();
  });

  it('行号单击、Shift+单击、拖动选择行；出现“添加评论”并入草稿（空提交禁用）', async () => {
    const user = userEvent.setup();
    const { container } = renderCode();
    fireEvent.mouseDown(lineHandle(container, 21));
    expect(screen.getByRole('region', { name: '代码内容' })).toHaveFocus();
    fireEvent.mouseDown(lineHandle(container, 24), { shiftKey: true });
    fireEvent.mouseUp(window);
    const add = await screen.findByRole('button', { name: '添加评论，第 21–24 行' });
    expect(lineRow(container, 22).className).toContain('selected');
    expect(add).toBeInTheDocument();

    // 清空选区后做纯拖动：从第 10 行按下，经过第 12 行扩展；拖动中不插入动作条。
    const region = screen.getByRole('region', { name: '代码内容' });
    region.focus();
    fireEvent.keyDown(region, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: /添加评论/ })).not.toBeInTheDocument();
    fireEvent.mouseDown(lineHandle(container, 10));
    fireEvent.mouseEnter(lineRow(container, 11));
    fireEvent.mouseEnter(lineRow(container, 12));
    expect(screen.queryByRole('button', { name: /添加评论/ })).not.toBeInTheDocument();
    expect(lineRow(container, 11).className).toContain('selected');
    fireEvent.mouseUp(window);
    expect(await screen.findByRole('button', { name: '添加评论，第 10–12 行' })).toBeInTheDocument();

    fireEvent.mouseDown(lineHandle(container, 21));
    fireEvent.mouseDown(lineHandle(container, 24), { shiftKey: true });
    fireEvent.mouseUp(window);
    fireEvent.click(await screen.findByRole('button', { name: '添加评论，第 21–24 行' }));

    const textarea = await screen.findByPlaceholderText('写下这里要怎么改');
    expect(textarea).toHaveFocus();
    expect(screen.getByText(/新评论 · 第 21–24 行/)).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: /新评论/ })).getByText(/const line21 = 21;/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '提交评论' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: '提交评论' }));
    expect(screen.getByPlaceholderText('写下这里要怎么改')).toBeInTheDocument();
  });

  it('引文最多 6 行 + “还有 N 行”', async () => {
    const { container } = renderCode();
    fireEvent.mouseDown(lineHandle(container, 10));
    fireEvent.mouseDown(lineHandle(container, 18), { shiftKey: true });
    fireEvent.mouseUp(window);
    fireEvent.click(await screen.findByRole('button', { name: '添加评论，第 10–18 行' }));
    const quote = await screen.findByText(/const line10 = 10;/);
    expect(quote.textContent).toContain('const line15 = 15;');
    expect(quote.textContent).not.toContain('const line16 = 16;');
    expect(screen.getByText('还有 3 行')).toBeInTheDocument();
  });

  it('Ctrl/⌘+Enter 提交，生成注释卡 + gutter 标记；编辑/保存与 6 行折叠展开', async () => {
    const user = userEvent.setup();
    const { container } = renderCode();
    fireEvent.mouseDown(lineHandle(container, 21));
    fireEvent.mouseDown(lineHandle(container, 24), { shiftKey: true });
    fireEvent.mouseUp(window);
    fireEvent.click(await screen.findByRole('button', { name: '添加评论，第 21–24 行' }));
    const textarea = screen.getByPlaceholderText('写下这里要怎么改');
    fireEvent.change(textarea, { target: { value: '这里要处理空数组' } });
    fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true });

    const card = await screen.findByRole('group', { name: '代码评论，第 21–24 行' });
    expect(within(card).getByText('这里要处理空数组')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '查看第 21–24 行的评论' })).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('写下这里要怎么改')).not.toBeInTheDocument();

    // 编辑：预填原评论，保存后更新。
    await user.click(within(card).getByRole('button', { name: '编辑' }));
    expect(screen.getByText(/编辑评论 · 第 21–24 行/)).toBeInTheDocument();
    const editInput = screen.getByPlaceholderText('写下这里要怎么改');
    expect(editInput).toHaveValue('这里要处理空数组');
    fireEvent.change(editInput, { target: { value: '改成先判断长度' } });
    await user.click(screen.getByRole('button', { name: '保存修改' }));
    expect(await screen.findByText('改成先判断长度')).toBeInTheDocument();
    expect(screen.queryByText('这里要处理空数组')).not.toBeInTheDocument();

    // 长评论折叠/展开。
    await user.click(screen.getByRole('button', { name: '编辑' }));
    const longInput = screen.getByPlaceholderText('写下这里要怎么改');
    fireEvent.change(longInput, { target: { value: '很长的评论内容。'.repeat(30) } });
    await user.click(screen.getByRole('button', { name: '保存修改' }));
    const expand = await screen.findByRole('button', { name: '展开全文' });
    await user.click(expand);
    expect(screen.getByRole('button', { name: '收起' })).toBeInTheDocument();

    // gutter 标记点击聚焦注释卡。
    await user.click(screen.getByRole('button', { name: '查看第 21–24 行的评论' }));
    expect(screen.getByRole('group', { name: '代码评论，第 21–24 行' })).toHaveFocus();
  });

  it('Esc 分层：草稿取消保留选择，再 Esc 清选择；Enter 在代码区开草稿', async () => {
    const user = userEvent.setup();
    renderCode();
    const region = screen.getByRole('region', { name: '代码内容' });
    region.focus();
    // 初始活动行为 1：↓ 选 2，Shift+↓ 扩到 3。
    await user.keyboard('{ArrowDown}');
    await user.keyboard('{Shift>}{ArrowDown}{/Shift}');
    expect(await screen.findByRole('button', { name: '添加评论，第 2–3 行' })).toBeInTheDocument();

    await user.keyboard('{Enter}');
    expect(screen.getByPlaceholderText('写下这里要怎么改')).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByPlaceholderText('写下这里要怎么改')).not.toBeInTheDocument();
    // 第一次 Esc 仅取消草稿，选择仍在。
    expect(screen.getByRole('button', { name: '添加评论，第 2–3 行' })).toBeInTheDocument();
    // 第二次 Esc 在代码区清除选择。
    region.focus();
    fireEvent.keyDown(region, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: '添加评论，第 2–3 行' })).not.toBeInTheDocument());
  });

  it('T-20261214-186 P3：仅选区按 Esc 清除后 live region 不残留旧行选择播报', async () => {
    const user = userEvent.setup();
    renderCode();
    const region = screen.getByRole('region', { name: '代码内容' });
    region.focus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByText('已选择第 2 行，共 1 行。按 Enter 添加评论。')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('button', { name: '添加评论，第 2 行' })).not.toBeInTheDocument());
    expect(screen.queryByText(/已选择第 2 行/)).not.toBeInTheDocument();
    expect(screen.getByText('已清除行选择。')).toBeInTheDocument();
  });

  it('W5-r2 已有选区时 Shift+单击冻结动作条锚点，拖动中不扩到 13/14', async () => {
    const { container } = renderCode();
    // 先单击第 10 行并释放，动作条已可见；这是会触发旧缺陷的前置状态。
    fireEvent.mouseDown(lineHandle(container, 10));
    fireEvent.mouseUp(window);
    expect(await screen.findByRole('button', { name: '添加评论，第 10 行' })).toBeInTheDocument();

    // mousedown 后、mouseup 前，动作条必须仍冻结在第 10 行，避免行 11 上移造成浏览器误命中 14。
    fireEvent.mouseDown(lineHandle(container, 12), { shiftKey: true });
    expect(lineRow(container, 11).className).toContain('selected');
    expect(lineRow(container, 12).className).toContain('selected');
    expect(lineRow(container, 13).className).not.toContain('selected');
    expect(lineRow(container, 14).className).not.toContain('selected');
    expect(screen.getByRole('button', { name: '添加评论，第 10 行' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '添加评论，第 10–12 行' })).not.toBeInTheDocument();

    fireEvent.mouseUp(window);
    expect(await screen.findByRole('button', { name: '添加评论，第 10–12 行' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '添加评论，第 10 行' })).not.toBeInTheDocument();
  });

  it('W5-P1-1 草稿/选择 Esc 先于 Radix document capture 拦截，只关本地层不关检查器', async () => {
    // 模拟 Radix Dialog 在 document capture 阶段处理 Escape；window capture 必须先拦截。
    const hostEscape = vi.fn();
    const hostListener = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hostEscape();
    };
    document.addEventListener('keydown', hostListener, { capture: true });
    try {
      const { container } = renderCode();
      fireEvent.mouseDown(lineHandle(container, 21));
      fireEvent.mouseUp(window);
      fireEvent.click(await screen.findByRole('button', { name: '添加评论，第 21 行' }));
      const textarea = screen.getByPlaceholderText('写下这里要怎么改');
      fireEvent.change(textarea, { target: { value: '草稿不应丢掉检查器' } });
      fireEvent.keyDown(textarea, { key: 'Escape' });

      expect(hostEscape).not.toHaveBeenCalled();
      expect(screen.queryByPlaceholderText('写下这里要怎么改')).not.toBeInTheDocument();
      // 第一次 Esc 只取消草稿，选中行仍保留，可重新打开评论。
      expect(screen.getByRole('button', { name: '添加评论，第 21 行' })).toBeInTheDocument();

      const region = screen.getByRole('region', { name: '代码内容' });
      region.focus();
      fireEvent.keyDown(region, { key: 'Escape' });
      expect(hostEscape).not.toHaveBeenCalled();
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: '添加评论，第 21 行' })).not.toBeInTheDocument());

      // 没有本地层时不再接管，宿主仍可正常接到 Escape。
      region.focus();
      fireEvent.keyDown(region, { key: 'Escape' });
      expect(hostEscape).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener('keydown', hostListener, { capture: true });
    }
  });

  it('W5-P1-1 删除确认 Esc 只取消确认，不触发宿主 Escape', async () => {
    const hostEscape = vi.fn();
    const hostListener = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hostEscape();
    };
    document.addEventListener('keydown', hostListener, { capture: true });
    try {
      const user = userEvent.setup();
      renderCode({ initialComments: [comment()] });
      await user.click(screen.getByRole('button', { name: '删除' }));
      const confirm = await screen.findByRole('alert');
      fireEvent.keyDown(confirm, { key: 'Escape' });
      expect(hostEscape).not.toHaveBeenCalled();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByRole('group', { name: '代码评论，第 21–24 行' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '删除' })).toHaveFocus();
    } finally {
      document.removeEventListener('keydown', hostListener, { capture: true });
    }
  });

  it('W5-P3-3 空评论连续 Ctrl+Enter 都播报“请先写下评论。”并保留草稿', async () => {
    const { container } = renderCode();
    fireEvent.mouseDown(lineHandle(container, 21));
    fireEvent.mouseUp(window);
    fireEvent.click(await screen.findByRole('button', { name: '添加评论，第 21 行' }));
    const textarea = screen.getByPlaceholderText('写下这里要怎么改');
    fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true });
    expect(screen.getByText('请先写下评论。')).toBeInTheDocument();
    fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true });
    expect(screen.getByText('请先写下评论。')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('写下这里要怎么改')).toBeInTheDocument();
  });

  it('删除走内联确认条：Esc 取消、取消焦点在取消按钮；确认后注释消失', async () => {
    const user = userEvent.setup();
    renderCode({ initialComments: [comment()] });
    await user.click(screen.getByRole('button', { name: '删除' }));
    const confirm = await screen.findByRole('alert');
    expect(confirm).toHaveTextContent('删除这条评论？输入框中的引用会一起移除。');
    expect(within(confirm).getByRole('button', { name: '取消' })).toHaveFocus();

    // Esc 取消确认，保留注释并回到删除按钮。
    fireEvent.keyDown(confirm, { key: 'Escape' });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: '代码评论，第 21–24 行' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '删除' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: '删除' }));
    const confirmAgain = await screen.findByRole('alert');
    await user.click(within(confirmAgain).getByRole('button', { name: '删除' }));
    expect(screen.queryByRole('group', { name: '代码评论，第 21–24 行' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '查看第 21–24 行的评论' })).not.toBeInTheDocument();
  });

  it('chip 被移除后注释保留并显示“加入输入框”，点击可重新加入', async () => {
    const user = userEvent.setup();
    renderCode({ initialComments: [comment({ inComposer: false })] });
    expect(screen.getByRole('group', { name: '代码评论，第 21–24 行' })).toBeInTheDocument();
    const addBack = screen.getByRole('button', { name: '加入输入框' });
    await user.click(addBack);
    expect(screen.queryByRole('button', { name: '加入输入框' })).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: '代码评论，第 21–24 行' })).toBeInTheDocument();
  });

  it('24 条上限：评论仍保存为注释，但不加入输入框，播报原因', async () => {
    const selections = Array.from({ length: 24 }, (_, index): ConversationSelectionAttachment => ({
      id: `s-${index}`, text: `第 ${index} 段`,
    }));
    const { container } = renderCode({ selections });
    fireEvent.mouseDown(lineHandle(container, 21));
    fireEvent.mouseUp(window);
    fireEvent.click(await screen.findByRole('button', { name: '添加评论，第 21 行' }));
    const textarea = screen.getByPlaceholderText('写下这里要怎么改');
    fireEvent.change(textarea, { target: { value: '超限评论' } });
    fireEvent.keyDown(textarea, { key: 'Enter', metaKey: true });

    const card = await screen.findByRole('group', { name: '代码评论，第 21 行' });
    expect(within(card).getByText('超限评论')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: '加入输入框' })).toBeInTheDocument();
    expect(document.body.textContent).toContain('代码评论和对话引用合计最多 24 条');
    expect(document.body.textContent).toContain('评论已保存到代码区，但未加入输入框');
  });

  it('P1-3 无 Provider（/artifacts 或独立预览）：显示可读原因与下一步，不出现假评论入口', () => {
    const props = {
      preview: { kind: 'text' as const, content: CODE },
      scrollRootRef,
      descriptor: { kind: 'code', schemaVersion: 'v1', params: { language: 'ts' } },
      fileName: 'demo.py',
      relativePath: 'outputs/demo.py',
    };
    const { container } = render(<CodeArtifactRenderer {...props} />);
    expect(screen.getByTestId('code-comment-workspace-notice'))
      .toHaveTextContent('代码行评论需在带输入框的会话产物查看器中打开；请从对应会话打开此产物。');
    expect(screen.getByRole('region', { name: '代码内容' })).not.toHaveAttribute('data-interactive');
    fireEvent.mouseDown(lineRow(container, 21).querySelector('span')!);
    expect(screen.queryByRole('button', { name: /添加评论/ })).not.toBeInTheDocument();
  });

  it('保留工具栏换行/复制能力，不因行评论破坏原有交互', async () => {
    const onWrapChange = vi.fn();
    renderCode({ onWrapChange });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /自动换行/ }));
    expect(onWrapChange).toHaveBeenCalledWith(true);
  });
});
