import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ArtifactReference } from '@/domain/runtime/types';
import type { ArtifactContentDataSource } from '../gateway/ArtifactContentDataSource';
import { ArtifactViewerPane } from './ArtifactViewerPane';
import { createArtifactPreviewCache } from './useArtifactPreviewCache';
import { DEFAULT_VIEWER_STATE, type ArtifactViewerState } from './viewState';

const SLIDES_HTML = `<!doctype html><html><head><style>
.slide{display:none}.slide.active{display:block}
</style></head><body>
<section class="slide active"><h1>第一页</h1></section>
<section class="slide"><h1>第二页</h1></section>
<div class="controls"><button id="prev">上一页</button><button id="next">下一页</button></div>
<script>document.getElementById('next').onclick=()=>document.querySelectorAll('.slide').forEach((s,i)=>s.classList.toggle('active',i===1));</script>
</body></html>`;

function makeArtifact(kind: 'html-slides' | 'html', overrides: Partial<ArtifactReference> = {}): ArtifactReference {
  return {
    artifactId: `art-${kind}`,
    runId: 'run-1',
    reference: `call-1::art-${kind}`,
    name: kind === 'html-slides' ? 'deck.html' : 'page.html',
    artifactType: 'file',
    mimeType: 'text/html',
    size: 512,
    visibility: 'VISIBLE',
    accessState: 'AVAILABLE',
    previewSupported: true,
    downloadSupported: true,
    preview: { kind, schemaVersion: 'v1' },
    ...overrides,
  } as ArtifactReference;
}

function makeSource(content = SLIDES_HTML): ArtifactContentDataSource {
  return {
    loadPreview: vi.fn().mockResolvedValue({ kind: 'text', content }),
    download: vi.fn().mockResolvedValue(new Blob(['x'])),
    inspectPreview: vi.fn(),
  } as unknown as ArtifactContentDataSource;
}

function PaneHarness({ artifact, source }: { artifact: ArtifactReference; source: ArtifactContentDataSource }) {
  const [viewState, setViewState] = useState<ArtifactViewerState>(DEFAULT_VIEWER_STATE);
  return <ArtifactViewerPane
    artifact={artifact}
    runId="run-1"
    dataSource={source}
    cache={createArtifactPreviewCache()}
    refreshToken={0}
    viewState={viewState}
    onViewStateChange={(patch) => setViewState((current) => ({ ...current, ...patch }))}
    onRefresh={vi.fn()}
    onBackToList={vi.fn()}
    recentGroups={[]}
    onSelectArtifact={vi.fn()}
  />;
}

function renderPane(artifact: ArtifactReference, source = makeSource()) {
  return render(<PaneHarness artifact={artifact} source={source} />);
}

describe('T-20261228-502 检查器 Slides 演示预览宿主', () => {
  it('html-slides 走专用演示舞台与工具条；预览区为暖纸白舞台宿主', async () => {
    renderPane(makeArtifact('html-slides'));
    const stage = await screen.findByTestId('slides-stage');
    expect(stage).toBeInTheDocument();
    const toolbar = screen.getByRole('toolbar', { name: '查看器工具栏' });
    expect(within(toolbar).getByRole('button', { name: '预览' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(toolbar).getByRole('button', { name: '源码' })).toBeInTheDocument();
    expect(within(toolbar).getByRole('button', { name: '适应窗口' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(toolbar).getByRole('button', { name: '缩小' })).toBeInTheDocument();
    expect(within(toolbar).getByTestId('slides-zoom-value')).toHaveTextContent('100%');
    expect(within(toolbar).getByRole('button', { name: '放大' })).toBeInTheDocument();
    expect(within(toolbar).getByRole('button', { name: '全屏' })).toBeInTheDocument();
    // 不出现宿主假翻页/页码。
    expect(within(toolbar).queryByRole('button', { name: '上一页' })).not.toBeInTheDocument();
    expect(within(toolbar).queryByRole('button', { name: '下一页' })).not.toBeInTheDocument();
    expect(within(toolbar).queryByLabelText('页码')).not.toBeInTheDocument();

    const scrollRoot = screen.getByTestId('artifact-reader-scroll-root');
    expect(scrollRoot).toHaveAttribute('data-slides-preview', 'true');
    expect(scrollRoot.className).toMatch(/slidesPreviewArea/);
    const frame = screen.getByTitle('隔离的 HTML Artifact 预览');
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
    expect(frame.getAttribute('srcdoc')).toContain('id="next"');
  });

  it('源码模式隐藏舞台缩放/全屏控件，仍可切回预览', async () => {
    const user = userEvent.setup();
    renderPane(makeArtifact('html-slides'));
    await screen.findByTestId('slides-stage');
    const toolbar = screen.getByRole('toolbar', { name: '查看器工具栏' });
    await user.click(within(toolbar).getByRole('button', { name: '源码' }));

    expect(screen.getByTestId('artifact-source')).toHaveTextContent('id="next"');
    expect(screen.queryByTestId('slides-stage')).not.toBeInTheDocument();
    expect(within(toolbar).queryByRole('button', { name: '适应窗口' })).not.toBeInTheDocument();
    expect(within(toolbar).queryByRole('button', { name: '全屏' })).not.toBeInTheDocument();
    expect(within(toolbar).getByRole('button', { name: '源码' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('artifact-reader-scroll-root')).not.toHaveAttribute('data-slides-preview');

    await user.click(within(toolbar).getByRole('button', { name: '预览' }));
    expect(await screen.findByTestId('slides-stage')).toBeInTheDocument();
    expect(within(toolbar).getByRole('button', { name: '适应窗口' })).toBeInTheDocument();
  });

  it('普通 html 产物保持原 SandboxedHtml 渲染与工具条，不出现 Slides 舞台/缩放/全屏', async () => {
    renderPane(makeArtifact('html'));
    const frame = await screen.findByTitle('隔离的 HTML Artifact 预览');
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
    expect(frame.getAttribute('srcdoc')).toContain("default-src 'none'");
    expect(screen.queryByTestId('slides-stage')).not.toBeInTheDocument();
    const scrollRoot = screen.getByTestId('artifact-reader-scroll-root');
    expect(scrollRoot).not.toHaveAttribute('data-slides-preview');
    expect(scrollRoot.className).not.toMatch(/slidesPreviewArea/);
    const toolbar = screen.getByRole('toolbar', { name: '查看器工具栏' });
    expect(within(toolbar).queryByRole('button', { name: '适应窗口' })).not.toBeInTheDocument();
    expect(within(toolbar).queryByRole('button', { name: '全屏' })).not.toBeInTheDocument();
    expect(within(toolbar).queryByRole('button', { name: '缩小' })).not.toBeInTheDocument();
    expect(within(toolbar).queryByRole('button', { name: '适应宽度' })).not.toBeInTheDocument();
  });

  it('html-slides 缺失/无权限时保持既有状态面，不渲染空舞台或 Slides 工具条', async () => {
    renderPane(makeArtifact('html-slides', { accessState: 'FORBIDDEN' }));
    expect(await screen.findByText(/没有权限查看这个文件/)).toBeInTheDocument();
    expect(screen.queryByTestId('slides-stage')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '适应窗口' })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('slides-stage')).not.toBeInTheDocument());
  });
});
