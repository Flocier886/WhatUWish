import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { IconButton } from './IconButton';
import { Input } from './Input';
import uiCss from './ui.module.css?raw';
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
    const { container } = render(<DialogExternalFocusHarness />);
    const root = container.querySelector<HTMLElement>('#root')!;
    const trigger = screen.getByRole('button', { name: '打开对话框' });
    const outside = screen.getByRole('textbox', { name: '对话框外的输入' });
    await user.click(trigger);
    expect(screen.getByRole('button', { name: '关闭对话框' })).toHaveFocus();
    expect(root).toHaveAttribute('inert');
    expect(root).toHaveAttribute('aria-hidden', 'true');
    outside.focus();
    expect(outside).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // ModalBase 的 passive cleanup 晚于调用方（composer 等）的焦点转移时，不得抢回触发点。
    await waitFor(() => expect(outside).toHaveFocus());
    expect(trigger).not.toHaveFocus();
    expect(root).not.toHaveAttribute('inert');
    expect(root).not.toHaveAttribute('aria-hidden');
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

  it('T-228：390 窄屏 Dialog 统一为底部面板，Sheet 始终底部面板', () => {
    const mediaIndex = uiCss.indexOf('@media (max-width: 560px)');
    expect(mediaIndex).toBeGreaterThanOrEqual(0);
    const mobile = uiCss.slice(mediaIndex);
    expect(mobile).toMatch(/\.dialog \{[^}]*max-width: 100%;[^}]*border-radius: var\(--radius-overlay\) var\(--radius-overlay\) 0 0;/s);
    expect(mobile).toContain(".overlay[data-kind='dialog'] { align-items: flex-end; padding: 0; }");
    expect(mobile).toMatch(/\.dialogFooter \{[^}]*flex-direction: column-reverse;/s);
    expect(uiCss).toContain(".overlay[data-kind='sheet'] { align-items: flex-end; padding: 0; }");
  });

  it('T-228：Dialog 面板与遮罩带 data-kind，供 390 底部面板选择器命中', async () => {
    const user = userEvent.setup();
    render(<DialogHarness />);
    await user.click(screen.getByRole('button', { name: '打开对话框' }));
    const dialog = screen.getByRole('dialog', { name: '删除会话？' });
    expect(dialog).toHaveAttribute('data-kind', 'dialog');
    expect(dialog.parentElement).toHaveAttribute('data-kind', 'dialog');
  });

  it('T-228：modal=false 停靠面板不锁滚动、不限制 Tab、不输出 aria-modal', async () => {
    const user = userEvent.setup();
    const { container } = render(<DockedPanelHarness />);
    const beforeOverflow = document.body.style.overflow;
    await user.click(screen.getByRole('button', { name: '打开停靠面板' }));
    const panel = screen.getByRole('dialog', { name: '运行详情' });
    expect(panel).not.toHaveAttribute('aria-modal');
    expect(panel).not.toHaveAttribute('aria-labelledby');
    expect(panel.parentElement).not.toBe(document.body);
    expect(document.body.style.overflow).toBe(beforeOverflow);
    expect(container).not.toHaveAttribute('inert');
    expect(container).not.toHaveAttribute('aria-hidden');
    panel.focus();
    await user.tab();
    expect(screen.getByRole('button', { name: '停靠面板内按钮' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: '面板外按钮' })).toHaveFocus();
  });

  it('T-237：Tab/Shift+Tab 跳过 tabindex=-1、hidden 与不可见控件并在 dialog 内循环', async () => {
    const user = userEvent.setup();
    render(<FocusTrapHarness />);
    await user.click(screen.getByRole('button', { name: '打开焦点陷阱' }));
    const close = screen.getByRole('button', { name: '关闭对话框' });
    const visible = screen.getByRole('button', { name: '可见操作' });
    const footer = screen.getByRole('button', { name: '底部确认' });
    expect(close).toHaveFocus();

    await user.tab();
    expect(visible).toHaveFocus();
    await user.tab();
    expect(footer).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();
    await user.tab({ shift: true });
    expect(footer).toHaveFocus();
    await user.tab({ shift: true });
    expect(visible).toHaveFocus();
    await user.tab({ shift: true });
    expect(close).toHaveFocus();
  });

  it('T-237：modal 弹层背景应用 inert + aria-hidden 并按多层栈恢复原值', async () => {
    const user = userEvent.setup();
    const root = document.createElement('div');
    root.id = 'root';
    root.setAttribute('aria-hidden', 'false');
    root.setAttribute('data-testid', 'app-root');
    document.body.appendChild(root);
    try {
      render(<StackedDialogsHarness />, { container: root });
      const openFirst = screen.getByRole('button', { name: '打开第一层' });
      await user.click(openFirst);
      expect(screen.getByRole('dialog', { name: '第一层' })).toBeInTheDocument();
      expect(root).toHaveAttribute('inert');
      expect(root).toHaveAttribute('aria-hidden', 'true');

      await user.click(screen.getByRole('button', { name: '打开第二层' }));
      expect(screen.getByRole('dialog', { name: '第二层' })).toBeInTheDocument();
      expect(root).toHaveAttribute('inert');
      expect(root).toHaveAttribute('aria-hidden', 'true');

      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '第二层' })).not.toBeInTheDocument());
      expect(root).toHaveAttribute('inert');
      expect(root).toHaveAttribute('aria-hidden', 'true');
      expect(screen.getByRole('dialog', { name: '第一层' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '打开第二层' })).toHaveFocus();

      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '第一层' })).not.toBeInTheDocument());
      expect(root).not.toHaveAttribute('inert');
      // 原值 aria-hidden="false" 按保存值恢复，而不是简单移除。
      expect(root).toHaveAttribute('aria-hidden', 'false');
      await waitFor(() => expect(openFirst).toHaveFocus());
    } finally {
      cleanup();
      root.remove();
    }
  });

  it('T-240：上层模态关闭且仍有下层模态时，焦点恢复进下层而非 inert #root', async () => {
    const user = userEvent.setup();
    render(<NestedPreventedCloseHarness />);
    const inertTarget = screen.getByRole('button', { name: '背景触发点' });
    await user.click(screen.getByRole('button', { name: '打开下层' }));
    const lower = await screen.findByRole('dialog', { name: '下层' });
    await user.click(within(lower).getByRole('button', { name: '打开上层' }));
    expect(screen.getByRole('dialog', { name: '上层' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '上层' })).not.toBeInTheDocument());
    expect(screen.getByRole('dialog', { name: '下层' })).toBeInTheDocument();
    expect(within(lower).getByRole('button', { name: '打开上层' })).toHaveFocus();
    expect(inertTarget).not.toHaveFocus();
  });

  it('T-240：嵌套关闭时原焦点不在下层，则落到下层首个可聚焦项', async () => {
    const user = userEvent.setup();
    render(<NestedFallbackFocusHarness />);
    const lower = await screen.findByRole('dialog', { name: '下层' });
    const closeLower = within(lower).getByRole('button', { name: '关闭对话框' });
    expect(closeLower).toHaveFocus();
    (document.activeElement as HTMLElement).blur();
    fireEvent.click(screen.getByTestId('program-open-upper'));
    expect(screen.getByRole('dialog', { name: '上层' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '上层' })).not.toBeInTheDocument());
    expect(screen.getByRole('dialog', { name: '下层' })).toBeInTheDocument();
    expect(closeLower).toHaveFocus();
  });

  it('T-240：下层模态没有可聚焦控件时，焦点落到 dialog 自身 tabIndex=-1', async () => {
    const user = userEvent.setup();
    render(<NestedNoControlHarness />);
    const lower = await screen.findByRole('dialog', { name: '无控件下层' });
    expect(lower).toHaveFocus();
    (document.activeElement as HTMLElement).blur();
    fireEvent.click(screen.getByTestId('program-open-upper'));
    expect(screen.getByRole('dialog', { name: '上层' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '上层' })).not.toBeInTheDocument());
    expect(screen.getByRole('dialog', { name: '无控件下层' })).toHaveFocus();
  });

  it('T-237：previousFocus 卸载后使用 fallbackFocusRef，所有关闭路径归还焦点', async () => {
    const user = userEvent.setup();
    render(<FallbackFocusHarness />);
    const fallback = screen.getByRole('button', { name: '稳定回退' });
    await user.click(screen.getByRole('button', { name: '打开并卸载触发点' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(fallback).toHaveFocus();
  });

  it('T-237：关闭按钮关闭对话框后焦点回触发点', async () => {
    const user = userEvent.setup();
    render(<DialogHarness />);
    const trigger = screen.getByRole('button', { name: '打开对话框' });
    await user.click(trigger);
    await user.click(screen.getByRole('button', { name: '关闭对话框' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});

function DockedPanelHarness() {
  const [open, setOpen] = useState(false);
  return <div>
    <button type="button" onClick={() => setOpen(true)}>打开停靠面板</button>
    <Dialog open={open} modal={false} portal={false} overlay={false} chrome="none"
      className="docked-panel" ariaLabel="运行详情" title="运行详情" onClose={() => setOpen(false)}>
      <button type="button" onClick={() => setOpen(false)}>停靠面板内按钮</button>
    </Dialog>
    <button type="button" onClick={() => undefined}>面板外按钮</button>
  </div>;
}

/** 关闭对话框的同时由调用方把焦点显式交给面板外的稳定控件（如 composer）。 */
function DialogExternalFocusHarness() {
  const [open, setOpen] = useState(false);
  return <div id="root">
    <Button onClick={() => setOpen(true)}>打开对话框</Button>
    <Input label="对话框外的输入" />
    <Dialog open={open} onClose={() => setOpen(false)} title="删除会话？"
      footer={<Button onClick={() => setOpen(false)}>取消</Button>}>
      <p>会话与消息将移入回收站。</p>
    </Dialog>
  </div>;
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

function FocusTrapHarness() {
  const [open, setOpen] = useState(false);
  return <>
    <Button onClick={() => setOpen(true)}>打开焦点陷阱</Button>
    <Dialog open={open} onClose={() => setOpen(false)} title="焦点陷阱"
      footer={<>
        <Button onClick={() => setOpen(false)}>底部确认</Button>
        <button type="button" hidden>隐藏尾部操作</button>
        <div inert><button type="button">inert 尾部操作</button></div>
        <div style={{ display: 'none' }}><button type="button">display none 尾部操作</button></div>
        <div style={{ visibility: 'hidden' }}><button type="button">visibility hidden 尾部操作</button></div>
      </>}>
      <button type="button" tabIndex={-1}>不可 Tab 项</button>
      <button type="button" onClick={() => setOpen(false)}>可见操作</button>
    </Dialog>
  </>;
}

function StackedDialogsHarness() {
  const [first, setFirst] = useState(false);
  const [second, setSecond] = useState(false);
  return <>
    <Button onClick={() => setFirst(true)}>打开第一层</Button>
    <Dialog open={first} onClose={() => setFirst(false)} title="第一层">
      <Button onClick={() => setSecond(true)}>打开第二层</Button>
    </Dialog>
    <Dialog open={second} onClose={() => setSecond(false)} title="第二层">
      <p>第二层内容</p>
    </Dialog>
  </>;
}

function NestedPreventedCloseHarness() {
  const [lowerOpen, setLowerOpen] = useState(false);
  const [upperOpen, setUpperOpen] = useState(false);
  const inertTargetRef = useRef<HTMLButtonElement>(null);
  return <div id="root">
    <button type="button" onClick={() => setLowerOpen(true)}>打开下层</button>
    {/* jsdom 不实现 inert 焦点拦截；disabled 模拟真实浏览器中 inert #root 内触发点 focus 失败。 */}
    <button ref={inertTargetRef} type="button" disabled>背景触发点</button>
    <Dialog open={lowerOpen} onClose={() => setLowerOpen(false)} title="下层">
      <button type="button" onClick={() => setUpperOpen(true)}>打开上层</button>
    </Dialog>
    <Dialog open={upperOpen} onClose={() => setUpperOpen(false)} title="上层"
      onCloseAutoFocus={(event) => { event.preventDefault(); inertTargetRef.current?.focus(); }}>
      <p>上层内容</p>
    </Dialog>
  </div>;
}

function NestedFallbackFocusHarness() {
  const [lowerOpen, setLowerOpen] = useState(true);
  const [upperOpen, setUpperOpen] = useState(false);
  return <div id="root">
    <button type="button" data-testid="program-open-upper" onClick={() => setUpperOpen(true)}>程序性打开上层</button>
    <Dialog open={lowerOpen} onClose={() => setLowerOpen(false)} title="下层">
      <p>下层内容</p>
    </Dialog>
    <Dialog open={upperOpen} onClose={() => setUpperOpen(false)} title="上层">
      <p>上层内容</p>
    </Dialog>
  </div>;
}

function NestedNoControlHarness() {
  const [lowerOpen, setLowerOpen] = useState(true);
  const [upperOpen, setUpperOpen] = useState(false);
  return <div id="root">
    <button type="button" data-testid="program-open-upper" onClick={() => setUpperOpen(true)}>程序性打开上层</button>
    <Dialog open={lowerOpen} onClose={() => setLowerOpen(false)} chrome="none" ariaLabel="无控件下层">
      <p>无控件下层内容</p>
    </Dialog>
    <Dialog open={upperOpen} onClose={() => setUpperOpen(false)} title="上层">
      <p>上层内容</p>
    </Dialog>
  </div>;
}

function FallbackFocusHarness() {
  const [open, setOpen] = useState(false);
  const fallbackRef = useRef<HTMLButtonElement>(null);
  return <>
    {!open && <Button onClick={() => setOpen(true)}>打开并卸载触发点</Button>}
    <button ref={fallbackRef} type="button">稳定回退</button>
    <Dialog open={open} onClose={() => setOpen(false)} title="需要确认" fallbackFocusRef={fallbackRef}>
      <p>触发点已卸载。</p>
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
    const trigger = screen.getByRole('button', { name: '打开面板' });
    await user.click(trigger);
    const overlay = screen.getByRole('dialog').parentElement!;
    fireEvent.mouseDown(overlay);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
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
