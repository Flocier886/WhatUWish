import { act, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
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

function source(content = '# 正文标题'): ArtifactContentDataSource {
  return { loadPreview: vi.fn().mockResolvedValue({ kind: 'text', content }), download: vi.fn().mockResolvedValue(new Blob(['x'])) };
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
  it('空产物给出可执行说明而不是空白', () => {
    renderPanel({ artifacts: [] });
    expect(screen.getByText('这次运行没有产物。')).toBeInTheDocument();
    expect(screen.getByText('运行结束后，生成的文件会出现在这里。')).toBeInTheDocument();
  });

  it('按 Run 分组且主产物排在前面、只标一次', () => {
    renderPanel({ primaryArtifactIdByRun: { 'run-1': 'b' } });
    expect(screen.getByText('分析市场')).toBeInTheDocument();
    const rows = screen.getAllByRole('button').filter((button) => /\.md/.test(button.textContent ?? ''));
    expect(rows[0]).toHaveTextContent('b.md');
    expect(rows[0]).toHaveTextContent('主产物');
    expect(rows[1]).toHaveTextContent('a.md');
    expect(rows[1]).not.toHaveTextContent('主产物');
    expect(screen.getAllByText('主产物')).toHaveLength(1);
  });

  it('Run 任务缺失时分组头显示“本次运行/时间未知”，不渲染 runId', () => {
    renderPanel({ runsById: {} });
    expect(screen.getByText('本次运行')).toBeInTheDocument();
    expect(screen.getByText('时间未知')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('run-1');
  });

  it('Run 任务为空且 startedAt 非法时同样回退人话，不渲染 runId', () => {
    renderPanel({
      runsById: { 'run-1': { ...run, task: '   ', startedAt: 'not-a-date' } },
    });
    expect(screen.getByText('本次运行')).toBeInTheDocument();
    expect(screen.getByText('时间未知')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('run-1');
    expect(document.body.textContent).not.toContain('not-a-date');
  });

  it('引用过 Run 的分组标题只显示可见正文，不暴露序列化尾块', () => {
    renderPanel({
      runsById: {
        'run-1': { ...run, task: '分析市场\n\n# userselect:\n```userselect\n[{"text":"选段"}]\n```' },
      },
    });
    expect(screen.getByText('分析市场')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('# userselect');
    expect(document.body.textContent).not.toContain('userselect');
  });

  it('空正文+引用的分组标题显示引用条数', () => {
    renderPanel({
      runsById: { 'run-1': { ...run, task: '# userselect:\n```userselect\n[{"text":"选段"}]\n```' } },
    });
    expect(screen.getByText('引用 1 段对话')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('# userselect');
  });

  it('Run 任务存在时只显示任务文本与合法时间', () => {
    renderPanel();
    expect(screen.getByText('分析市场')).toBeInTheDocument();
    expect(screen.queryByText('本次运行')).not.toBeInTheDocument();
    expect(screen.queryByText('时间未知')).not.toBeInTheDocument();
  });

  it('7 类类型图标/语义色覆盖，html-slides 归 HTML', () => {
    const kinds: Array<[string, Partial<ArtifactReference>]> = [
      ['markdown', { preview: { kind: 'markdown', schemaVersion: 'v1' }, previewSupported: true, mimeType: 'text/markdown' }],
      ['html', { preview: { kind: 'html-slides', schemaVersion: 'v1' }, previewSupported: true, mimeType: 'text/html' }],
      ['image', { preview: { kind: 'image', schemaVersion: 'v1' }, previewSupported: true, mimeType: 'image/png' }],
      ['pdf', { preview: { kind: 'pdf', schemaVersion: 'v1' }, previewSupported: true, mimeType: 'application/pdf' }],
      ['docx', { preview: { kind: 'docx', schemaVersion: 'v1' }, previewSupported: true }],
      ['spreadsheet', { preview: { kind: 'spreadsheet', schemaVersion: 'v1' }, previewSupported: true }],
      ['text', { preview: { kind: 'text', schemaVersion: 'v1' }, previewSupported: true }],
    ];
    const { container } = renderPanel({
      artifacts: kinds.map(([name, extra], index) => artifact(`art-${index}`, `${name}.file`, extra)),
    });
    const icons = [...container.querySelectorAll('[data-artifact-type]')];
    expect(icons.map((node) => node.getAttribute('data-artifact-type'))).toEqual([
      'markdown', 'html', 'image', 'pdf', 'docx', 'spreadsheet', 'text',
    ]);
    const htmlIcon = icons.find((node) => node.getAttribute('data-artifact-type') === 'html');
    expect(htmlIcon).toHaveAttribute('data-tone', 'brand');
    expect(icons.find((node) => node.getAttribute('data-artifact-type') === 'pdf')).toHaveAttribute('data-tone', 'danger');
    expect(icons.find((node) => node.getAttribute('data-artifact-type') === 'spreadsheet')).toHaveAttribute('data-tone', 'success');
  });

  it('点击行回传 artifactId，不自动选别的文件', async () => {
    const onSelectArtifact = vi.fn();
    renderPanel({ onSelectArtifact });
    await userEvent.setup().click(screen.getByRole('button', { name: /a\.md/ }));
    expect(onSelectArtifact).toHaveBeenCalledWith('a');
  });

  it('选中产物进入同一 tab 预览，返回全部产物清空选择', async () => {
    const onClearSelection = vi.fn();
    const dataSource = source('# 报告正文');
    renderPanel({
      selectedArtifactId: 'a',
      dataSource,
      onClearSelection,
      artifacts: [artifact('a', 'a.md', {
        preview: { kind: 'markdown', schemaVersion: 'v1' }, previewSupported: true, mimeType: 'text/markdown',
      })],
    });
    expect(await screen.findByRole('heading', { name: '报告正文' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '预览' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '源码' })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: /全部产物/ }));
    expect(onClearSelection).toHaveBeenCalledOnce();
  });

  it('进入预览聚焦“全部产物”，返回列表后焦点回到原文件行', async () => {
    const dataSource = source('# 报告正文');
    function Harness() {
      const [selectedArtifactId, setSelectedArtifactId] = useState<string | undefined>('a');
      return <ArtifactWorkspaceContent
        artifacts={[artifact('a', 'a.md', {
          preview: { kind: 'markdown', schemaVersion: 'v1' }, previewSupported: true, mimeType: 'text/markdown',
        })]}
        runOrder={['run-1']} dataSource={dataSource} selectedArtifactId={selectedArtifactId}
        onSelectArtifact={setSelectedArtifactId} onClearSelection={() => setSelectedArtifactId(undefined)} />;
    }
    render(<Harness />);
    expect(await screen.findByRole('heading', { name: '报告正文' })).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector('[data-artifact-document-title]')).toHaveFocus());
    const back = screen.getByRole('button', { name: /全部产物/ });
    await userEvent.setup().click(back);
    await waitFor(() => expect(screen.getByRole('button', { name: /a\.md/ })).toHaveFocus());
  });

  it('选中的 artifactId 不存在时回列表并说明，不自动跳到别的产物', () => {
    const onClearSelection = vi.fn();
    renderPanel({ selectedArtifactId: 'missing', onClearSelection });
    expect(screen.getByText('链接的产物不存在或已删除，已返回全部产物。')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '全部产物' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /a\.md/ })).toBeInTheDocument();
    expect(onClearSelection).toHaveBeenCalledOnce();
  });

  it('无权限行标“无权限”，预览给锁与说明', async () => {
    renderPanel({
      selectedArtifactId: 'forbidden',
      artifacts: [artifact('forbidden', 'secret.pdf', {
        accessState: 'FORBIDDEN', preview: { kind: 'pdf', schemaVersion: 'v1' }, previewSupported: true,
      })],
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('没有权限查看这个文件');
    expect(screen.getByRole('alert')).toHaveTextContent('可返回产物列表查看其他文件，或联系文件所有者。');
    expect(screen.getByRole('button', { name: '返回全部产物' })).toBeInTheDocument();
    expect(screen.queryByRole('toolbar', { name: '查看器工具栏' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /下载文件/ })).not.toBeInTheDocument();
  });

  it('加载中显示骨架，错误显示固定文案与重试', async () => {
    const onRetry = vi.fn();
    const { rerender } = renderPanel({ replayState: 'LOADING' });
    expect(screen.getByText('正在加载产物…')).toBeInTheDocument();
    rerender(<ArtifactWorkspaceContent artifacts={[artifact('a', 'a.md')]} runOrder={['run-1']}
      dataSource={source()} onSelectArtifact={vi.fn()} replayState="ERROR" onRetry={onRetry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('产物暂时无法加载');
    expect(screen.getByText('网络或文件服务暂时不可用。')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: /重试/ }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});

describe('ArtifactWorkspaceContent conditional refresh', () => {
  const previewArtifact = artifact('a', 'a.md', {
    preview: { kind: 'markdown', schemaVersion: 'v1' }, previewSupported: true, mimeType: 'text/markdown',
  });

  it('有条件 GET 能力时刷新保持内容、不闪 loading，304 不重建内容', async () => {
    let resolveRefresh: (value: unknown) => void = () => undefined;
    const refreshPromise = new Promise((resolve) => { resolveRefresh = resolve; });
    const loadPreviewConditional = vi.fn()
      .mockResolvedValueOnce({ status: 'ok', content: { kind: 'text', content: '# v1' }, etag: '"v1"' })
      .mockImplementationOnce(() => refreshPromise);
    const loadPreview = vi.fn();
    const dataSource = {
      loadPreview, download: vi.fn(), loadPreviewConditional,
    } as unknown as ArtifactContentDataSource;

    renderPanel({ selectedArtifactId: 'a', artifacts: [previewArtifact], dataSource });
    expect(await screen.findByRole('heading', { name: 'v1' })).toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole('button', { name: '刷新预览' }));
    await waitFor(() => expect(loadPreviewConditional).toHaveBeenCalledTimes(2));

    expect(screen.queryByText('正在加载产物…')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'v1' })).toBeInTheDocument();
    expect(loadPreviewConditional).toHaveBeenLastCalledWith(
      'run-1', 'a', expect.any(AbortSignal), { ifNoneMatch: '"v1"' },
    );

    await act(async () => {
      resolveRefresh({ status: 'not-modified' });
      await refreshPromise;
    });
    expect(screen.getByRole('heading', { name: 'v1' })).toBeInTheDocument();
    expect(loadPreview).not.toHaveBeenCalled();
  });

  it('刷新拿到 200 时替换内容且不出现加载态', async () => {
    const loadPreviewConditional = vi.fn()
      .mockResolvedValueOnce({ status: 'ok', content: { kind: 'text', content: '# v1' }, etag: '"v1"' })
      .mockResolvedValueOnce({ status: 'ok', content: { kind: 'text', content: '# v2' }, etag: '"v2"' });
    const dataSource = { loadPreview: vi.fn(), download: vi.fn(), loadPreviewConditional } as unknown as ArtifactContentDataSource;

    renderPanel({ selectedArtifactId: 'a', artifacts: [previewArtifact], dataSource });
    expect(await screen.findByRole('heading', { name: 'v1' })).toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole('button', { name: '刷新预览' }));

    expect(await screen.findByRole('heading', { name: 'v2' })).toBeInTheDocument();
    expect(screen.queryByText('正在加载产物…')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain('"v1"');
    expect(document.body.textContent).not.toContain('"v2"');
  });

  it('旧数据源刷新仍先释放缓存并走整包重载', async () => {
    let resolveSecond: (value: unknown) => void = () => undefined;
    const secondPromise = new Promise((resolve) => { resolveSecond = resolve; });
    const loadPreview = vi.fn()
      .mockResolvedValueOnce({ kind: 'text', content: '# v1' })
      .mockImplementationOnce(() => secondPromise);
    const dataSource: ArtifactContentDataSource = { loadPreview, download: vi.fn() };

    renderPanel({ selectedArtifactId: 'a', artifacts: [previewArtifact], dataSource });
    expect(await screen.findByRole('heading', { name: 'v1' })).toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole('button', { name: '刷新预览' }));
    await waitFor(() => expect(loadPreview).toHaveBeenCalledTimes(2));
    expect(screen.getByText('正在加载产物…')).toBeInTheDocument();

    await act(async () => {
      resolveSecond({ kind: 'text', content: '# v2' });
      await secondPromise;
    });
    expect(await screen.findByRole('heading', { name: 'v2' })).toBeInTheDocument();
  });
});

