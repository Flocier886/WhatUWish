import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { Dialog } from '@/components/ui';
import type { SessionSummary } from '@/domain/runtime/types';
import { CommandPalette } from './CommandPalette';

const sessions: SessionSummary[] = [
  {
    sessionId: 'session-1', title: '测试会话', archived: false, updatedAt: '2026-12-01T00:00:00Z',
  } as SessionSummary,
];

function PaletteHarness() {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const backgroundRef = useRef<HTMLButtonElement>(null);
  return <div id="root">
    <button ref={triggerRef} type="button" onClick={() => setOpen(true)}>打开命令面板</button>
    <button ref={backgroundRef} type="button">背景操作</button>
    <CommandPalette open={open} onOpenChange={setOpen} sessions={sessions}
      onReturnFocus={() => triggerRef.current?.focus({ preventScroll: true })} />
  </div>;
}

function renderPalette() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <PaletteHarness />
    </MemoryRouter>,
  );
}

function NestedPaletteHarness() {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const returnRef = useRef<HTMLButtonElement>(null);
  return <div id="root">
    {/* jsdom 不实现 inert 焦点拦截；disabled 模拟真实浏览器中 inert #root 内命令触发点 focus 失败。 */}
    <button ref={returnRef} type="button" aria-label="搜索或命令 ⌘K" disabled>搜索或命令 ⌘K</button>
    <button type="button" onClick={() => setPreviewOpen(true)}>打开文件预览</button>
    <Dialog open={previewOpen} onClose={() => setPreviewOpen(false)} title="报告.md">
      <button type="button" onClick={() => setPaletteOpen(true)}>预览内打开命令</button>
      <p>文件预览内容</p>
    </Dialog>
    <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} sessions={sessions}
      onReturnFocus={() => returnRef.current?.focus({ preventScroll: true })} />
  </div>;
}

describe('CommandPalette T-237 焦点陷阱与背景 inert', () => {
  it('Tab/Shift+Tab 留在对话框内，不落到 tabindex=-1 的 option', async () => {
    const user = userEvent.setup();
    renderPalette();
    await user.click(screen.getByRole('button', { name: '打开命令面板' }));
    const dialog = await screen.findByRole('dialog', { name: '搜索或命令' });
    const input = within(dialog).getByRole('combobox', { name: '搜索会话、库或命令' });
    expect(input).toHaveFocus();
    const options = within(dialog).getAllByRole('option');
    expect(options.length).toBeGreaterThan(0);
    for (const option of options) expect(option).toHaveAttribute('tabindex', '-1');

    await user.tab();
    expect(input).toHaveFocus();
    await user.tab({ shift: true });
    expect(input).toHaveFocus();
    expect(options.some((option) => option === document.activeElement)).toBe(false);
  });

  it('打开时背景 root inert + aria-hidden，关闭后恢复并把焦点还给触发点', async () => {
    const user = userEvent.setup();
    const { container } = renderPalette();
    const root = container.querySelector<HTMLElement>('#root')!;
    const trigger = screen.getByRole('button', { name: '打开命令面板' });
    const background = screen.getByRole('button', { name: '背景操作' });
    await user.click(trigger);
    expect(await screen.findByRole('dialog', { name: '搜索或命令' })).toBeInTheDocument();
    expect(root).toHaveAttribute('inert');
    expect(root).toHaveAttribute('aria-hidden', 'true');
    expect(background.closest('[inert]')).not.toBeNull();

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '搜索或命令' })).not.toBeInTheDocument());
    expect(root).not.toHaveAttribute('inert');
    expect(root).not.toHaveAttribute('aria-hidden');
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('T-240：嵌套在文件预览之上时，Esc 关闭命令面板后焦点回到下层模态内而非 inert #root', async () => {
    const user = userEvent.setup();
    const { container } = render(<MemoryRouter initialEntries={['/']}><NestedPaletteHarness /></MemoryRouter>);
    const root = container.querySelector<HTMLElement>('#root')!;
    const rootTrigger = screen.getByRole('button', { name: '搜索或命令 ⌘K' });
    await user.click(screen.getByRole('button', { name: '打开文件预览' }));
    const preview = await screen.findByRole('dialog', { name: '报告.md' });
    expect(root).toHaveAttribute('inert');
    expect(root).toHaveAttribute('aria-hidden', 'true');

    await user.click(within(preview).getByRole('button', { name: '预览内打开命令' }));
    expect(await screen.findByRole('dialog', { name: '搜索或命令' })).toBeInTheDocument();
    const input = screen.getByRole('combobox', { name: '搜索会话、库或命令' });
    expect(input).toHaveFocus();

    fireEvent.keyDown(input, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '搜索或命令' })).not.toBeInTheDocument());
    expect(screen.getByRole('dialog', { name: '报告.md' })).toBeInTheDocument();
    expect(root).toHaveAttribute('inert');
    expect(root).toHaveAttribute('aria-hidden', 'true');
    expect(rootTrigger).not.toHaveFocus();
    expect(within(preview).getByRole('button', { name: '预览内打开命令' })).toHaveFocus();

    const active = document.activeElement;
    fireEvent.keyDown(active as HTMLElement, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '报告.md' })).not.toBeInTheDocument());
    expect(root).not.toHaveAttribute('inert');
    expect(root).not.toHaveAttribute('aria-hidden');
    await waitFor(() => expect(screen.getByRole('button', { name: '打开文件预览' })).toHaveFocus());
  });
});
