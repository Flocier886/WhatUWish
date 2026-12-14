import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ArtifactReference } from '@/domain/runtime/types';
import { TerminalAttachments } from './TerminalAttachments';
import css from './TerminalAttachments.module.css?raw';

function artifact(patch: Partial<ArtifactReference> & { artifactId: string }): ArtifactReference {
  return {
    reference: `artifact:${patch.artifactId}`,
    name: `${patch.artifactId}.md`,
    artifactType: 'report',
    mimeType: 'text/markdown',
    visibility: 'VISIBLE',
    accessState: 'AVAILABLE',
    ...patch,
  };
}

describe('TerminalAttachments', () => {
  it('单文件显示类型、名称、大小与打开动作，点击携带正确 artifactId', async () => {
    const onOpen = vi.fn();
    render(<TerminalAttachments runId="run-1" onOpen={onOpen} artifacts={[
      artifact({ artifactId: 'artifact-report', name: '年度报告.md', size: 2048 }),
    ]} />);

    const row = screen.getByRole('button', { name: /年度报告\.md[\s\S]*Markdown · 2\.0 KB[\s\S]*在右侧打开/ });
    expect(row).toHaveAttribute('title', '年度报告.md');
    expect(row).toHaveTextContent('Markdown · 2.0 KB');
    expect(screen.queryByRole('button', { name: /下载/ })).not.toBeInTheDocument();
    await userEvent.setup().click(row);
    expect(onOpen).toHaveBeenCalledWith({ kind: 'artifact', runId: 'run-1', artifactId: 'artifact-report' });
  });

  it('超过 3 个默认折叠，展开列出全部并可收起', async () => {
    const onOpen = vi.fn();
    const artifacts = ['a', 'b', 'c', 'd'].map((id) => artifact({
      artifactId: `artifact-${id}`, name: `文件-${id}.csv`, mimeType: 'text/csv', size: 512,
    }));
    render(<TerminalAttachments runId="run-2" onOpen={onOpen} artifacts={artifacts} />);

    expect(screen.getAllByRole('button', { name: /在右侧打开/ })).toHaveLength(3);
    expect(screen.queryByRole('button', { name: /文件-d\.csv/ })).not.toBeInTheDocument();
    const expand = screen.getByRole('button', { name: '查看全部 4 个文件' });
    expect(expand).toHaveAttribute('aria-expanded', 'false');

    const user = userEvent.setup();
    await user.click(expand);
    expect(screen.getAllByRole('button', { name: /在右侧打开/ })).toHaveLength(4);
    const collapse = screen.getByRole('button', { name: '收起' });
    expect(collapse).toHaveAttribute('aria-expanded', 'true');
    await user.click(screen.getByRole('button', { name: /文件-d\.csv[\s\S]*在右侧打开/ }));
    expect(onOpen).toHaveBeenCalledWith({ kind: 'artifact', runId: 'run-2', artifactId: 'artifact-d' });

    await user.click(collapse);
    expect(screen.getAllByRole('button', { name: /在右侧打开/ })).toHaveLength(3);
    expect(screen.queryByRole('button', { name: /文件-d\.csv/ })).not.toBeInTheDocument();
  });

  it('元数据缺失或不可访问时显示“文件信息不可用”，不伪造名称/大小也不崩', () => {
    render(<TerminalAttachments runId="run-3" onOpen={vi.fn()} artifacts={[
      artifact({ artifactId: 'artifact-empty', name: '' }),
      artifact({ artifactId: 'artifact-gone', name: '已删除报告.md', size: 4096, accessState: 'UNAVAILABLE' }),
    ]} />);

    expect(screen.getAllByText('文件信息不可用')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /在右侧打开/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/已删除报告\.md/)).not.toBeInTheDocument();
    expect(screen.queryByText(/NaN|undefined|4\.0 KB/)).not.toBeInTheDocument();
  });

  it('键盘可 Tab 到文件行并用 Enter 打开', async () => {
    const onOpen = vi.fn();
    render(<TerminalAttachments runId="run-4" onOpen={onOpen} artifacts={[
      artifact({ artifactId: 'artifact-keyboard', name: '键盘报告.md' }),
    ]} />);

    const user = userEvent.setup();
    await user.tab();
    const row = screen.getByRole('button', { name: /键盘报告\.md[\s\S]*在右侧打开/ });
    expect(row).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledWith({ kind: 'artifact', runId: 'run-4', artifactId: 'artifact-keyboard' });
  });

  it('≤900 文件卡文案为“打开/查看”，桌面保留“在右侧打开”', () => {
    const original = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true, writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query === '(max-width: 900px)', media: query, onchange: null,
        addEventListener: vi.fn(), removeEventListener: vi.fn(),
        addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
      })),
    });
    try {
      render(<TerminalAttachments runId="run-mobile" onOpen={vi.fn()} artifacts={[
        artifact({ artifactId: 'artifact-mobile', name: '移动报告.md' }),
      ]} />);
      const row = screen.getByRole('button', { name: /移动报告\.md[\s\S]*打开\/查看/ });
      expect(row).not.toHaveTextContent('在右侧打开');
    } finally {
      Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: original });
    }
  });

  it('390 窄屏不依赖固定宽度：使用省略/换行友好样式，触控目标至少 44px', () => {
    expect(css).toContain('min-height: 44px');
    expect(css).toContain('text-overflow: ellipsis');
    expect(css).toContain('min-width: 0');
    // 不允许用固定页宽把 390 容器撑出横向滚动。
    expect(css).not.toMatch(/(?:^|[;\s])(?:width|min-width):\s*\d{3,}px/);
  });
});