describe('T-20261217-314 R2 查看器宿主高度约束', () => {
  it('列表态保持自然高度；选中产物后工作区与文档区填满宿主可用高度', async () => {
    const markdown = artifact('a', 'a.md', {
      preview: { kind: 'markdown', schemaVersion: 'v1' },
      previewSupported: true,
      mimeType: 'text/markdown',
    });
    const { container, rerender } = renderPanel({ artifacts: [markdown] });
    const workspace = container.firstElementChild as HTMLElement;
    expect(workspace.style.height).toBe('');
    expect(workspace.style.display).toBe('');

    rerender(<ArtifactWorkspaceContent
      artifacts={[markdown]}
      runOrder={['run-1']}
      runsById={{ 'run-1': run }}
      selectedArtifactId="a"
      dataSource={source('# 报告正文')}
      onSelectArtifact={vi.fn()}
    />);
    expect(await screen.findByRole('heading', { name: '报告正文' })).toBeInTheDocument();
    expect(workspace.style.display).toBe('flex');
    expect(workspace.style.flexDirection).toBe('column');
    expect(workspace.style.height).toBe('100%');
    expect(parseFloat(workspace.style.minHeight)).toBe(0);
    const documentPane = workspace.querySelector('[data-artifact-tab-key]') as HTMLElement;
    expect(documentPane).toBeTruthy();
    expect(documentPane.style.flex).toBe('1 1 auto');
    expect(parseFloat(documentPane.style.minHeight)).toBe(0);
  });
});
