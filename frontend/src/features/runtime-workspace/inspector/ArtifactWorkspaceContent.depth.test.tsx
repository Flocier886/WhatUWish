import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ArtifactReference, RunSummary } from '@/domain/runtime/types';
import type { ArtifactContentDataSource } from '@/features/artifacts/gateway/ArtifactContentDataSource';
import type { ArtifactViewV1 } from '@/features/artifacts/view/ArtifactView';
import { ArtifactWorkspaceContent } from './ArtifactWorkspaceContent';

const run: RunSummary = {
  runId: 'run-1', sessionId: 's-1', requestId: 'r-1', agentId: 'a-1', task: '整理产物',
  status: 'COMPLETED', startedAt: '2026-12-12T00:00:00Z',
};

function artifact(id: string, name: string, extra: {
  previewKind?: string;
  mimeType?: string;
  size?: number;
  relativePath?: string;
  primary?: boolean;
  view?: Partial<ArtifactViewV1>;
} = {}): ArtifactReference {
  return {
    artifactId: id,
    runId: 'run-1',
    reference: `ref:${id}`,
    name,
    artifactType: 'file',
    mimeType: extra.mimeType,
    size: extra.size,
    visibility: 'VISIBLE',
    accessState: 'AVAILABLE',
    previewSupported: true,
    downloadSupported: true,
    view: {
      artifactId: id,
      name,
      access: { state: 'AVAILABLE' },
      preview: { kind: extra.previewKind ?? 'text', schemaVersion: 'v1' },
      capabilities: { preview: true, download: true },
      relativePath: extra.relativePath,
      primary: extra.primary,
      mimeType: extra.mimeType,
      size: extra.size,
      ...extra.view,
    } satisfies ArtifactViewV1,
  };
}

function visiblePane(): HTMLElement {
  const node = document.querySelector<HTMLElement>('[data-artifact-tab-key]:not([hidden])');
  if (!node) throw new Error('没有可见的产物文档');
  return node;
}

function source(content = '正文'): ArtifactContentDataSource {
  return {
    loadPreview: vi.fn().mockResolvedValue({ kind: 'text', content }),
    download: vi.fn().mockResolvedValue(new Blob(['x'])),
  };
}

function Harness({ artifacts, dataSource, primary }: {
  artifacts: ArtifactReference[]; dataSource: ArtifactContentDataSource; primary?: string;
}) {
  const [selected, setSelected] = useState<string | undefined>(undefined);
  return <ArtifactWorkspaceContent
    artifacts={artifacts}
    runOrder={['run-1']}
    runsById={{ 'run-1': run }}
    primaryArtifactIdByRun={primary ? { 'run-1': primary } : undefined}
    selectedArtifactId={selected}
    dataSource={dataSource}
    onSelectArtifact={setSelected}
    onClearSelection={() => setSelected(undefined)}
  />;
}

const mixed = [
  artifact('report', 'b-report.md', { previewKind: 'markdown', mimeType: 'text/markdown', relativePath: 'outputs/reports/b-report.md', primary: true }),
  artifact('chart', 'a-chart.svg', { previewKind: 'svg', mimeType: 'image/svg+xml', relativePath: 'outputs/charts/a-chart.svg' }),
  artifact('clip', 'clip.mp4', { previewKind: 'video', mimeType: 'video/mp4', size: 1024 }),
];

