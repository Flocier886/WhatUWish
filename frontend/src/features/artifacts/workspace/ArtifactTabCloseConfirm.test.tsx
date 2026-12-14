import { render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import styles from './ArtifactTabCloseConfirm.module.css';
import { ArtifactTabCloseConfirm } from './ArtifactTabCloseConfirm';

function Host({ position, children }: { position: 'fixed' | 'relative'; children: ReactNode }) {
  return <div role="dialog" aria-modal="true" className="wb-inspector-panel"
    style={{ position, zIndex: position === 'fixed' ? 70 : 1 }}>
    <button type="button">宿主按钮</button>
    {children}
  </div>;
}

describe('ArtifactTabCloseConfirm 宿主 portal 与层级（T-20261214-211）', () => {
  it('fixed 宿主 dialog 存在时挂入宿主、层级高于 compact sheet，焦点先到取消', async () => {
    render(<Host position="fixed">
      <ArtifactTabCloseConfirm open count={2} dirtyCount={1} onCancel={vi.fn()} onConfirm={vi.fn()} />
    </Host>);
    const confirm = await waitFor(() => {
      const node = document.querySelector<HTMLElement>('[data-artifact-close-confirm]');
      expect(node).not.toBeNull();
      return node!;
    });
    const host = document.querySelector<HTMLElement>('.wb-inspector-panel');
    expect(confirm.parentElement).toBe(host);
    expect(confirm).toHaveClass(styles.root);
    expect(Number(getComputedStyle(confirm).zIndex)).toBeGreaterThan(75);
    await waitFor(() => expect(screen.getByRole('button', { name: '取消' })).toHaveFocus());
  });

  it('桌面 docked（relative）宿主时仍挂 body，不落入 docked 层叠上下文', async () => {
    render(<Host position="relative">
      <ArtifactTabCloseConfirm open count={1} dirtyCount={1} onCancel={vi.fn()} onConfirm={vi.fn()} />
    </Host>);
    const confirm = await waitFor(() => {
      const node = document.querySelector<HTMLElement>('[data-artifact-close-confirm]');
      expect(node).not.toBeNull();
      return node!;
    });
    expect(confirm.parentElement).toBe(document.body);
  });
});
