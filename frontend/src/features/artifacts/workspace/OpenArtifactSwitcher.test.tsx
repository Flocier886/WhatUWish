import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import * as Dialog from '@radix-ui/react-dialog';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { useRef, useState, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ArtifactReference, RunSummary } from '@/domain/runtime/types';
import { buildBrowserItems } from './artifactBrowserModel';
import { OpenArtifactSwitcher } from './OpenArtifactSwitcher';
import styles from './OpenArtifactSwitcher.module.css';

const run: RunSummary = {
  runId: 'run-1', sessionId: 's-1', requestId: 'r-1', agentId: 'a-1', task: '整理产物',
  status: 'COMPLETED', startedAt: '2026-12-12T00:00:00Z',
};

function artifact(id: string, name: string): ArtifactReference {
  return {
    artifactId: id,
    runId: 'run-1',
    reference: `ref:${id}`,
    name,
    artifactType: 'file',
    mimeType: 'text/plain',
    size: 10,
    visibility: 'VISIBLE',
    accessState: 'AVAILABLE',
    previewSupported: true,
    downloadSupported: true,
    preview: { kind: 'text', schemaVersion: 'v1' },
  };
}

const items = buildBrowserItems(
  [artifact('a', 'a.md'), artifact('b', 'b.md')],
  { 'run-1': run },
  undefined,
);

function SwitcherHost() {
  const triggerRef = useRef<HTMLButtonElement>(null);
  return <>
    <button ref={triggerRef} type="button">已打开 2</button>
    <OpenArtifactSwitcher
      open
      triggerRef={triggerRef}
      tabs={items}
      activeKey="run-1:a"
      draftKeys={new Set(['run-1:b'])}
      onClose={vi.fn()}
      onActivate={vi.fn()}
      onCloseTab={vi.fn()}
      onCloseOthers={vi.fn()}
      onCloseAll={vi.fn()}
    />
  </>;
}

function HostDialog({ children }: { children: ReactNode }) {
  return <div
    role="dialog"
    aria-modal="true"
    className="wb-inspector-panel"
    style={{ position: 'fixed', zIndex: 70 }}
  >{children}</div>;
}

function InteractiveSwitcherHarness(props: {
  onActivate?: (item: (typeof items)[number]) => void;
  onCloseTab?: (item: (typeof items)[number]) => void;
  onCloseOthers?: () => void;
  onCloseAll?: () => void;
  onClose?: () => void;
}) {
  const [open, setOpen] = useState(true);
  const triggerRef = useRef<HTMLButtonElement>(null);
  return <HostDialog>
    <button ref={triggerRef} type="button" onClick={() => setOpen((value) => !value)}>已打开 2</button>
    <OpenArtifactSwitcher
      open={open}
      triggerRef={triggerRef}
      tabs={items}
      activeKey="run-1:a"
      draftKeys={new Set(['run-1:b'])}
      onClose={() => { props.onClose?.(); setOpen(false); }}
      onActivate={(item) => { props.onActivate?.(item); setOpen(false); }}
      onCloseTab={(item) => { props.onCloseTab?.(item); }}
      onCloseOthers={() => { props.onCloseOthers?.(); }}
      onCloseAll={() => { props.onCloseAll?.(); }}
    />
  </HostDialog>;
}

function mockMatchMedia(compact: boolean) {
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    matches: compact && query.includes('max-width: 640px'),
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  return () => { window.matchMedia = original; };
}

async function seriousOrCriticalViolations() {
  const results = await axe.run(document.body, {
    rules: { 'color-contrast': { enabled: false } },
  });
  return results.violations.filter((violation) => (
    violation.impact === 'serious' || violation.impact === 'critical'
  ));
}

