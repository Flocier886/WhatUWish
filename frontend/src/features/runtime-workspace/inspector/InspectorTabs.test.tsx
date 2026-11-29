import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { InspectorTabs } from './InspectorTabs';

function tabs(overrides: Partial<ComponentProps<typeof InspectorTabs>> = {}) {
  return { panel: 'overview' as const, processCount: 2, artifactCount: 1, fileCount: 3,
    showDesktop: false, onChange: vi.fn(), ...overrides };
}

describe('InspectorTabs', () => {
  it('固定顺序为概览/过程/产物/文件，并显示计数', () => {
    render(<InspectorTabs {...tabs()} />);
    const labels = screen.getAllByRole('tab').map((tab) => tab.textContent);
    expect(labels).toHaveLength(4);
    expect(labels[0]).toContain('概览');
    expect(labels[1]).toContain('过程');
    expect(labels[2]).toContain('产物');
    expect(labels[3]).toContain('文件');
    expect(labels[2]).toContain('1');
  });

  it('有待处理桌面接管时才出现桌面 tab', () => {
    const { rerender } = render(<InspectorTabs {...tabs()} />);
    expect(screen.queryByRole('tab', { name: /桌面/ })).not.toBeInTheDocument();
    rerender(<InspectorTabs {...tabs({ showDesktop: true })} />);
    expect(screen.getByRole('tab', { name: /桌面/ })).toBeInTheDocument();
    expect(screen.getAllByRole('tab')).toHaveLength(5);
  });

  it('方向键与 Home/End 在 tab 间移动并触发选择', async () => {
    const onChange = vi.fn();
    render(<InspectorTabs {...tabs({ onChange })} />);
    const first = screen.getByRole('tab', { name: /概览/ });
    first.focus();
    await userEvent.setup().keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenLastCalledWith('process');
    await userEvent.setup().keyboard('{End}');
    expect(onChange).toHaveBeenLastCalledWith('files');
    await userEvent.setup().keyboard('{Home}');
    expect(onChange).toHaveBeenLastCalledWith('overview');
  });
});
