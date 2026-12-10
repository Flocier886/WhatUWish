import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { InspectorTabs } from './InspectorTabs';

function tabs(overrides: Partial<ComponentProps<typeof InspectorTabs>> = {}) {
  return { panel: 'process' as const, processCount: 2, artifactCount: 1, fileCount: 3,
    showDesktop: false, showCanvas: false, onChange: vi.fn(), ...overrides };
}

describe('InspectorTabs', () => {
  it('固定顺序为过程/产物/文件，并显示计数', () => {
    render(<InspectorTabs {...tabs()} />);
    const labels = screen.getAllByRole('tab').map((tab) => tab.textContent);
    expect(labels).toHaveLength(3);
    expect(labels[0]).toContain('过程');
    expect(labels[1]).toContain('产物');
    expect(labels[2]).toContain('文件');
    expect(labels[1]).toContain('1');
    expect(screen.queryByRole('tab', { name: /概览/ })).not.toBeInTheDocument();
  });

  it('画布/桌面按需出现，不改变固定三项顺序', () => {
    const { rerender } = render(<InspectorTabs {...tabs()} />);
    expect(screen.queryByRole('tab', { name: /画布/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /桌面/ })).not.toBeInTheDocument();
    rerender(<InspectorTabs {...tabs({ showCanvas: true, showDesktop: true })} />);
    const labels = screen.getAllByRole('tab').map((tab) => tab.textContent);
    expect(labels).toHaveLength(5);
    expect(labels[3]).toContain('画布');
    expect(labels[4]).toContain('桌面');
  });

  it('方向键与 Home/End 在 tab 间移动并触发选择', async () => {
    const onChange = vi.fn();
    render(<InspectorTabs {...tabs({ onChange })} />);
    const first = screen.getByRole('tab', { name: /过程/ });
    first.focus();
    await userEvent.setup().keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenLastCalledWith('artifacts');
    await userEvent.setup().keyboard('{End}');
    expect(onChange).toHaveBeenLastCalledWith('files');
    await userEvent.setup().keyboard('{Home}');
    expect(onChange).toHaveBeenLastCalledWith('process');
  });
});