describe('产物会话内浏览', () => {
  it('名称搜索、类型 facet、结果计数与清除筛选', async () => {
    const user = userEvent.setup();
    render(<Harness artifacts={mixed} dataSource={source()} primary="report" />);
    expect(screen.getByText('共 3 个产物')).toBeInTheDocument();
    expect(screen.getByText('主产物')).toBeInTheDocument();

    await user.type(screen.getByRole('searchbox', { name: '搜索产物名称' }), 'chart');
    expect(screen.getByText('匹配 1 / 3 个产物')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /a-chart\.svg/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /b-report\.md/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /清除筛选/ }));
    await user.click(screen.getByRole('button', { name: '图片' }));
    expect(screen.getByRole('button', { name: /a-chart\.svg/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /clip\.mp4/ })).not.toBeInTheDocument();
  });

  it('空结果给出原因和清除入口', async () => {
    const user = userEvent.setup();
    render(<Harness artifacts={mixed} dataSource={source()} />);
    await user.type(screen.getByRole('searchbox', { name: '搜索产物名称' }), '不存在的文件');
    expect(screen.getByText('没有匹配的产物')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: /清除筛选/ })[0]);
    expect(screen.getByRole('button', { name: /b-report\.md/ })).toBeInTheDocument();
  });

  it('列表/相对路径树切换，目录可折叠', async () => {
    const user = userEvent.setup();
    render(<Harness artifacts={mixed} dataSource={source()} />);
    await user.click(screen.getByRole('button', { name: /路径树/ }));
    const tree = screen.getByLabelText('产物路径树');
    expect(within(tree).getByRole('button', { name: /outputs/ })).toBeInTheDocument();
    expect(within(tree).getByRole('button', { name: /reports/ })).toBeInTheDocument();
    expect(within(tree).getByRole('button', { name: /a-chart\.svg/ })).toBeInTheDocument();
    await user.click(within(tree).getByRole('button', { name: /reports/ }));
    expect(within(tree).queryByRole('button', { name: /b-report\.md/ })).not.toBeInTheDocument();
  });

  it('打开列表切换器可在不返回列表时切换已打开产物', async () => {
    const user = userEvent.setup();
    const dataSource = source();
    render(<Harness artifacts={mixed} dataSource={dataSource} />);
    await user.click(screen.getByRole('button', { name: /b-report\.md/ }));
    expect(await screen.findByText('正文')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '全部产物' }));
    await user.click(screen.getByRole('button', { name: /clip\.mp4/ }));
    expect(visiblePane()).toHaveTextContent('clip.mp4');

    await user.click(screen.getByRole('button', { name: /已打开 2 个产物/ }));
    const switcher = await screen.findByRole('dialog', { name: '已打开的产物' });
    await user.click(within(switcher).getByRole('button', { name: /b-report\.md.*Markdown/ }));
    expect(await screen.findByText('正文')).toBeInTheDocument();
    expect(visiblePane()).toHaveTextContent('b-report.md');
  });

  it('切换产物不重复下载已加载内容', async () => {
    const user = userEvent.setup();
    const dataSource = source();
    render(<Harness artifacts={mixed} dataSource={dataSource} />);
    await user.click(screen.getByRole('button', { name: /b-report\.md/ }));
    expect(await screen.findByText('正文')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '全部产物' }));
    await user.click(screen.getByRole('button', { name: /clip\.mp4/ }));
    await user.click(screen.getByRole('button', { name: '全部产物' }));
    await user.click(screen.getByRole('button', { name: /b-report\.md/ }));
    expect(await screen.findByText('正文')).toBeInTheDocument();
    const reportCalls = vi.mocked(dataSource.loadPreview).mock.calls.filter((call) => call[1] === 'report');
    expect(reportCalls).toHaveLength(1);
  });

  it('超限媒体不发起整块请求，只给下载态', async () => {
    const user = userEvent.setup();
    const dataSource = source();
    const huge = artifact('huge', 'huge.mp4', {
      previewKind: 'video', mimeType: 'video/mp4', size: 65 * 1024 * 1024,
    });
    render(<Harness artifacts={[huge]} dataSource={dataSource} />);
    await user.click(screen.getByRole('button', { name: /huge\.mp4/ }));
    const card = await screen.findByTestId('download-card');
    expect(card).toHaveAttribute('data-oversize', 'true');
    expect(card).toHaveTextContent('文件超过预览上限 64.0 MB，未加载预览。下载后可本地查看。');
    expect(card).toHaveTextContent('65.0 MB');
    expect(within(card).getByRole('button', { name: '下载文件 huge.mp4' })).toBeInTheDocument();
    // T-20261217-314 R8：下载卡内不再重复返回；只保留标题栏唯一“全部产物”入口。
    expect(within(card).queryByRole('button', { name: /返回/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全部产物' })).toBeInTheDocument();
    expect(dataSource.loadPreview).not.toHaveBeenCalled();
  });

  it('size 缺失时 HEAD 发现超限：显示发现的大小与下载/返回，且不发正文 GET', async () => {
    const user = userEvent.setup();
    const loadPreview = vi.fn().mockResolvedValue({ kind: 'binary', blob: new Blob(['x']) });
    const inspectPreview = vi.fn().mockResolvedValue({ size: 65 * 1024 * 1024 });
    const dataSource: ArtifactContentDataSource = { loadPreview, download: vi.fn(), inspectPreview };
    const missingSize = artifact('mystery-big', 'mystery-big.mp4', {
      previewKind: 'video', mimeType: 'video/mp4',
    });
    render(<Harness artifacts={[missingSize]} dataSource={dataSource} />);
    await user.click(screen.getByRole('button', { name: /mystery-big\.mp4/ }));

    const card = await screen.findByTestId('download-card');
    expect(card).toHaveAttribute('data-oversize', 'true');
    expect(card).toHaveTextContent('文件超过预览上限 64.0 MB，未加载预览。下载后可本地查看。');
    expect(card).toHaveTextContent('65.0 MB');
    expect(within(card).getByRole('button', { name: '下载文件 mystery-big.mp4' })).toBeInTheDocument();
    // T-20261217-314 R8：下载卡内不再重复返回；只保留标题栏唯一“全部产物”入口。
    expect(within(card).queryByRole('button', { name: /返回/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全部产物' })).toBeInTheDocument();
    expect(inspectPreview).toHaveBeenCalledTimes(1);
    expect(loadPreview).not.toHaveBeenCalled();
  });

  it('未知 kind 降级为下载说明，不崩溃', async () => {
    const user = userEvent.setup();
    const dataSource = source();
    render(<Harness artifacts={[artifact('unknown', 'mystery.bin', { previewKind: 'mystery' })]} dataSource={dataSource} />);
    await user.click(screen.getByRole('button', { name: /mystery\.bin/ }));
    await waitFor(() => expect(screen.getByText(/这个文件的格式无法在线预览/)).toBeInTheDocument());
    expect(screen.getByTestId('download-card')).toHaveTextContent('未知类型');
    expect(screen.getByRole('button', { name: /下载文件 mystery\.bin/ })).toBeInTheDocument();
    expect(dataSource.loadPreview).not.toHaveBeenCalled();
  });
});
