import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Button } from './Button';
import { DropdownMenu, DropdownMenuItem } from './DropdownMenu';

function MenuHarness({ onSelect = vi.fn(), disabled = true }: { onSelect?: (id: string) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button onClick={() => undefined}>外部按钮</Button>
    <DropdownMenu open={open} onOpenChange={setOpen} label="测试菜单"
      trigger={(triggerProps) => <Button {...triggerProps}>打开菜单</Button>}>
      <DropdownMenuItem onSelect={() => onSelect('one')}>第一项</DropdownMenuItem>
      <DropdownMenuItem disabled={disabled} disabledReason="暂不可用" onSelect={() => onSelect('two')}>第二项</DropdownMenuItem>
      <DropdownMenuItem selected onSelect={() => onSelect('three')}>第三项</DropdownMenuItem>
    </DropdownMenu>
  </>;
}

async function openMenu() {
  const user = userEvent.setup();
  const trigger = screen.getByRole('button', { name: '打开菜单' });
  await user.click(trigger);
  const menu = screen.getByRole('menu', { name: '测试菜单' });
  return { user, trigger, menu };
}

describe('DropdownMenu', () => {
  it('触发器有 menu 语义，打开后 portal 到 body 并聚焦首项，选中项 aria-current', async () => {
    render(<MenuHarness />);
    const trigger = screen.getByRole('button', { name: '打开菜单' });
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).not.toHaveAttribute('aria-controls');

    const { menu } = await openMenu();
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(trigger).toHaveAttribute('aria-controls', menu.id);
    expect(menu.parentElement).toBe(document.body);
    expect(within(menu).getAllByRole('menuitem')).toHaveLength(3);
    expect(within(menu).getByRole('menuitem', { name: '第一项' })).toHaveFocus();
    expect(within(menu).getByRole('menuitem', { name: '第三项' })).toHaveAttribute('aria-current', 'true');
    expect(within(menu).getByRole('menuitem', { name: /第二项/ })).toHaveAttribute('aria-disabled', 'true');
    expect(within(menu).getByText('暂不可用')).toBeInTheDocument();
  });

  it('Arrow/Home/End 在可用项间循环并跳过禁用项', async () => {
    render(<MenuHarness />);
    const { user, menu } = await openMenu();
    const first = within(menu).getByRole('menuitem', { name: '第一项' });
    const third = within(menu).getByRole('menuitem', { name: /第三项/ });
    expect(first).toHaveFocus();

    await user.keyboard('{ArrowDown}');
    expect(third).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(first).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(third).toHaveFocus();
    await user.keyboard('{Home}');
    expect(first).toHaveFocus();
    await user.keyboard('{End}');
    expect(third).toHaveFocus();
  });

  it('Esc 关闭菜单并把焦点还给触发按钮', async () => {
    render(<MenuHarness />);
    const { user, trigger } = await openMenu();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();
  });

  it('点击外部关闭菜单且不把焦点抢回触发点', async () => {
    render(<MenuHarness />);
    const { user, trigger } = await openMenu();
    const outside = screen.getByRole('button', { name: '外部按钮' });
    await user.click(outside);
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    expect(outside).toHaveFocus();
    expect(trigger).not.toHaveFocus();
  });

  it('T-237：外点落在非交互区域且焦点落 body 时回到 trigger', async () => {
    render(<MenuHarness />);
    const { trigger } = await openMenu();
    const outside = document.createElement('div');
    document.body.appendChild(outside);
    try {
      fireEvent.mouseDown(outside);
      await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
      await waitFor(() => expect(trigger).toHaveFocus());
    } finally {
      outside.remove();
    }
  });

  it('选择菜单项调用回调、关闭并归还触发点焦点', async () => {
    const onSelect = vi.fn();
    render(<MenuHarness onSelect={onSelect} />);
    const { user, trigger, menu } = await openMenu();
    await user.click(within(menu).getByRole('menuitem', { name: '第一项' }));
    expect(onSelect).toHaveBeenCalledWith('one');
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it('禁用项不可选中也不进入键盘焦点序列', async () => {
    const onSelect = vi.fn();
    render(<MenuHarness onSelect={onSelect} />);
    const { user, trigger, menu } = await openMenu();
    const disabledItem = within(menu).getByRole('menuitem', { name: /第二项/ });
    expect(disabledItem).toBeDisabled();
    expect(disabledItem).toHaveAttribute('title', '暂不可用');
    fireEvent.click(disabledItem);
    expect(onSelect).not.toHaveBeenCalled();

    // 关闭后从触发器 ArrowDown 重新打开时也只聚焦首项。
    await user.keyboard('{Escape}');
    expect(trigger).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(await screen.findByRole('menu', { name: '测试菜单' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '第一项' })).toHaveFocus();
  });

  it('panelExtras 位于 role=menu 外的同层面板内，仍参与方向键漫游', async () => {
    const user = userEvent.setup();
    function ExtrasHarness() {
      const [open, setOpen] = useState(false);
      return <DropdownMenu open={open} onOpenChange={setOpen} label="测试面板"
        panelClassName="test-panel" autoFocus={false} itemTabIndex={0}
        itemSelector="button:not([disabled])"
        panelExtras={<button type="button">额外操作</button>}
        trigger={(triggerProps) => <Button {...triggerProps}>打开面板</Button>}>
        <DropdownMenuItem>第一项</DropdownMenuItem>
      </DropdownMenu>;
    }
    render(<ExtrasHarness />);
    const trigger = screen.getByRole('button', { name: '打开面板' });
    await user.click(trigger);
    const menu = screen.getByRole('menu', { name: '测试面板' });
    const extra = screen.getByRole('button', { name: '额外操作' });
    expect(menu).not.toContainElement(extra);
    expect(extra.closest('.test-panel')).not.toBeNull();

    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: '第一项' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(extra).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });
});
