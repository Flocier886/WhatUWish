import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { SessionSummary } from '@/domain/runtime/types';
import { DeleteSessionDialog } from './DeleteSessionDialog';

const session: SessionSummary = {
  sessionId: 'session-1',
  title: '课程反馈行动建议',
  updatedAt: '2026-12-02T00:00:00Z',
  runCount: 1,
  messageCount: 2,
};

function Harness({ error, confirmThenDeleting = false }: { error?: unknown; confirmThenDeleting?: boolean }) {
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const onConfirm = vi.fn(() => { if (confirmThenDeleting) setDeleting(true); });
  const onCancel = vi.fn(() => { setOpen(false); });
  return <>
    <button type="button" onClick={() => setOpen(true)}>打开删除确认</button>
    {open && <DeleteSessionDialog session={session}
      impact={{ runCount: 1, fileCount: 2, artifactCount: 1 }}
      deleting={deleting} error={error} onConfirm={onConfirm} onCancel={onCancel} />}
  </>;
}

describe('DeleteSessionDialog', () => {
  it('使用 danger 语义的标准 Dialog，默认焦点在取消，关闭后焦点回触发点', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: '打开删除确认' });
    await user.click(trigger);

    const dialog = await screen.findByRole('dialog', { name: '删除会话？' });
    expect(dialog).toHaveAttribute('data-tone', 'danger');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(within(dialog).getByText('课程反馈行动建议')).toBeInTheDocument();
    expect(within(dialog).getByText('将删除 1 次运行、2 个文件与 1 个产物。此操作不可恢复。')).toBeInTheDocument();
    const cancel = within(dialog).getByRole('button', { name: '取消' });
    expect(cancel).toHaveFocus();
    expect(within(dialog).getByRole('button', { name: '删除会话' })).toHaveAttribute('data-variant', 'danger');

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it('P1-1：390 移动抽屉上层叠提升，遮罩带 elevated 标记且背景 inert/焦点仍在 dialog', async () => {
    const user = userEvent.setup();
    const { container } = render(<Harness />);
    container.id = 'root';
    await user.click(screen.getByRole('button', { name: '打开删除确认' }));
    const dialog = await screen.findByRole('dialog', { name: '删除会话？' });
    const overlay = dialog.parentElement;
    expect(overlay).not.toBeNull();
    expect(overlay).toHaveAttribute('data-elevated', 'true');
    expect(overlay).toHaveAttribute('data-kind', 'dialog');
    // 背景兄弟节点 inert 且 aria-hidden，点击/焦点无法穿透。
    expect(container).toHaveAttribute('inert');
    expect(container).toHaveAttribute('aria-hidden', 'true');
    expect(within(dialog).getByRole('button', { name: '取消' })).toHaveFocus();
    await user.keyboard('{Tab}');
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(container).not.toHaveAttribute('inert');
    expect(container).not.toHaveAttribute('aria-hidden');
  });

  it('取消按钮关闭并把焦点还给触发点；失败时留在对话框内显示原因', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Harness />);
    const trigger = screen.getByRole('button', { name: '打开删除确认' });
    await user.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: '删除会话？' });
    await user.click(within(dialog).getByRole('button', { name: '取消' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();

    rerender(<Harness error={new Error('网络不可用，删除未执行。')} />);
    await user.click(trigger);
    const failedDialog = await screen.findByRole('dialog', { name: '删除会话？' });
    expect(await within(failedDialog).findByText('网络不可用，删除未执行。')).toBeInTheDocument();
    expect(failedDialog).toBeInTheDocument();
  });

  it('deleting=true 时不可被 Esc/遮罩/关闭按钮误关，按钮显示正在删除且禁用', async () => {
    const user = userEvent.setup();
    render(<Harness confirmThenDeleting />);
    await user.click(screen.getByRole('button', { name: '打开删除确认' }));
    const dialog = await screen.findByRole('dialog', { name: '删除会话？' });
    const confirm = within(dialog).getByRole('button', { name: '删除会话' });
    await user.click(confirm);

    const deletingDialog = screen.getByRole('dialog', { name: '删除会话？' });
    expect(within(deletingDialog).getByRole('button', { name: '正在删除…' })).toBeDisabled();
    expect(within(deletingDialog).getByRole('button', { name: '取消' })).toBeDisabled();
    expect(within(deletingDialog).getByRole('button', { name: '关闭对话框' })).toBeDisabled();

    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: '删除会话？' })).toBeInTheDocument();
    fireEvent.mouseDown(deletingDialog.parentElement!);
    expect(screen.getByRole('dialog', { name: '删除会话？' })).toBeInTheDocument();
  });

  it('T-237：原触发器已卸载时使用 fallbackFocusRef 归还焦点', async () => {
    const user = userEvent.setup();
    render(<FallbackHarness />);
    const fallback = screen.getByRole('button', { name: '新建对话' });
    await user.click(screen.getByRole('button', { name: '打开并卸载删除触发点' }));
    const dialog = await screen.findByRole('dialog', { name: '删除会话？' });
    await user.click(within(dialog).getByRole('button', { name: '取消' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(fallback).toHaveFocus();
  });
});

function FallbackHarness() {
  const [open, setOpen] = useState(false);
  const fallbackRef = useRef<HTMLButtonElement>(null);
  return <>
    {!open && <button type="button" onClick={() => setOpen(true)}>打开并卸载删除触发点</button>}
    <button ref={fallbackRef} type="button">新建对话</button>
    {open && <DeleteSessionDialog session={session}
      impact={{ runCount: 1, fileCount: 2, artifactCount: 1 }} deleting={false}
      fallbackFocusRef={fallbackRef} onConfirm={vi.fn()} onCancel={() => setOpen(false)} />}
  </>;
}
