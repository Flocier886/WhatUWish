import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ArtifactReference } from '@/domain/runtime/types';
import { ArtifactViewerShell } from './ArtifactViewerShell';
import { ArtifactVersionError, type ArtifactContentDataSource } from './gateway/ArtifactContentDataSource';
import type { ArtifactVersion, ArtifactViewV1 } from './view/ArtifactView';

const base: ArtifactReference = {
  artifactId: 'art-1',
  runId: 'run-1',
  reference: 'call-1::art-1',
  name: 'report.md',
  artifactType: 'report',
  mimeType: 'text/markdown',
  size: 1024,
  summary: 'safe summary',
  visibility: 'VISIBLE',
  sourceToolInvocationId: 'tool-1',
  accessState: 'AVAILABLE',
  previewSupported: true,
  downloadSupported: true,
  preview: { kind: 'markdown', schemaVersion: 'v1' },
};

const V1: ArtifactVersion = { versionId: 'ver-1-0123456789ab', index: 1, createdAt: '2026-12-12T09:00:00Z', size: 100, current: false };
const V2: ArtifactVersion = { versionId: 'ver-2-bbbbbbbbbbbb', index: 2, createdAt: '2026-12-12T09:30:00Z', size: 110, current: false };
const V3: ArtifactVersion = { versionId: 'ver-cur-cccccccccccc', index: 3, createdAt: '2026-12-12T10:00:00Z', size: 120, current: true, sourceToolName: 'workspace_write' };

function view(overrides: Partial<ArtifactViewV1> = {}): ArtifactViewV1 {
  return {
    schemaVersion: 'v1', artifactId: 'art-1', reference: 'call-1::art-1', name: 'report.md', artifactType: 'report',
    mimeType: 'text/markdown', size: 1024, summary: 'safe summary', visibility: 'VISIBLE', primary: null,
    access: { state: 'AVAILABLE', missingReason: null, missingMessage: null },
    preview: { kind: 'markdown', schemaVersion: 'v1' },
    capabilities: { preview: true, download: true },
    provenance: { sourceType: 'report', sourceName: 'report', toolInvocationId: 'tool-1', toolCallId: 'call-1', stepNo: 2, stage: 'report' },
    ...overrides,
  };
}

function artifactWith(value: ArtifactViewV1, overrides: Partial<ArtifactReference> = {}): ArtifactReference {
  return { ...base, view: value, ...overrides } as ArtifactReference;
}

function versioned(overrides: Partial<ArtifactViewV1> = {}): ArtifactViewV1 {
  return view({
    versionCount: 3,
    currentVersionId: V3.versionId,
    versions: [V1, V2, V3],
    ...overrides,
  });
}

function source(overrides: Partial<ArtifactContentDataSource> = {}): ArtifactContentDataSource {
  return {
    loadPreview: vi.fn().mockResolvedValue({ kind: 'text', content: '# 当前正文' }),
    download: vi.fn().mockResolvedValue(new Blob(['file'])),
    listVersions: vi.fn().mockResolvedValue({
      artifactId: 'art-1', currentVersionId: V3.versionId, versionCount: 3, versions: [V1, V2, V3],
    }),
    loadVersionPreview: vi.fn().mockResolvedValue({ kind: 'text', content: '# 历史版本正文' }),
    downloadVersion: vi.fn().mockResolvedValue(new Blob(['old'])),
    restoreVersion: vi.fn().mockResolvedValue({
      artifactId: 'art-1', currentVersionId: V1.versionId, versionCount: 3,
      versions: [V2, { ...V3, current: false }, { ...V1, current: true }],
    }),
    ...overrides,
  };
}

