import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ArtifactReference } from '@/domain/runtime/types';
import type { ArtifactContentDataSource } from '../gateway/ArtifactContentDataSource';
import type { ArtifactViewV1 } from '../view/ArtifactView';
import { ArtifactViewerPane } from './ArtifactViewerPane';
import { createArtifactPreviewCache } from './useArtifactPreviewCache';
import { DEFAULT_VIEWER_STATE } from './viewState';

const base: ArtifactReference = {
  artifactId: 'art-oversize',
  runId: 'run-1',
  reference: 'call-1::art-oversize',
  name: 'oversize.mp3',
  artifactType: 'file',
  mimeType: 'audio/mpeg',
  size: 34603018,
  visibility: 'VISIBLE',
  accessState: 'AVAILABLE',
  previewSupported: false,
  downloadSupported: true,
};

function view(overrides: Partial<ArtifactViewV1> = {}): ArtifactViewV1 {
  return {
    schemaVersion: 'v1', artifactId: 'art-oversize', reference: 'call-1::art-oversize', name: 'oversize.mp3',
    artifactType: 'file', mimeType: 'audio/mpeg', size: 34603018, visibility: 'VISIBLE', primary: null,
    access: { state: 'AVAILABLE', missingReason: null, missingMessage: null },
    preview: null,
    capabilities: { preview: false, download: true },
    ...overrides,
  };
}

function artifactWith(value: ArtifactViewV1): ArtifactReference {
  return { ...base, view: value } as ArtifactReference;
}

function dataSource(): ArtifactContentDataSource {
  return {
    loadPreview: vi.fn(),
    download: vi.fn().mockResolvedValue(new Blob(['x'])),
    inspectPreview: vi.fn(),
    loadPreviewConditional: vi.fn(),
  } as unknown as ArtifactContentDataSource;
}

function renderPane(artifact: ArtifactReference, source = dataSource()) {
  return render(<ArtifactViewerPane
    artifact={artifact}
    runId="run-1"
    dataSource={source}
    cache={createArtifactPreviewCache()}
    refreshToken={0}
    viewState={DEFAULT_VIEWER_STATE}
    onViewStateChange={vi.fn()}
    onRefresh={vi.fn()}
    onBackToList={vi.fn()}
    recentGroups={[]}
    onSelectArtifact={vi.fn()}
  />);
}

describe('ArtifactViewerPane 类型展示（T-171）', () => {
  it.each([
    ['pptx', 'PPTX'],
    ['legacy-doc', 'Word'],
    ['docx', 'DOCX'],
  ] as const)('检查器“文件类型”对 %s 显示 %s，不折叠为 DOCX', (kind, label) => {
    renderPane(artifactWith(view({
      name: `fixture.${kind}`,
      preview: { kind, schemaVersion: 'v1' },
      // 关闭预览加载，只断言详情区的展示身份；renderer 解析不受影响。
      capabilities: { preview: false, download: true },
    })));

    const typeRow = screen.getByText('文件类型').closest('div');
    expect(typeRow).toHaveTextContent(label);
    if (kind !== 'docx') expect(typeRow).not.toHaveTextContent('DOCX');
  });
});

describe('ArtifactViewerPane oversize', () => {
  it('T-166：previewUnavailable=OVERSIZE 显示大小/上限/下载与返回，且不发预览 GET/HEAD', async () => {
    const source = dataSource();
    renderPane(artifactWith(view({
      previewUnavailable: { reason: 'OVERSIZE', size: 34603018, limit: 33554432 },
    })), source);

    const oversize = await screen.findByTestId('artifact-oversize');
    expect(oversize).toHaveTextContent('文件过大，未加载预览');
    expect(oversize).toHaveTextContent('33.0 MB');
    expect(oversize).toHaveTextContent('32.0 MB');
    expect(oversize).toHaveTextContent('下载文件');
    expect(oversize).toHaveTextContent('返回列表');
    expect(screen.queryByText(/此格式暂不支持预览/)).not.toBeInTheDocument();
    expect(screen.queryByText(/预览服务暂时不可用/)).not.toBeInTheDocument();

    await waitFor(() => expect(source.loadPreview).not.toHaveBeenCalled());
    expect(source.inspectPreview).not.toHaveBeenCalled();
    expect(source.loadPreviewConditional).not.toHaveBeenCalled();
  });

  it('T-166：无 previewUnavailable 的旧数据保持“格式不支持”并可下载', () => {
    renderPane(artifactWith(view()));
    expect(screen.getByText(/此格式暂不支持预览/)).toBeInTheDocument();
    expect(screen.queryByTestId('artifact-oversize')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '下载文件 oversize.mp3' })).toBeInTheDocument();
  });

  it('T-166：非法 previewUnavailable 不触发超限版式', () => {
    const source = dataSource();
    renderPane(artifactWith(view({
      previewUnavailable: { reason: 'OVERSIZE', size: 34603018, limit: Number.NaN } as never,
    })), source);
    expect(screen.getByText(/此格式暂不支持预览/)).toBeInTheDocument();
    expect(screen.queryByTestId('artifact-oversize')).not.toBeInTheDocument();
    expect(source.loadPreview).not.toHaveBeenCalled();
  });
});
