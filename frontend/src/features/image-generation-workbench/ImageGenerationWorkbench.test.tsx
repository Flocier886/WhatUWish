import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ImageGenerationWorkbench } from './ImageGenerationWorkbench';
import { WorkbenchApiError, type ImageGenerationWorkbenchDataSource } from './ImageGenerationWorkbenchDataSource';

function source(overrides: Partial<ImageGenerationWorkbenchDataSource> = {}): ImageGenerationWorkbenchDataSource {
  return {
    generate: vi.fn().mockResolvedValue({ executionId: 'execution-1', status: 'completed', summary: '图片生成完成', artifacts: [{ artifactId: 'artifact-1', name: 'output.png', accessState: 'AVAILABLE', previewSupported: true, downloadSupported: true, preview: { kind: 'image', schemaVersion: 'v1' } }] }),
    cancel: vi.fn().mockResolvedValue({ executionId: 'execution-1', status: 'cancelling', accepted: true, retryable: true }),
    history: vi.fn().mockResolvedValue({ sessionId: 'session-image', pageNo: 1, pageSize: 12, total: 0, hasMore: false, items: [] }),
    loadPreview: vi.fn().mockResolvedValue(new Blob(['image'], { type: 'image/png' })),
    download: vi.fn().mockResolvedValue(new Blob(['image'], { type: 'image/png' })),
    ...overrides,
  };
}