describe('ArtifactViewerShell version history', () => {
  it('服务端只有单版本时隐藏版本入口', async () => {
    const dataSource = source({
      listVersions: vi.fn().mockResolvedValue({
        artifactId: 'art-1', currentVersionId: V3.versionId, versionCount: 1, versions: [V3],
      }),
    });
    const { rerender } = render(<ArtifactViewerShell artifact={artifactWith(view())} runId="run-1" dataSource={dataSource} />);
    await waitFor(() => expect(dataSource.listVersions).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('artifact-version-trigger')).not.toBeInTheDocument();

    rerender(<ArtifactViewerShell artifact={artifactWith(view({ versionCount: 1 }))} runId="run-1" dataSource={dataSource} />);
    expect(screen.queryByTestId('artifact-version-trigger')).not.toBeInTheDocument();
  });

  it('R1：事件视图没有版本字段时，用 /versions 服务端计数驱动入口', async () => {
    const dataSource = source();
    render(<ArtifactViewerShell artifact={artifactWith(view())} runId="run-1" dataSource={dataSource} />);

    expect(await screen.findByTestId('artifact-version-trigger')).toHaveAttribute(
      'aria-label', '版本历史，共 3 个版本',
    );
    expect(dataSource.listVersions).toHaveBeenCalledWith('run-1', 'art-1');
    expect(screen.queryByTestId('artifact-version-history')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('R1：/versions 返回 1 个版本时入口保持隐藏且不显示错误', async () => {
    const dataSource = source({
      listVersions: vi.fn().mockResolvedValue({
        artifactId: 'art-1', currentVersionId: V3.versionId, versionCount: 1, versions: [V3],
      }),
    });
    render(<ArtifactViewerShell artifact={artifactWith(view())} runId="run-1" dataSource={dataSource} />);

    await waitFor(() => expect(dataSource.listVersions).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('artifact-version-trigger')).not.toBeInTheDocument();
    expect(screen.queryByTestId('artifact-version-history')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('多版本入口打开安静的列表：当前版本最后且只标一次', async () => {
    const dataSource = source();
    render(<ArtifactViewerShell artifact={artifactWith(versioned())} runId="run-1" dataSource={dataSource} />);
    const trigger = screen.getByTestId('artifact-version-trigger');
    expect(trigger).toHaveAttribute('aria-label', '版本历史，共 3 个版本');

    await userEvent.setup().click(trigger);
    expect(await screen.findByTestId('artifact-version-history')).toBeInTheDocument();
    expect(dataSource.listVersions).toHaveBeenCalledWith('run-1', 'art-1');

    const list = screen.getByRole('list', { name: '版本列表' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('版本 1');
    expect(rows[1]).toHaveTextContent('版本 2');
    expect(rows[2]).toHaveTextContent('版本 3');
    expect(rows[2]).toHaveTextContent('当前');
    expect(within(list).getAllByText('当前')).toHaveLength(1);
    expect(rows[2]).toHaveTextContent('工作区文件');
  });

  it('选中历史版本只读预览，不提供源码/编辑；可返回当前版本', async () => {
    const dataSource = source();
    render(<ArtifactViewerShell artifact={artifactWith(versioned())} runId="run-1" dataSource={dataSource} />);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('artifact-version-trigger'));
    const list = await screen.findByRole('list', { name: '版本列表' });
    await user.click(within(list).getByRole('button', { name: /版本 1/ }));

    expect(await screen.findByTestId('artifact-history-banner')).toHaveTextContent('历史版本 · 只读');
    // T-20261216-257：Markdown renderer 按需装载，历史正文在懒 chunk 解析后出现。
    expect(await screen.findByRole('heading', { name: '历史版本正文' })).toBeInTheDocument();
    expect(dataSource.loadVersionPreview).toHaveBeenCalledWith(
      'run-1', 'art-1', V1.versionId, expect.any(AbortSignal),
    );
    expect(screen.queryByRole('button', { name: '源码' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /编辑/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /返回当前版本/ }));
    expect(await screen.findByRole('heading', { name: '当前正文' })).toBeInTheDocument();
    expect(screen.queryByTestId('artifact-history-banner')).not.toBeInTheDocument();
  });

  it('恢复必须二次确认；取消后焦点回到触发按钮，不调用 restore', async () => {
    const dataSource = source();
    render(<ArtifactViewerShell artifact={artifactWith(versioned())} runId="run-1" dataSource={dataSource} />);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('artifact-version-trigger'));
    const list = await screen.findByRole('list', { name: '版本列表' });
    await user.click(within(list).getByRole('button', { name: /版本 1/ }));

    const restoreButton = await screen.findByRole('button', { name: '恢复此版本' });
    await user.click(restoreButton);
    const dialog = await screen.findByRole('dialog', { name: '恢复到此版本？' });
    expect(dialog).toHaveTextContent('当前版本会进入历史，不会删除');
    expect(dataSource.restoreVersion).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: '取消' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(restoreButton).toHaveFocus();
    expect(dataSource.restoreVersion).not.toHaveBeenCalled();
  });

  it('确认恢复后调用 restore、重取列表并刷新当前预览', async () => {
    const dataSource = source();
    render(<ArtifactViewerShell artifact={artifactWith(versioned())} runId="run-1" dataSource={dataSource} />);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('artifact-version-trigger'));
    const list = await screen.findByRole('list', { name: '版本列表' });
    await user.click(within(list).getByRole('button', { name: /版本 1/ }));
    await user.click(await screen.findByRole('button', { name: '恢复此版本' }));

    const dialog = await screen.findByRole('dialog', { name: '恢复到此版本？' });
    await user.click(within(dialog).getByRole('button', { name: '恢复此版本' }));

    await waitFor(() => expect(dataSource.restoreVersion).toHaveBeenCalledWith('run-1', 'art-1', V1.versionId));
    await waitFor(() => expect(dataSource.listVersions).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('已恢复到版本 1，当前版本已更新。')).toBeInTheDocument();
    await waitFor(() => expect(dataSource.loadPreview).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('artifact-history-banner')).not.toBeInTheDocument();
  });

  it('409 VERSION_STALE：提示并自动重取列表，不伪造恢复成功', async () => {
    const dataSource = source({
      restoreVersion: vi.fn().mockRejectedValue(new ArtifactVersionError('VERSION_STALE')),
    });
    render(<ArtifactViewerShell artifact={artifactWith(versioned())} runId="run-1" dataSource={dataSource} />);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('artifact-version-trigger'));
    const list = await screen.findByRole('list', { name: '版本列表' });
    await user.click(within(list).getByRole('button', { name: /版本 1/ }));
    await user.click(await screen.findByRole('button', { name: '恢复此版本' }));

    const dialog = await screen.findByRole('dialog', { name: '恢复到此版本？' });
    await user.click(within(dialog).getByRole('button', { name: '恢复此版本' }));

    expect(await within(dialog).findByText('版本已变化，已刷新版本列表。')).toBeInTheDocument();
    await waitFor(() => expect(dataSource.listVersions).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('dialog', { name: '恢复到此版本？' })).toBeInTheDocument();
    expect(screen.queryByText(/已恢复到版本/)).not.toBeInTheDocument();
    expect(screen.getByTestId('artifact-history-banner')).toHaveTextContent('历史版本 · 只读');
  });

  it.each([
    ['VERSION_STALE', '版本已变化，已刷新版本列表。'],
    ['VERSION_CONFLICT', '版本已变化，已刷新版本列表。'],
    ['VERSION_NOT_FOUND', '这个版本不存在或已被移除。'],
    ['VERSION_STORAGE_UNAVAILABLE', '该版本的存储已不可用，无法恢复。'],
  ] as const)('恢复失败 %s 给出具体说明并重取列表', async (code, message) => {
    const dataSource = source({
      restoreVersion: vi.fn().mockRejectedValue(new ArtifactVersionError(code)),
    });
    render(<ArtifactViewerShell artifact={artifactWith(versioned())} runId="run-1" dataSource={dataSource} />);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('artifact-version-trigger'));
    const list = await screen.findByRole('list', { name: '版本列表' });
    await user.click(within(list).getByRole('button', { name: /版本 1/ }));
    await user.click(await screen.findByRole('button', { name: '恢复此版本' }));
    const dialog = await screen.findByRole('dialog', { name: '恢复到此版本？' });
    await user.click(within(dialog).getByRole('button', { name: '恢复此版本' }));

    if (code === 'VERSION_NOT_FOUND') {
      expect(await screen.findByText(message)).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.queryByTestId('artifact-history-banner')).not.toBeInTheDocument();
    } else {
      expect(await within(dialog).findByText(message)).toBeInTheDocument();
      expect(screen.getByTestId('artifact-history-banner')).toHaveTextContent('历史版本 · 只读');
    }
    expect(dataSource.listVersions).toHaveBeenCalledTimes(
      code === 'VERSION_STORAGE_UNAVAILABLE' ? 1 : 2,
    );
    expect(screen.queryByText(/已恢复到版本/)).not.toBeInTheDocument();
  });

  it('历史预览 409 时自动重取列表，不把 abort 当成用户错误', async () => {
    const dataSource = source({
      loadVersionPreview: vi.fn().mockRejectedValue(new ArtifactVersionError('VERSION_STALE')),
    });
    render(<ArtifactViewerShell artifact={artifactWith(versioned())} runId="run-1" dataSource={dataSource} />);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('artifact-version-trigger'));
    const list = await screen.findByRole('list', { name: '版本列表' });
    await user.click(within(list).getByRole('button', { name: /版本 1/ }));

    expect(await screen.findByText('版本已变化，已刷新版本列表。')).toBeInTheDocument();
    await waitFor(() => expect(dataSource.listVersions).toHaveBeenCalledTimes(2));
  });

  it('切换产物后不残留上一产物的版本选择', async () => {
    const dataSource = source({
      listVersions: vi.fn((_runId: string, artifactId: string) => Promise.resolve(
        artifactId === 'art-1'
          ? { artifactId, currentVersionId: V3.versionId, versionCount: 3, versions: [V1, V2, V3] }
          : { artifactId, currentVersionId: V3.versionId, versionCount: 1, versions: [V3] },
      )),
    });
    const { rerender } = render(<ArtifactViewerShell artifact={artifactWith(versioned())} runId="run-1" dataSource={dataSource} />);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('artifact-version-trigger'));
    const list = await screen.findByRole('list', { name: '版本列表' });
    await user.click(within(list).getByRole('button', { name: /版本 1/ }));
    expect(await screen.findByTestId('artifact-history-banner')).toBeInTheDocument();

    const other: ArtifactReference = {
      ...base, artifactId: 'art-2', reference: 'call-2::art-2',
      view: view({ artifactId: 'art-2', reference: 'call-2::art-2' }),
    };
    rerender(<ArtifactViewerShell artifact={other} runId="run-1" dataSource={dataSource} />);

    await waitFor(() => expect(screen.queryByTestId('artifact-history-banner')).not.toBeInTheDocument());
    await waitFor(() => expect(dataSource.listVersions).toHaveBeenCalledWith('run-1', 'art-2'));
    expect(screen.queryByTestId('artifact-version-trigger')).not.toBeInTheDocument();
  });
});
