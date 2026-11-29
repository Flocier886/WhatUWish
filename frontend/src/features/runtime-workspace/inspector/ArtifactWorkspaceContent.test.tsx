import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ArtifactReference, RunSummary } from '@/domain/runtime/types';
import type { ArtifactContentDataSource } from '@/features/artifacts/gateway/ArtifactContentDataSource';
import { ArtifactWorkspaceContent } from './ArtifactWorkspaceContent';

const run: RunSummary = {
  runId: 'run-1', sessionId: 's-1', requestId: 'r-1', agentId: 'agent-1', task: '分析市场',
  status: 'COMPLETED', startedAt: '2026-11-29T00:00:00Z',
};

function artifact(artifactId: string, name: string, extra: Partial<ArtifactReference> = {}): ArtifactReference {
  return {
    artifactId, runId: 'run-1', reference: `call::${artifactId}`, name, artifactType: 'report',
    visibility: 'VISIBLE', accessState: 'AVAILABLE', previewSupported: false, downloadSupported: true, ...extra,
  };
}

function source(): ArtifactContentDataSource {
  return { loadPreview: vi.fn(), download: vi.fn().mockResolvedValue(new Blob(['x'])) };
}

function renderPanel(overrides: Partial<ComponentProps<typeof ArtifactWorkspaceContent>> = {}) {
  return render(<ArtifactWorkspaceContent
    artifacts={[artifact('a', 'a.md'), artifact('b', 'b.md')]}
    runOrder={['run-1']}
    runsById={{ 'run-1': run }}
    dataSource={source()}
    onSelectArtifact={vi.fn()}
    {...overrides}
  />);
}

describe('ArtifactWorkspaceContent', () => {
  it('空会话给出说明而不是空白', () => {
    renderPanel({ artifacts: [] });
    expect(screen.getByText('这个会话还没有产物')).toBeInTheDocument();
    expect(screen.getByText('产物会在工具交付后出现。')).toBeInTheDocument();
  });

  it('按 Run 分组且主交付排在前面', () => {
    renderPanel({ primaryArtifactIdByRun: { 'run-1': 'b' } });
    expect(screen.getByText('分析市场')).toBeInTheDocument();
    const rows = screen.getAllByRole('button').filter((button) => /\.md/.test(button.textContent ?? ''));
    expect(rows[0]).toHaveTextContent('b.md');
    expect(rows[0]).toHaveTextContent('主交付');
    expect(rows[1]).toHaveTextContent('a.md');
  });

  it('点击行回传 artifactId', async () => {
    const onSelectArtifact = vi.fn();
    renderPanel({ onSelectArtifact });
    await userEvent.setup().click(screen.getByRole('button', { name: /a\.md/ }));
    expect(onSelectArtifact).toHaveBeenCalledWith('a');
  });

  it('选中的 artifactId 不存在时显示明确提示，不自动跳到别的产物', () => {
    renderPanel({ selectedArtifactId: 'missing' });
    expect(screen.getByRole('alert')).toHaveTextContent('产物不存在或已删除');
  });

  it('加载中显示骨架，错误显示重试', async () => {
    const onRetry = vi.fn();
    const { rerender } = renderPanel({ replayState: 'LOADING' });
    expect(screen.getByText('正在加载产物列表…')).toBeInTheDocument();
    rerender(<ArtifactWorkspaceContent artifacts={[artifact('a', 'a.md')]} runOrder={['run-1']}
      dataSource={source()} onSelectArtifact={vi.fn()} replayState="ERROR" onRetry={onRetry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('无法加载产物');
    await userEvent.setup().click(screen.getByRole('button', { name: /重试/ }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
