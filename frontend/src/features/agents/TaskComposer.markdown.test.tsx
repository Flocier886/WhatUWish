import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { demoAgents } from '@/mocks/runtime-fixtures';
import { TaskComposer } from './TaskComposer';

vi.mock('@/gateways/ConversationFileApi', () => ({
  conversationFileApi: {
    upload: vi.fn(), list: vi.fn(), metadata: vi.fn(), remove: vi.fn(), content: vi.fn(),
  },
}));

const FORMAT_LABELS = ['加粗', '斜体', '行内代码', '无序列表', '有序列表', '标题（二级）'];

function renderComposer(extra: Partial<Parameters<typeof TaskComposer>[0]> = {}) {
  return render(<TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
    onSelect={vi.fn()} onSubmit={vi.fn()} {...extra} />);
}

function textarea(): HTMLTextAreaElement {
  return screen.getByLabelText('消息') as HTMLTextAreaElement;
}

function selectText(start: number, end: number) {
  const element = textarea();
  element.focus();
  element.setSelectionRange(start, end);
  fireEvent.select(element);
}

async function openToolbar(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: '格式' }));
  return screen.getByRole('toolbar', { name: 'Markdown 格式' });
}

describe('TaskComposer Markdown 格式行（T-20261211-120 · B）', () => {
  it('默认折叠；触发按钮 aria-expanded/aria-controls 与 6 个格式按钮正确', async () => {
    const user = userEvent.setup();
    renderComposer();
    const trigger = screen.getByRole('button', { name: '格式' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveAttribute('title', 'Markdown 格式');
    expect(screen.queryByRole('toolbar', { name: 'Markdown 格式' })).not.toBeInTheDocument();

    const toolbar = await openToolbar(user);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(trigger).toHaveAttribute('aria-controls', toolbar.id);
    expect(toolbar).toHaveAttribute('aria-orientation', 'horizontal');
    for (const label of FORMAT_LABELS) {
      const button = within(toolbar).getByRole('button', { name: label });
      expect(button).toHaveAttribute('title', label);
      expect(button.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    }
    const separator = toolbar.querySelector('.wb-format-sep');
    expect(separator).toHaveAttribute('aria-hidden', 'true');
    expect(separator).not.toHaveAttribute('tabindex');
  });

  it('有选区加粗：包裹原文，焦点与选区回到 textarea', async () => {
    const user = userEvent.setup();
    renderComposer();
    fireEvent.change(textarea(), { target: { value: '加粗这段' } });
    selectText(2, 4);
    await openToolbar(user);
    await user.click(screen.getByRole('button', { name: '加粗' }));

    expect(textarea()).toHaveValue('加粗**这段**');
    expect(textarea().selectionStart).toBe(4);
    expect(textarea().selectionEnd).toBe(6);
    expect(document.activeElement).toBe(textarea());
    expect(screen.getByText('已插入加粗格式')).toBeInTheDocument();
  });

  it('无选区斜体：插入占位词并选中', async () => {
    const user = userEvent.setup();
    renderComposer();
    await openToolbar(user);
    await user.click(screen.getByRole('button', { name: '斜体' }));

    expect(textarea()).toHaveValue('*斜体文字*');
    expect(textarea().selectionStart).toBe(1);
    expect(textarea().selectionEnd).toBe(5);
    expect(screen.getByText('已插入斜体格式，占位文字已选中')).toBeInTheDocument();
  });

  it('多行列表逐行处理：已有前缀剥离、有序连续编号、空行不编号', async () => {
    const user = userEvent.setup();
    renderComposer();
    const source = '- 第一项\n\n2. 第二项';
    fireEvent.change(textarea(), { target: { value: source } });
    selectText(0, source.length);
    await openToolbar(user);

    await user.click(screen.getByRole('button', { name: '有序列表' }));
    expect(textarea()).toHaveValue('1. 第一项\n\n2. 第二项');
    expect(screen.getByText('已应用有序列表')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '无序列表' }));
    expect(textarea()).toHaveValue('- 第一项\n\n- 第二项');
  });

  it('标题只改选区起始行，光标落在行末', async () => {
    const user = userEvent.setup();
    renderComposer();
    const source = '第一行\n第二行';
    fireEvent.change(textarea(), { target: { value: source } });
    selectText(0, source.length);
    await openToolbar(user);
    await user.click(screen.getByRole('button', { name: '标题（二级）' }));

    expect(textarea()).toHaveValue('## 第一行\n第二行');
    expect(textarea().selectionStart).toBe('## 第一行'.length);
    expect(screen.getByText('已应用二级标题')).toBeInTheDocument();
  });

  it('超过 8000 字不插入、不截断，并 aria-live 提示', async () => {
    const user = userEvent.setup();
    renderComposer();
    fireEvent.change(textarea(), { target: { value: 'a'.repeat(7999) } });
    await openToolbar(user);
    await user.click(screen.getByRole('button', { name: '加粗' }));

    expect(textarea()).toHaveValue('a'.repeat(7999));
    expect(screen.getByText('已达到 8000 字上限，未插入格式。')).toBeInTheDocument();
  });

  it('IME 组合期间点击静默忽略，组合结束后恢复插入', async () => {
    const user = userEvent.setup();
    renderComposer();
    await openToolbar(user);
    fireEvent.compositionStart(textarea());
    await user.click(screen.getByRole('button', { name: '加粗' }));

    expect(textarea()).toHaveValue('');
    expect(screen.queryByText(/已插入加粗格式/)).not.toBeInTheDocument();

    fireEvent.compositionEnd(textarea());
    await user.click(screen.getByRole('button', { name: '加粗' }));
    expect(textarea()).toHaveValue('**加粗文字**');
  });

  it('归档 fieldset 禁用时触发按钮不可用，不展开格式行', async () => {
    const user = userEvent.setup();
    render(<fieldset disabled aria-label="归档会话">
      <TaskComposer agents={demoAgents} selectedAgentId="research-react-agent" submitting={false}
        onSelect={vi.fn()} onSubmit={vi.fn()} />
    </fieldset>);
    const trigger = screen.getByRole('button', { name: '格式' });
    expect(trigger).toBeDisabled();
    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('toolbar', { name: 'Markdown 格式' })).not.toBeInTheDocument();
  });

  it('键盘路径：Tab 到“格式”→ Enter 展开并聚焦首按钮 → 方向键 → Enter 插入', async () => {
    const user = userEvent.setup();
    renderComposer();
    textarea().focus();
    await user.tab();
    const trigger = screen.getByRole('button', { name: '格式' });
    expect(trigger).toHaveFocus();

    await user.keyboard('{Enter}');
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: '加粗' })).toHaveFocus();

    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('button', { name: '斜体' })).toHaveFocus();
    await user.keyboard('{Enter}');

    expect(textarea()).toHaveValue('*斜体文字*');
    expect(textarea()).toHaveFocus();
    // 插入后保持展开，方便连续操作。
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
  });

  it('Esc 收起格式行；焦点在输入区时保持输入区焦点', async () => {
    const user = userEvent.setup();
    renderComposer();
    textarea().focus();
    await openToolbar(user);
    expect(screen.getByRole('toolbar', { name: 'Markdown 格式' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: '格式' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('toolbar', { name: 'Markdown 格式' })).not.toBeInTheDocument();
    expect(textarea()).toHaveFocus();
  });

  it('保留 textarea 的 scrollTop', async () => {
    const user = userEvent.setup();
    renderComposer();
    fireEvent.change(textarea(), { target: { value: '加粗这段' } });
    selectText(2, 4);
    textarea().scrollTop = 120;
    await openToolbar(user);
    await user.click(screen.getByRole('button', { name: '加粗' }));

    expect(textarea()).toHaveValue('加粗**这段**');
    expect(textarea().scrollTop).toBe(120);
  });

  it('提交中（submitting）不新增假禁用，格式仍可插入', async () => {
    const user = userEvent.setup();
    renderComposer({ submitting: true });
    await openToolbar(user);
    await user.click(screen.getByRole('button', { name: '加粗' }));
    expect(textarea()).toHaveValue('**加粗文字**');
  });

  it('运行中（加入指导模式）只要 textarea 可编辑，格式仍可用', async () => {
    const user = userEvent.setup();
    renderComposer({ activeRunId: 'run-live', onCancelRun: vi.fn(), onInjectRun: vi.fn() });
    await openToolbar(user);
    expect(screen.getByRole('button', { name: '格式' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: '加粗' }));
    expect(textarea()).toHaveValue('**加粗文字**');
  });

  it('插入路径失败时给出防御性播报，不出现“点了没反应”', async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(HTMLTextAreaElement.prototype, 'setRangeText')
      .mockImplementation(() => { throw new Error('insert failed'); });
    try {
      renderComposer();
      await openToolbar(user);
      await user.click(screen.getByRole('button', { name: '加粗' }));
      expect(textarea()).toHaveValue('');
      expect(screen.getByText('无法插入格式，请手动输入 Markdown。')).toBeInTheDocument();
    } finally {
      spy.mockRestore();
    }
  });
});