function stubObjectUrls() {
  const createObjectURL = vi.fn(() => 'blob:workbench-image');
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

function artifact(id: string, name: string) {
  return {
    artifactId: id, name, accessState: 'AVAILABLE', previewSupported: true, downloadSupported: true,
    preview: { kind: 'image', schemaVersion: 'v1' },
  };
}

function historyPage(sessionId: string, summary: string, artifacts = [artifact('artifact-1', 'one.png'), artifact('artifact-2', 'two.png')]) {
  return {
    sessionId, pageNo: 1, pageSize: 12, total: 1, hasMore: false,
    items: [{ executionId: `execution-${sessionId}`, status: 'completed', summary, artifacts, startedAt: '2026-08-31T08:00:00Z' }],
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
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
    fireEvent.change(screen.getByRole('textbox', { name: '图片描述' }), { target: { value: '雨夜城市海报' } });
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

    fireEvent.change(screen.getByRole('textbox', { name: '图片描述' }), { target: { value: '失败请求' } });
    fireEvent.click(screen.getByRole('button', { name: '生成' }));

    expect(await screen.findByText('上游图片服务暂时不可用')).toBeInTheDocument();
    expect(screen.getByText('请检查模型配置或稍后重试；也可以刷新历史查看状态。')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '图片描述' })).toHaveValue('失败请求');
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

    fireEvent.click(screen.getByRole('button', { name: '图生图 / 编辑' }));
    const referenceOne = new File(['first'], 'first.png', { type: 'image/png' });
    const referenceTwo = new File(['second'], 'second.png', { type: 'image/png' });
    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();
    fireEvent.change(input!, { target: { files: [referenceOne, referenceTwo] } });
    expect(await screen.findByRole('img', { name: '参考图 1' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '参考图 2' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: '多图批处理' }));

    fireEvent.change(screen.getByRole('textbox', { name: '图片描述' }), { target: { value: '把背景改成黄昏' } });
    fireEvent.click(screen.getByRole('button', { name: '生成' }));

    await waitFor(() => expect(dataSource.generate).toHaveBeenCalledTimes(1));
    expect(dataSource.generate).toHaveBeenCalledWith(expect.objectContaining({
      mode: 'edits',
      references: [referenceOne, referenceTwo],
      masks: [],
    }));
  });

  it('默认多图批处理逐图调用，部分失败时保留成功结果和提示词', async () => {
    stubObjectUrls();
    installImageLoader();
    stubCanvasWithoutMask();
    const generate = vi.fn().mockImplementation(async ({ references }: { references: File[] }) => {
      if (references[0].name === 'second.png') throw new Error('第二张图片生成失败');
      return { executionId: 'edit-first', status: 'completed', summary: '第一张图片已生成', artifacts: [] };
    });
    const { container } = render(<ImageGenerationWorkbench sessionId="session-image" dataSource={source({ generate })} />);
    const first = new File(['first'], 'first.png', { type: 'image/png' });
    const second = new File(['second'], 'second.png', { type: 'image/png' });
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [first, second] } });
    expect(await screen.findByRole('checkbox', { name: '多图批处理' })).toBeChecked();
    fireEvent.change(screen.getByRole('textbox', { name: '图片描述' }), { target: { value: '修改背景' } });
    fireEvent.click(screen.getByRole('button', { name: '生成' }));

    await waitFor(() => expect(generate).toHaveBeenCalledTimes(2));
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({ references: [first], masks: [], outputFileName: 'first' }));
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({ references: [second], masks: [], outputFileName: 'second' }));
    expect(await screen.findByText('第一张图片已生成')).toBeInTheDocument();
    expect(await screen.findByText('第二张图片生成失败')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '图片描述' })).toHaveValue('修改背景');
  });

  it('结果卡通过 executionId 获取 Blob，下载和卸载后释放临时 Object URL', async () => {
    const { createObjectURL, revokeObjectURL } = stubObjectUrls();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const dataSource = source();
    const view = render(<ImageGenerationWorkbench sessionId="session-image" dataSource={dataSource} />);
    fireEvent.change(screen.getByRole('textbox', { name: '图片描述' }), { target: { value: '日落海报' } });
    fireEvent.click(screen.getByRole('button', { name: '生成' }));

    await screen.findByRole('img', { name: 'output.png' });
    fireEvent.click(screen.getByRole('button', { name: '下载 output.png' }));
    await waitFor(() => expect(dataSource.download).toHaveBeenCalledWith('execution-1', 'artifact-1'));
    await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:workbench-image'));

    view.unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:workbench-image');
  });

  it('T-228：生成设置是标准 Dialog，Esc 关闭并把焦点归还设置触发点', async () => {
    const user = userEvent.setup();
    render(<ImageGenerationWorkbench sessionId="session-image" dataSource={source()} />);
    const trigger = screen.getByRole('button', { name: '生成设置' });
    await user.click(trigger);
    expect(await screen.findByRole('dialog', { name: '生成设置' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '生成设置' })).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it('T-237：设置弹层背景 inert/aria-hidden，遮罩点击关闭后焦点回设置按钮', async () => {
    const user = userEvent.setup();
    const { container } = render(<div id="root"><ImageGenerationWorkbench sessionId="session-image" dataSource={source()} /></div>);
    const root = container.querySelector<HTMLElement>('#root')!;
    const trigger = screen.getByRole('button', { name: '生成设置' });
    await user.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: '生成设置' });
    expect(root).toHaveAttribute('inert');
    expect(root).toHaveAttribute('aria-hidden', 'true');

    fireEvent.mouseDown(dialog.parentElement!);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '生成设置' })).not.toBeInTheDocument());
    expect(root).not.toHaveAttribute('inert');
    expect(root).not.toHaveAttribute('aria-hidden');
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('T-237：历史大写 COMPLETED/FAILED/GENERATING 归一化标签与 data-status', async () => {
    const history = vi.fn().mockResolvedValue({
      sessionId: 'session-image', pageNo: 1, pageSize: 12, total: 3, hasMore: false,
      items: [
        { executionId: 'h-completed', status: 'COMPLETED', summary: '大写完成', artifacts: [], startedAt: '2026-08-31T08:00:00Z' },
        { executionId: 'h-failed', status: 'FAILED', summary: '大写失败', artifacts: [], startedAt: '2026-08-31T08:00:00Z' },
        { executionId: 'h-generating', status: 'GENERATING', summary: '大写生成中', artifacts: [], startedAt: '2026-08-31T08:00:00Z' },
      ],
    });
    const { container } = render(<ImageGenerationWorkbench sessionId="session-image" dataSource={source({ history })} />);
    expect(await screen.findByText('大写完成')).toBeInTheDocument();
    // DOM 状态属性统一小写，才能命中 CSS module 的小写 data-status 选择器。
    const statusSpan = (label: string) => Array.from(container.querySelectorAll<HTMLElement>('span[data-status]'))
      .find((span) => span.textContent?.includes(label)) ?? null;
    expect(statusSpan('已完成')).toHaveAttribute('data-status', 'completed');
    expect(statusSpan('失败')).toHaveAttribute('data-status', 'failed');
    expect(statusSpan('生成中')).toHaveAttribute('data-status', 'generating');
    // 状态标签统一使用 Badge 语义 tone，不只靠颜色区分。
    expect(statusSpan('已完成')?.querySelector('[data-tone="success"]')).not.toBeNull();
    expect(statusSpan('失败')?.querySelector('[data-tone="danger"]')).not.toBeNull();
    expect(statusSpan('生成中')?.querySelector('[data-tone="info"]')).not.toBeNull();
    expect(container.querySelector('span[data-status="COMPLETED"]')).toBeNull();
  });

  it('上游返回图片少于请求数量时显示真实数量', async () => {
    const dataSource = source({ generate: vi.fn().mockResolvedValue({
      executionId: 'short-output', status: 'completed', summary: '图片编辑完成', requestedCount: 2, generatedCount: 1, artifacts: [],
    }) });
    render(<ImageGenerationWorkbench sessionId="session-image" dataSource={dataSource} />);
    fireEvent.click(screen.getByRole('button', { name: '生成设置' }));
    fireEvent.change(screen.getByRole('spinbutton', { name: '输出数量' }), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: '关闭生成设置' }));
    fireEvent.change(screen.getByRole('textbox', { name: '图片描述' }), { target: { value: '海报' } });
    fireEvent.click(screen.getByRole('button', { name: '生成' }));
    expect(await screen.findByRole('status')).toHaveTextContent('请求 2 张，实际生成 1 张');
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

  it('全选/取消全选后顺序下载所选图片并汇总成功数量', async () => {
    stubObjectUrls();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const firstDownload = deferred<Blob>();
    const download = vi.fn()
      .mockReturnValueOnce(firstDownload.promise)
      .mockResolvedValueOnce(new Blob(['second'], { type: 'image/png' }));
    const dataSource = source({
      history: vi.fn().mockResolvedValue(historyPage('session-image', '两张作品')),
      download,
    });
    render(<ImageGenerationWorkbench sessionId="session-image" dataSource={dataSource} />);

    expect(await screen.findByRole('checkbox', { name: '选择 one.png' })).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: '全选' }));
    expect(screen.getByRole('checkbox', { name: '选择 one.png' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: '选择 two.png' })).toBeChecked();
    expect(screen.getByRole('button', { name: '取消全选' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /下载所选/ }));
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
    expect(download).toHaveBeenNthCalledWith(1, 'execution-session-image', 'artifact-1');

    firstDownload.resolve(new Blob(['first'], { type: 'image/png' }));
    await waitFor(() => expect(download).toHaveBeenCalledTimes(2));
    expect(download).toHaveBeenNthCalledWith(2, 'execution-session-image', 'artifact-2');
    expect(await screen.findByText('已下载 2 张图片。')).toBeInTheDocument();
  });

  it('批量下载部分失败时汇总成功数与失败文件名，并可重试失败项', async () => {
    stubObjectUrls();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const download = vi.fn()
      .mockResolvedValueOnce(new Blob(['first'], { type: 'image/png' }))
      .mockRejectedValueOnce(new Error('第二张下载失败'))
      .mockResolvedValueOnce(new Blob(['second'], { type: 'image/png' }));
    const dataSource = source({
      history: vi.fn().mockResolvedValue(historyPage('session-image', '两张作品')),
      download,
    });
    render(<ImageGenerationWorkbench sessionId="session-image" dataSource={dataSource} />);

    await screen.findByRole('checkbox', { name: '选择 two.png' });
    fireEvent.click(screen.getByRole('button', { name: '全选' }));
    fireEvent.click(screen.getByRole('button', { name: /下载所选/ }));

    expect(await screen.findByText('已下载 1 张，1 张失败：two.png。')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: '选择 one.png' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: '选择 two.png' })).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: '重试失败项' }));
    expect(await screen.findByText('已下载 1 张图片。')).toBeInTheDocument();
    expect(download).toHaveBeenCalledTimes(3);
  });

  it('切换会话清空旧会话结果与选择，只加载新会话历史', async () => {
    stubObjectUrls();
    const history = vi.fn().mockImplementation(async (sessionId: string) => historyPage(sessionId, `${sessionId} 的作品`));
    const dataSource = source({ history });
    const view = render(<ImageGenerationWorkbench sessionId="session-a" dataSource={dataSource} />);

    expect(await screen.findByText('session-a 的作品')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '全选' }));
    expect(screen.getByRole('button', { name: /下载所选 \(2\)/ })).toBeInTheDocument();

    view.rerender(<ImageGenerationWorkbench sessionId="session-b" dataSource={dataSource} />);

    expect(await screen.findByText('session-b 的作品')).toBeInTheDocument();
    expect(screen.queryByText('session-a 的作品')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /下载所选/ })).toHaveTextContent('下载所选');
    expect(history).toHaveBeenLastCalledWith('session-b', 1, 12);
  });

  it('旧会话历史晚到时不会写入新会话', async () => {
    stubObjectUrls();
    const oldPage = deferred<ReturnType<typeof historyPage>>();
    const history = vi.fn().mockImplementation((sessionId: string) => sessionId === 'session-a'
      ? oldPage.promise
      : Promise.resolve(historyPage('session-b', '新会话图片')));
    const dataSource = source({ history });
    const view = render(<ImageGenerationWorkbench sessionId="session-a" dataSource={dataSource} />);

    view.rerender(<ImageGenerationWorkbench sessionId="session-b" dataSource={dataSource} />);
    expect(await screen.findByText('新会话图片')).toBeInTheDocument();

    await act(async () => {
      oldPage.resolve(historyPage('session-a', '旧会话图片'));
      await oldPage.promise;
    });
    expect(screen.queryByText('旧会话图片')).not.toBeInTheDocument();
    expect(screen.getByText('新会话图片')).toBeInTheDocument();
  });

  it('切换会话后旧会话进行中的本地生成结果不会进入新会话', async () => {
    stubObjectUrls();
    const generation = deferred<Awaited<ReturnType<ImageGenerationWorkbenchDataSource['generate']>>>();
    const dataSource = source({
      generate: vi.fn().mockReturnValue(generation.promise),
      history: vi.fn().mockImplementation(async (sessionId: string) => historyPage(sessionId, `${sessionId} 历史`, [])),
    });
    const view = render(<ImageGenerationWorkbench sessionId="session-a" dataSource={dataSource} />);

    fireEvent.change(screen.getByRole('textbox', { name: '图片描述' }), { target: { value: '旧会话任务' } });
    fireEvent.click(screen.getByRole('button', { name: '生成' }));
    expect((await screen.findAllByText('旧会话任务')).length).toBeGreaterThan(0);

    view.rerender(<ImageGenerationWorkbench sessionId="session-b" dataSource={dataSource} />);
    const results = await screen.findByRole('region', { name: '我的图片' });
    expect(within(results).queryByText('旧会话任务')).not.toBeInTheDocument();

    await act(async () => {
      generation.resolve({ executionId: 'old-execution', status: 'completed', summary: '旧会话生成完成', artifacts: [] });
      await generation.promise;
    });
    expect(within(results).queryByText('旧会话生成完成')).not.toBeInTheDocument();
    expect(within(results).getByText('session-b 历史')).toBeInTheDocument();
  });

  it('离线进入时不请求历史，并禁用生成与刷新', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const dataSource = source();
    render(<ImageGenerationWorkbench sessionId="session-image" dataSource={dataSource} />);

    expect(await screen.findByText(/网络不可用：生成、刷新和下载已暂停/)).toBeInTheDocument();
    expect(dataSource.history).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '生成' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '刷新图片历史' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /下载所选/ })).toBeDisabled();
  });

  it('离线时禁用生成、刷新、下载与批量下载并说明原因', async () => {
    stubObjectUrls();
    const dataSource = source({ history: vi.fn().mockResolvedValue(historyPage('session-image', '离线前的作品')) });
    render(<ImageGenerationWorkbench sessionId="session-image" dataSource={dataSource} />);
    await screen.findByText('离线前的作品');

    act(() => { window.dispatchEvent(new Event('offline')); });

    expect(await screen.findByText(/网络不可用：生成、刷新和下载已暂停/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '生成' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '刷新图片历史' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: '选择 one.png' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '下载 one.png' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '全选' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /下载所选/ })).toBeDisabled();
  });

  it('运行中显示停止按钮，提交中禁用，受理后进入取消中并刷新历史', async () => {
    const generation = deferred<Awaited<ReturnType<ImageGenerationWorkbenchDataSource['generate']>>>();
    const cancelResult = deferred<Awaited<ReturnType<ImageGenerationWorkbenchDataSource['cancel']>>>();
    const cancel = vi.fn().mockReturnValue(cancelResult.promise);
    const history = vi.fn().mockResolvedValue({ sessionId: 'session-image', pageNo: 1, pageSize: 12, total: 0, hasMore: false, items: [] });
    const dataSource = source({ generate: vi.fn().mockReturnValue(generation.promise), cancel, history });
    render(<ImageGenerationWorkbench sessionId="session-image" dataSource={dataSource} />);

    fireEvent.change(screen.getByRole('textbox', { name: '图片描述' }), { target: { value: '长任务' } });
    fireEvent.click(screen.getByRole('button', { name: '生成' }));
    const cancelButton = await screen.findByRole('button', { name: '停止生成：长任务' });
    fireEvent.click(cancelButton);

    await waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
    const executionId = cancel.mock.calls[0][0] as string;
    expect(dataSource.generate).toHaveBeenCalledWith(expect.objectContaining({ executionId }));
    const pendingButton = screen.getByRole('button', { name: '取消中：长任务' });
    expect(pendingButton).toBeDisabled();

    await act(async () => {
      cancelResult.resolve({ executionId, status: 'cancelling', accepted: true, retryable: true });
      await cancelResult.promise;
    });
    expect(await screen.findByText('已请求停止，正在等待图片生成结束。')).toBeInTheDocument();
    expect(screen.getByText('取消中')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '取消中：长任务' })).toBeDisabled();
    await waitFor(() => expect(history).toHaveBeenCalledTimes(2));

    await act(async () => {
      generation.resolve({ executionId, status: 'cancelled', summary: '图片生成已由用户取消。', errorMessage: '图片生成已由用户取消。', artifacts: [] });
      await generation.promise;
    });
    expect(await screen.findByText('已取消')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /停止生成|取消中/ })).not.toBeInTheDocument();
  });

  it('取消返回已终态时更新状态并给出可读提示', async () => {
    const generation = deferred<Awaited<ReturnType<ImageGenerationWorkbenchDataSource['generate']>>>();
    const cancel = vi.fn().mockResolvedValue({ executionId: 'done', status: 'completed', accepted: false, retryable: false });
    const dataSource = source({ generate: vi.fn().mockReturnValue(generation.promise), cancel });
    render(<ImageGenerationWorkbench sessionId="session-image" dataSource={dataSource} />);

    fireEvent.change(screen.getByRole('textbox', { name: '图片描述' }), { target: { value: '已完成任务' } });
    fireEvent.click(screen.getByRole('button', { name: '生成' }));
    fireEvent.click(await screen.findByRole('button', { name: '停止生成：已完成任务' }));

    expect(await screen.findByText('图片生成已结束（已完成），已刷新当前状态。')).toBeInTheDocument();
    expect(screen.getByText('已完成')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /停止生成/ })).not.toBeInTheDocument();
    await act(async () => {
      generation.resolve({ executionId: 'done', status: 'completed', summary: '图片生成完成', artifacts: [] });
      await generation.promise;
    });
  });

  it('取消冲突时显示可读错误、刷新历史并恢复按钮', async () => {
    const generation = deferred<Awaited<ReturnType<ImageGenerationWorkbenchDataSource['generate']>>>();
    const cancel = vi.fn().mockRejectedValue(new WorkbenchApiError('图片生成当前无法停止，请刷新后查看。', 'image_generation_not_cancellable'));
    const history = vi.fn().mockResolvedValue({ sessionId: 'session-image', pageNo: 1, pageSize: 12, total: 0, hasMore: false, items: [] });
    const dataSource = source({ generate: vi.fn().mockReturnValue(generation.promise), cancel, history });
    render(<ImageGenerationWorkbench sessionId="session-image" dataSource={dataSource} />);

    fireEvent.change(screen.getByRole('textbox', { name: '图片描述' }), { target: { value: '冲突任务' } });
    fireEvent.click(screen.getByRole('button', { name: '生成' }));
    fireEvent.click(await screen.findByRole('button', { name: '停止生成：冲突任务' }));

    expect(await screen.findByText('图片生成当前无法停止，请刷新后查看。')).toBeInTheDocument();
    await waitFor(() => expect(history).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole('button', { name: '停止生成：冲突任务' })).toBeEnabled());
    await act(async () => {
      generation.resolve({ executionId: 'conflict', status: 'failed', errorMessage: '生成失败', artifacts: [] });
      await generation.promise;
    });
  });

  it('历史中的运行中/取消中/已取消状态正确映射，运行中条目可取消', async () => {
    const cancel = vi.fn().mockResolvedValue({ executionId: 'h-running', status: 'cancelling', accepted: true, retryable: true });
    const history = vi.fn().mockResolvedValue({
      sessionId: 'session-image', pageNo: 1, pageSize: 12, total: 3, hasMore: false,
      items: [
        { executionId: 'h-running', status: 'RUNNING', summary: '运行中任务', artifacts: [], startedAt: '2026-08-31T08:00:00Z' },
        { executionId: 'h-cancelling', status: 'CANCELLING', summary: '取消中任务', artifacts: [], startedAt: '2026-08-31T08:00:00Z' },
        { executionId: 'h-cancelled', status: 'CANCELLED', summary: '已取消任务', artifacts: [], startedAt: '2026-08-31T08:00:00Z' },
      ],
    });
    render(<ImageGenerationWorkbench sessionId="session-image" dataSource={source({ cancel, history })} />);

    expect(await screen.findByText('已取消')).toBeInTheDocument();
    expect(screen.getByText('取消中')).toBeInTheDocument();
    expect(screen.getByText('生成中')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '取消中：取消中任务' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '停止生成：运行中任务' }));
    await waitFor(() => expect(cancel).toHaveBeenCalledWith('h-running'));
  });
});
