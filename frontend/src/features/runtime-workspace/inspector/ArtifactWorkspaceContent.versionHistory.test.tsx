import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ArtifactReference, RunSummary } from '@/domain/runtime/types';
import type { ArtifactContentDataSource } from '@/features/artifacts/gateway/ArtifactContentDataSource';
import type { ArtifactVersion, ArtifactViewV1 } from '@/features/artifacts/view/ArtifactView';
import { ArtifactWorkspaceContent } from './ArtifactWorkspaceContent';

const run: RunSummary = {
  runId: 'run-1', sessionId: 's-1', requestId: 'r-1', agentId: 'agent-1', task: '整理产物',
  status: 'COMPLETED', startedAt: '2026-12-12T09:00:00Z',
};

const V1: ArtifactVersion = { versionId: 'ver-1-0123456789ab', index: 1, createdAt: '2026-12-12T09:00:00Z', size: 100, current: false };
const V2: ArtifactVersion = { versionId: 'ver-2-bbbbbbbbbbbb', index: 2, createdAt: '2026-12-12T09:30:00Z', size: 110, current: false };
const V3: ArtifactVersion = { versionId: 'ver-cur-cccccccccccc', index: 3, createdAt: '2026-12-12T10:00:00Z', size: 120, current: true };

function view(): ArtifactViewV1 {
  return {
    schemaVersion: 'v1', artifactId: 'art-versioned', reference: 'call::art-versioned', name: 'report.md',
    artifactType: 'report', mimeType: 'text/markdown', size: 120, visibility: 'VISIBLE', primary: false,
    access: { state: 'AVAILABLE', missingReason: null, missingMessage: null },
    preview: { kind: 'markdown', schemaVersion: 'v1' },
    capabilities: { preview: true, download: true },
    provenance: { sourceType: 'report', sourceName: 'report' },
    // 与真实 ARTIFACT_CREATED 事件一致：不含版本读模型，入口由 /versions 发现。
  };
}

const artifact: ArtifactReference = {
  artifactId: 'art-versioned', runId: 'run-1', reference: 'call::art-versioned', name: 'report.md',
  artifactType: 'report', mimeType: 'text/markdown', size: 120, visibility: 'VISIBLE',
  accessState: 'AVAILABLE', previewSupported: true, downloadSupported: true,
  preview: { kind: 'markdown', schemaVersion: 'v1' }, view: view(),
};

function source(): ArtifactContentDataSource {
  return {
    loadPreview: vi.fn().mockResolvedValue({ kind: 'text', content: '# 当前正文' }),
    download: vi.fn().mockResolvedValue(new Blob(['file'])),
    listVersions: vi.fn().mockResolvedValue({
      artifactId: 'art-versioned', currentVersionId: V3.versionId, versionCount: 3, versions: [V1, V2, V3],
    }),
    loadVersionPreview: vi.fn().mockResolvedValue({ kind: 'text', content: '# 历史版本正文' }),
    downloadVersion: vi.fn().mockResolvedValue(new Blob(['old'])),
    restoreVersion: vi.fn(),
  };
}

describe('ArtifactWorkspaceContent version history', () => {
  it('在主产物查看器内打开版本历史，并只读预览历史版本', async () => {
    const dataSource = source();
    render(<ArtifactWorkspaceContent
      artifacts={[artifact]}
      runOrder={['run-1']}
      runsById={{ 'run-1': run }}
      selectedArtifactId={artifact.artifactId}
      dataSource={dataSource}
      onSelectArtifact={vi.fn()}
    />);

    expect(await screen.findByRole('heading', { name: '当前正文' })).toBeInTheDocument();
    const trigger = await screen.findByTestId('artifact-version-trigger');
    expect(trigger).toHaveAttribute('aria-label', '版本历史，共 3 个版本');

    const user = userEvent.setup();
    await user.click(trigger);
    const list = await screen.findByRole('list', { name: '版本列表' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    await user.click(within(list).getByRole('button', { name: /版本 1/ }));

    expect(await screen.findByTestId('artifact-history-banner')).toHaveTextContent('历史版本 · 只读');
    expect(await screen.findByRole('heading', { name: '历史版本正文' })).toBeInTheDocument();
    expect(dataSource.loadVersionPreview).toHaveBeenCalledWith(
      'run-1', 'art-versioned', V1.versionId, expect.any(AbortSignal),
    );
    expect(screen.queryByRole('button', { name: '源码' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /恢复此版本/ })).toBeInTheDocument();
  });
});
