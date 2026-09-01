import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ImageGenerationWorkbench } from './ImageGenerationWorkbench';
import type { ImageGenerationWorkbenchDataSource } from './ImageGenerationWorkbenchDataSource';

function source(overrides: Partial<ImageGenerationWorkbenchDataSource> = {}): ImageGenerationWorkbenchDataSource {
  return {
    generate: vi.fn().mockResolvedValue({ executionId: 'execution-1', status: 'completed', summary: '图片生成完成', artifacts: [{ artifactId: 'artifact-1', name: 'output.png', accessState: 'AVAILABLE', previewSupported: true, downloadSupported: true, preview: { kind: 'image', schemaVersion: 'v1' } }] }),
    history: vi.fn().mockResolvedValue({ sessionId: 'session-image', pageNo: 1, pageSize: 12, total: 0, hasMore: false, items: [] }),
    loadPreview: vi.fn().mockResolvedValue(new Blob(['image'], { type: 'image/png' })),
    download: vi.fn().mockResolvedValue(new Blob(['image'], { type: 'image/png' })),
    ...overrides,
  };
}

function stubObjectUrls() {
  const createObjectURL = vi.fn((_: Blob) => 'blob:workbench-image');
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
  return { createObjectURL, revokeObjectURL };
}

function installImageLoader() {
  class TestImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    naturalWidth = 640;
    naturalHeight = 480;

    set src(_: string) {
      queueMicrotask(() => this.onload?.());
    }
  }

  vi.stubGlobal('Image', TestImage);
}

function stubCanvasWithoutMask() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
}

describe('ImageGenerationWorkbench', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('通过直接工作台请求更新本地生成结果，而不调用 Runtime Replay', async () => {
    stubObjectUrls();
    const dataSource = source();
    render(<ImageGenerationWorkbench sessionId="session-image" dataSource={dataSource} />);
    fireEvent.change(screen.getByPlaceholderText('描述希望生成的画面、主体和风格'), { target: { value: '雨夜城市海报' } });
    fireEvent.click(screen.getByRole('button', { name: '生成' }));
    await waitFor(() => expect(dataSource.generate).toHaveBeenCalledTimes(1));
    expect(dataSource.generate).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'session-image', prompt: '雨夜城市海报', mode: 'images' }));
    expect(await screen.findByText('图片生成完成')).toBeInTheDocument();
    expect(dataSource.loadPreview).toHaveBeenCalledWith('execution-1', 'artifact-1', expect.any(AbortSignal));
  });

  it('直接请求失败时只更新当前生成项，保留已恢复的历史批次', async () => {
    const dataSource = source({
      generate: vi.fn().mockRejectedValue(new Error('上游图片服务暂时不可用')),
      history: vi.fn().mockResolvedValue({
        sessionId: 'session-image', pageNo: 1, pageSize: 12, total: 1, hasMore: false,
        items: [{ executionId: 'history-1', status: 'completed', summary: '此前的作品', artifacts: [], startedAt: '2026-08-31T08:00:00Z' }],
      }),
    });
    render(<ImageGenerationWorkbench sessionId="session-image" dataSource={dataSource} />);
    expect((await screen.findAllByText('此前的作品')).length).toBeGreaterThan(0);

    fireEvent.change(screen.getByPlaceholderText('描述希望生成的画面、主体和风格'), { target: { value: '失败请求' } });
    fireEvent.click(screen.getByRole('button', { name: '生成' }));

    expect(await screen.findByText('上游图片服务暂时不可用')).toBeInTheDocument();
    expect(screen.getAllByText('此前的作品').length).toBeGreaterThan(0);
    expect(dataSource.loadPreview).not.toHaveBeenCalled();
  });

  it('编辑模式保留参考图顺序，并仍通过独立工作台数据源提交 multipart 请求', async () => {
    stubObjectUrls();
    installImageLoader();
    stubCanvasWithoutMask();
    const dataSource = source({
      generate: vi.fn().mockResolvedValue({ executionId: 'edit-1', status: 'completed', summary: '编辑完成', artifacts: [] }),
    });
    const { container } = render(<ImageGenerationWorkbench sessionId="session-image" dataSource={dataSource} />);

    fireEvent.change(screen.getByRole('combobox', { name: '生成模式' }), { target: { value: 'edits' } });
    const referenceOne = new File(['first'], 'first.png', { type: 'image/png' });
    const referenceTwo = new File(['second'], 'second.png', { type: 'image/png' });
    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();
    fireEvent.change(input!, { target: { files: [referenceOne, referenceTwo] } });
    expect(await screen.findByText('1. first.png')).toBeInTheDocument();
    expect(screen.getByText('2. second.png')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('描述需要保留和需要修改的内容'), { target: { value: '把背景改成黄昏' } });
    fireEvent.click(screen.getByRole('button', { name: '生成' }));

    await waitFor(() => expect(dataSource.generate).toHaveBeenCalledTimes(1));
    expect(dataSource.generate).toHaveBeenCalledWith(expect.objectContaining({
      mode: 'edits',
      references: [referenceOne, referenceTwo],
      masks: [],
    }));
  });

  it('结果卡通过 executionId 获取 Blob，下载和卸载后释放临时 Object URL', async () => {
    const { createObjectURL, revokeObjectURL } = stubObjectUrls();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const dataSource = source();
    const view = render(<ImageGenerationWorkbench sessionId="session-image" dataSource={dataSource} />);
    fireEvent.change(screen.getByPlaceholderText('描述希望生成的画面、主体和风格'), { target: { value: '日落海报' } });
    fireEvent.click(screen.getByRole('button', { name: '生成' }));

    await screen.findByRole('img', { name: 'output.png' });
    fireEvent.click(screen.getByRole('button', { name: '下载 output.png' }));
    await waitFor(() => expect(dataSource.download).toHaveBeenCalledWith('execution-1', 'artifact-1'));
    await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:workbench-image'));

    view.unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:workbench-image');
  });

  it('历史分页只追加工作台 execution 批次', async () => {
    const history = vi.fn()
      .mockResolvedValueOnce({ sessionId: 'session-image', pageNo: 1, pageSize: 12, total: 2, hasMore: true, items: [{ executionId: 'history-1', status: 'completed', summary: '第一张图', artifacts: [], startedAt: '2026-08-31T08:00:00Z' }] })
      .mockResolvedValueOnce({ sessionId: 'session-image', pageNo: 2, pageSize: 12, total: 2, hasMore: false, items: [{ executionId: 'history-2', status: 'completed', summary: '第二张图', artifacts: [], startedAt: '2026-08-30T08:00:00Z' }] });
    const dataSource = source({ history });
    render(<ImageGenerationWorkbench sessionId="session-image" dataSource={dataSource} />);
    expect((await screen.findAllByText('第一张图')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: '加载更多' }));
    expect(await screen.findByText('第二张图')).toBeInTheDocument();
    expect(history).toHaveBeenNthCalledWith(2, 'session-image', 2, 12);
  });
});
