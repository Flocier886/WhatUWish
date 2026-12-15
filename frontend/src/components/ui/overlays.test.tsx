import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { IconButton } from './IconButton';
import { Input } from './Input';
import { Sheet } from './Sheet';

function DialogHarness({ dismissible = true }: { dismissible?: boolean }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button onClick={() => setOpen(true)}>打开对话框</Button>
    <Dialog open={open} onClose={() => setOpen(false)} title="删除会话？"
      description="删除后不可恢复。" dismissible={dismissible}
      footer={<><Button onClick={() => setOpen(false)}>取消</Button><Button variant="danger" onClick={() => setOpen(false)}>删除会话</Button></>}>
      <p>会话与消息将移入回收站。</p>
    </Dialog>
  </>;
}

describe('Dialog', () => {
  it('打开后聚焦首个可操作元素，并有 dialog 语义', async () => {
    const user = userEvent.setup();
    render(<DialogHarness />);
    await user.click(screen.getByRole('button', { name: '打开对话框' }));
    const dialog = screen.getByRole('dialog', { name: '删除会话？' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAccessibleDescription('删除后不可恢复。');
    expect(screen.getByRole('button', { name: '关闭对话框' })).toHaveFocus();
  });

  it('Esc 关闭并把焦点还给触发按钮', async () => {
    const user = userEvent.setup();
    render(<DialogHarness />);
    const trigger = screen.getByRole('button', { name: '打开对话框' });
    await user.click(trigger);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('dismissible=false 时 Esc 与关闭按钮都不能关闭', async () => {
    const user = userEvent.setup();
    render(<DialogHarness dismissible={false} />);
    await user.click(screen.getByRole('button', { name: '打开对话框' }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '关闭对话框' })).toBeDisabled();
  });

  it('Tab 焦点循环限制在面板内', async () => {
    const user = userEvent.setup();
    render(<DialogHarness />);
    await user.click(screen.getByRole('button', { name: '打开对话框' }));
    const buttons = [
      screen.getByRole('button', { name: '关闭对话框' }),
      screen.getByRole('button', { name: '取消' }),
      screen.getByRole('button', { name: '删除会话' }),
    ];
    buttons[2].focus();
    await user.tab();
    expect(buttons[0]).toHaveFocus();
    await user.tab({ shift: true });
    expect(buttons[2]).toHaveFocus();
  });

  it('关闭前焦点已移到面板外时不抢回；面板外控件保持 activeElement', async () => {
    const user = userEvent.setup();
    render(<DialogExternalFocusHarness />);
    const trigger = screen.getByRole('button', { name: '打开对话框' });
    await user.click(trigger);
    expect(screen.getByRole('button', { name: '关闭对话框' })).toHaveFocus();
    const outside = screen.getByRole('textbox', { name: '对话框外的输入' });
    outside.focus();
    expect(outside).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // ModalBase 的 passive cleanup 晚于调用方（composer 等）的焦点转移时，不得抢回触发点。
    await waitFor(() => expect(outside).toHaveFocus());
    expect(trigger).not.toHaveFocus();
  });

  it('输入触发父组件重渲染后焦点保持，关闭仍还原到触发点', async () => {
    const user = userEvent.setup();
    render(<DialogInputHarness />);
    const trigger = screen.getByRole('button', { name: '打开输入对话框' });
    await user.click(trigger);
    const input = screen.getByRole('textbox', { name: '名称' });
    await user.click(input);
    await user.type(input, 'abc');
    expect(input).toHaveFocus();
    expect(input).toHaveValue('abc');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});

/** 关闭对话框的同时由调用方把焦点显式交给面板外的稳定控件（如 composer）。 */
function DialogExternalFocusHarness() {
  const [open, setOpen] = useState(false);
  return <>
    <Button onClick={() => setOpen(true)}>打开对话框</Button>
    <Input label="对话框外的输入" />
    <Dialog open={open} onClose={() => setOpen(false)} title="删除会话？"
      footer={<Button onClick={() => setOpen(false)}>取消</Button>}>
      <p>会话与消息将移入回收站。</p>
    </Dialog>
  </>;
}

function DialogInputHarness() {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  return <>
    <Button onClick={() => setOpen(true)}>打开输入对话框</Button>
    <Dialog open={open} onClose={() => setOpen(false)} title="编辑名称"
      footer={<Button onClick={() => setOpen(false)}>完成</Button>}>
      <Input label="名称" value={value} onChange={(event) => setValue(event.target.value)} />
    </Dialog>
  </>;
}

function SheetHarness() {
  const [open, setOpen] = useState(false);
  return <>
    <Button onClick={() => setOpen(true)}>打开面板</Button>
    <Sheet open={open} onClose={() => setOpen(false)} title="回答 Agent 的问题" footer={<Button onClick={() => setOpen(false)}>提交回答</Button>}>
      <p>问题正文</p>
    </Sheet>
  </>;
}

function SheetInputHarness() {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  return <>
    <Button onClick={() => setOpen(true)}>打开输入面板</Button>
    <Sheet open={open} onClose={() => setOpen(false)} title="补充回答"
      footer={<Button onClick={() => setOpen(false)}>提交回答</Button>}>
      <Input label="补充说明" value={value} onChange={(event) => setValue(event.target.value)} />
    </Sheet>
  </>;
}

describe('Sheet', () => {
  it('渲染为 dialog 语义与关闭面板按钮', async () => {
    const user = userEvent.setup();
    render(<SheetHarness />);
    await user.click(screen.getByRole('button', { name: '打开面板' }));
    expect(screen.getByRole('dialog', { name: '回答 Agent 的问题' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '关闭面板' })).toBeInTheDocument();
    expect(screen.getByText('问题正文')).toBeInTheDocument();
  });

  it('Esc 关闭并还原焦点', async () => {
    const user = userEvent.setup();
    render(<SheetHarness />);
    const trigger = screen.getByRole('button', { name: '打开面板' });
    await user.click(trigger);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('点击遮罩关闭', async () => {
    const user = userEvent.setup();
    render(<SheetHarness />);
    await user.click(screen.getByRole('button', { name: '打开面板' }));
    const overlay = screen.getByRole('dialog').parentElement!;
    fireEvent.mouseDown(overlay);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('输入触发父组件重渲染后焦点保持，关闭仍还原到触发点', async () => {
    const user = userEvent.setup();
    render(<SheetInputHarness />);
    const trigger = screen.getByRole('button', { name: '打开输入面板' });
    await user.click(trigger);
    const input = screen.getByRole('textbox', { name: '补充说明' });
    await user.click(input);
    await user.type(input, 'abc');
    expect(input).toHaveFocus();
    expect(input).toHaveValue('abc');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});

describe('IconButton tooltip', () => {
  it('focus 立即显示并用 aria-describedby 关联，blur 后隐藏', async () => {
    const user = userEvent.setup();
    render(<IconButton label="删除会话" tooltip="删除会话"><span aria-hidden="true">x</span></IconButton>);
    await user.tab();
    const button = screen.getByRole('button', { name: '删除会话' });
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('删除会话');
    expect(button).toHaveAccessibleName('删除会话');
    expect(button).toHaveAttribute('aria-describedby', tooltip.id);
    // 自定义 tooltip 已接管提示，不再输出原生 title 避免双重提示。
    expect(button).not.toHaveAttribute('title');
    await user.tab();
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('390 窄屏右侧按钮的 tooltip 不溢出视口', async () => {
    const user = userEvent.setup();
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    try {
      render(<IconButton label="右侧操作" tooltip="右侧操作"><span aria-hidden="true">+</span></IconButton>);
      const button = screen.getByRole('button', { name: '右侧操作' });
      vi.spyOn(button, 'getBoundingClientRect').mockReturnValue({
        top: 20, left: 360, right: 400, bottom: 60, width: 40, height: 40, x: 360, y: 20, toJSON: () => ({}),
      });
      await user.tab();
      const tooltip = screen.getByRole('tooltip');
      expect(parseFloat(tooltip.style.left)).toBeLessThanOrEqual(390 - 240 - 8);
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
    }
  });

  it('Esc 关闭且焦点留在目标上', async () => {
    const user = userEvent.setup();
    render(<IconButton label="查看详情" tooltip="查看详情"><span aria-hidden="true">i</span></IconButton>);
    await user.tab();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '查看详情' })).toHaveFocus();
  });

  it('hover 在延迟后显示', async () => {
    vi.useFakeTimers();
    try {
      render(<IconButton label="更多操作" tooltip="更多操作" tooltipDelay={400}><span aria-hidden="true">+</span></IconButton>);
      fireEvent.mouseEnter(screen.getByRole('button', { name: '更多操作' }));
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
      act(() => { vi.advanceTimersByTime(450); });
      expect(screen.getByRole('tooltip')).toHaveTextContent('更多操作');
    } finally {
      vi.useRealTimers();
    }
  });
});