describe('OpenArtifactSwitcher 可访问性（T-20261214-201 FAIL-3）', () => {
  it('1440 浮层：行主按钮可访问名称包含可见名称+类型+状态，axe serious/critical = 0', async () => {
    const restore = mockMatchMedia(false);
    try {
      render(<SwitcherHost />);
      const dialog = screen.getByRole('dialog', { name: '已打开的产物' });
      expect(dialog).toHaveAttribute('aria-modal', 'false');
      const popover = document.querySelector<HTMLElement>('[data-artifact-switcher="popover"]');
      expect(popover?.parentElement).toBe(document.body);
      const rows = within(dialog).getAllByRole('listitem');
      expect(rows).toHaveLength(2);

      const currentMain = within(rows[0]).getAllByRole('button')[0];
      await waitFor(() => expect(currentMain).toHaveFocus());
      expect(currentMain).toHaveAttribute('aria-current', 'true');
      expect(currentMain).not.toHaveAttribute('aria-label');
      expect(currentMain).toHaveAccessibleName(/a\.md.*Text.*当前查看/);

      const draftMain = within(rows[1]).getAllByRole('button')[0];
      expect(draftMain).toHaveAccessibleName(/b\.md.*Text.*有未提交的草稿/);

      expect(await seriousOrCriticalViolations()).toEqual([]);
    } finally {
      restore();
    }
  });

  it('390 sheet：同样无 aria-label 失配，axe serious/critical = 0', async () => {
    const restore = mockMatchMedia(true);
    try {
      render(<SwitcherHost />);
      const dialog = await waitFor(() => {
        const node = screen.getByRole('dialog', { name: '已打开的产物' });
        expect(node).toHaveAttribute('aria-modal', 'true');
        return node;
      });
      expect(document.querySelector('[data-artifact-switcher="sheet"]')).not.toBeNull();
      const rows = within(dialog).getAllByRole('listitem');
      for (const row of rows) {
        expect(within(row).getAllByRole('button')).toHaveLength(2);
        const main = within(row).getAllByRole('button')[0];
        const visibleName = row.querySelector('strong')?.textContent ?? '';
        const visibleMeta = row.querySelector('small')?.textContent ?? '';
        expect(main).not.toHaveAttribute('aria-label');
        expect(main).toHaveAccessibleName(new RegExp(`${visibleName.replace('.', '\\.')}.*${visibleMeta.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
      }
      expect(await seriousOrCriticalViolations()).toEqual([]);
    } finally {
      restore();
    }
  });

  it('R5：sheet 打开时不新增第二个 banner landmark，标题仍作为 dialog 可访问名称', async () => {
    const restore = mockMatchMedia(true);
    try {
      render(<><header>工作台顶栏</header><SwitcherHost /></>);
      const dialog = await screen.findByRole('dialog', { name: '已打开的产物' });
      expect(screen.getAllByRole('banner')).toHaveLength(1);
      expect(within(dialog).queryByRole('banner')).toBeNull();
      expect(within(dialog).getByText('已打开的产物')).toHaveAttribute('id', 'open-artifact-switcher-title');

      const results = await axe.run(document.body, {
        runOnly: { type: 'rule', values: ['landmark-no-duplicate-banner', 'landmark-unique'] },
      });
      expect(results.violations).toEqual([]);
    } finally {
      restore();
    }
  });
});

describe('OpenArtifactSwitcher 390 sheet 遮挡与焦点（T-20261214-211 FAIL-5）', () => {
  it('compact portal 挂入宿主 Dialog，层级高于宿主 scrim/panel，焦点进入当前行且 Tab 不离开 sheet', async () => {
    const restore = mockMatchMedia(true);
    try {
      const user = userEvent.setup();
      render(<HostDialog><SwitcherHost /></HostDialog>);
      const host = document.querySelector<HTMLElement>('.wb-inspector-panel');
      const sheet = await waitFor(() => {
        const node = document.querySelector<HTMLElement>('[data-artifact-switcher="sheet"]');
        expect(node).not.toBeNull();
        return node!;
      });
      expect(sheet.parentElement).toBe(host);
      expect(sheet).toHaveClass(styles.compactRoot);
      expect(Number.isFinite(Number(getComputedStyle(sheet).zIndex))).toBe(true);
      expect(Number(getComputedStyle(sheet).zIndex)).toBeGreaterThan(70);

      const dialog = screen.getByRole('dialog', { name: '已打开的产物' });
      const panel = dialog;
      const rows = within(dialog).getAllByRole('listitem');
      const currentMain = within(rows[0]).getAllByRole('button')[0];
      const currentClose = within(rows[0]).getAllByRole('button')[1];
      const nextMain = within(rows[1]).getAllByRole('button')[0];
      const nextClose = within(rows[1]).getAllByRole('button')[1];
      const headerClose = within(dialog).getByRole('button', { name: '关闭打开列表' });
      const closeOthers = within(dialog).getByRole('button', { name: '关闭其他标签' });
      const closeAll = within(dialog).getByRole('button', { name: '关闭全部标签' });

      await waitFor(() => expect(currentMain).toHaveFocus());
      await user.tab();
      expect(currentClose).toHaveFocus();
      await user.tab();
      expect(nextMain).toHaveFocus();
      await user.tab();
      expect(nextClose).toHaveFocus();
      await user.tab();
      expect(closeOthers).toHaveFocus();
      await user.tab();
      expect(closeAll).toHaveFocus();
      // 末尾 Tab 回到 sheet 第一个控件，而不是被宿主 FocusScope 弹回宿主标题/按钮。
      await user.tab();
      expect(headerClose).toHaveFocus();
      expect(panel.contains(document.activeElement)).toBe(true);
      // Shift+Tab 从第一个控件回到最后一个控件。
      await user.tab({ shift: true });
      expect(closeAll).toHaveFocus();
      expect(panel.contains(document.activeElement)).toBe(true);
    } finally {
      restore();
    }
  });

  it('compact 找不到宿主 dialog 时回退 document.body', async () => {
    const restore = mockMatchMedia(true);
    try {
      render(<SwitcherHost />);
      const sheet = await waitFor(() => {
        const node = document.querySelector<HTMLElement>('[data-artifact-switcher="sheet"]');
        expect(node).not.toBeNull();
        return node!;
      });
      expect(sheet.parentElement).toBe(document.body);
    } finally {
      restore();
    }
  });

  it('真实点击行主按钮/行关闭/footer/关闭按钮触发对应回调，Esc 关闭并归还触发按钮焦点', async () => {
    const restore = mockMatchMedia(true);
    try {
      const user = userEvent.setup();
      const onActivate = vi.fn();
      const onCloseTab = vi.fn();
      const onCloseOthers = vi.fn();
      const onCloseAll = vi.fn();
      render(<InteractiveSwitcherHarness
        onActivate={onActivate}
        onCloseTab={onCloseTab}
        onCloseOthers={onCloseOthers}
        onCloseAll={onCloseAll}
      />);
      const dialog = await screen.findByRole('dialog', { name: '已打开的产物' });
      const rows = within(dialog).getAllByRole('listitem');
      const currentMain = within(rows[0]).getAllByRole('button')[0];
      await waitFor(() => expect(currentMain).toHaveFocus());

      await user.click(within(rows[1]).getAllByRole('button')[1]);
      expect(onCloseTab).toHaveBeenCalledWith(items[1]);
      await user.click(within(dialog).getByRole('button', { name: '关闭其他标签' }));
      expect(onCloseOthers).toHaveBeenCalledTimes(1);
      await user.click(within(dialog).getByRole('button', { name: '关闭全部标签' }));
      expect(onCloseAll).toHaveBeenCalledTimes(1);

      const trigger = screen.getByRole('button', { name: '已打开 2' });
      fireEvent.keyDown(window, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '已打开的产物' })).not.toBeInTheDocument());
      await waitFor(() => expect(trigger).toHaveFocus());

      // 重新打开后点击行主按钮与关闭按钮均触发回调。
      const reopen = await user.click(trigger);
      void reopen;
      const reopened = await screen.findByRole('dialog', { name: '已打开的产物' });
      const reopenedRows = within(reopened).getAllByRole('listitem');
      await user.click(within(reopenedRows[1]).getAllByRole('button')[0]);
      expect(onActivate).toHaveBeenCalledWith(items[1]);
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '已打开的产物' })).not.toBeInTheDocument());

      // sheet 头部关闭按钮同样命中并归还焦点。
      await user.click(trigger);
      const headerDialog = await screen.findByRole('dialog', { name: '已打开的产物' });
      await user.click(within(headerDialog).getByRole('button', { name: '关闭打开列表' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '已打开的产物' })).not.toBeInTheDocument());
      await waitFor(() => expect(trigger).toHaveFocus());
    } finally {
      restore();
    }
  });

  it('scrim 外点关闭 sheet 并归还触发按钮焦点', async () => {
    const restore = mockMatchMedia(true);
    try {
      render(<InteractiveSwitcherHarness />);
      await screen.findByRole('dialog', { name: '已打开的产物' });
      const sheet = document.querySelector<HTMLElement>('[data-artifact-switcher="sheet"]')!;
      const scrim = sheet.firstElementChild as HTMLElement;
      fireEvent.mouseDown(scrim);
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '已打开的产物' })).not.toBeInTheDocument());
      const trigger = screen.getByRole('button', { name: '已打开 2' });
      await waitFor(() => expect(trigger).toHaveFocus());
    } finally {
      restore();
    }
  });

  it('宿主是真实 Radix Dialog 时，焦点/鼠标进入 sheet 不被 FocusScope 弹回', async () => {
    const restore = mockMatchMedia(true);
    try {
      const user = userEvent.setup();
      function RadixHost() {
        const [open, setOpen] = useState(true);
        const triggerRef = useRef<HTMLButtonElement>(null);
        return <Dialog.Root open modal>
          <Dialog.Portal>
            <Dialog.Overlay data-testid="host-scrim" />
            <Dialog.Content className="wb-inspector-panel" aria-describedby={undefined}
              style={{ position: 'fixed', zIndex: 70 }}>
              <Dialog.Title>宿主检查器</Dialog.Title>
              <button ref={triggerRef} type="button">已打开 2</button>
              <OpenArtifactSwitcher
                open={open}
                triggerRef={triggerRef}
                tabs={items}
                activeKey="run-1:a"
                onClose={() => setOpen(false)}
                onActivate={vi.fn()}
                onCloseTab={vi.fn()}
                onCloseOthers={vi.fn()}
                onCloseAll={vi.fn()}
              />
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>;
      }
      render(<RadixHost />);
      const hostDialog = document.querySelector<HTMLElement>('.wb-inspector-panel');
      const dialog = await screen.findByRole('dialog', { name: '已打开的产物' });
      await waitFor(() => expect(hostDialog?.contains(dialog)).toBe(true));
      const rows = within(dialog).getAllByRole('listitem');
      const currentMain = within(rows[0]).getAllByRole('button')[0];
      await waitFor(() => expect(currentMain).toHaveFocus());
      // 等宿主 FocusScope 的 focusin/focusout 处理跑完，确认焦点不被弹回标题/宿主按钮。
      await new Promise((resolve) => { window.setTimeout(resolve, 30); });
      expect(currentMain).toHaveFocus();
      expect(hostDialog?.contains(document.activeElement)).toBe(true);
      await user.tab();
      expect(within(rows[0]).getAllByRole('button')[1]).toHaveFocus();
      const nextMain = within(rows[1]).getAllByRole('button')[0];
      await user.click(nextMain);
      expect(nextMain).toHaveFocus();
      expect(dialog.contains(document.activeElement)).toBe(true);
    } finally {
      restore();
    }
  });
});
