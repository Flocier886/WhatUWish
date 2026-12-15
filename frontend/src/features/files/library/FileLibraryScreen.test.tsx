import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/gateways/app-error';
import { conversationFileApi, type ConversationFile, type ConversationFilePage } from '@/gateways/ConversationFileApi';
import { ToastProvider } from '@/components/ui';
import { FileLibraryScreen } from './FileLibraryScreen';

vi.mock('@/gateways/ConversationFileApi', () => ({
  conversationFileApi: {
    listLibrary: vi.fn(),
    quota: vi.fn(),
    remove: vi.fn(),
    upload: vi.fn(),
    content: vi.fn(),
    archive: vi.fn(),
    list: vi.fn(),
    metadata: vi.fn(),
  },
}));

function file(id: string, name: string, size = 2048): ConversationFile {
  return {
    fileId: id,
    sessionId: 'session-1',
    name,
    mimeType: 'text/plain',
    size,
    status: 'READY',
    createdAt: '2026-12-03T00:00:00Z',
    preview: { kind: 'text', schemaVersion: 'v1' },
    downloadSupported: true,
  };
}

function page(items: ConversationFile[], nextCursor: string | null = null): ConversationFilePage {
  return { items, nextCursor };
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname + location.search}</output>;
}

function screenElement(activeSessionId = 'session-1', entry = '/files') {
  return <ToastProvider>
    <MemoryRouter initialEntries={[entry]}>
      <FileLibraryScreen sessionTitles={{ 'session-1': '市场研究' }}
        sessionOptions={[{ value: 'session-1', label: '市场研究' }]} activeSessionId={activeSessionId} />
      <LocationProbe />
    </MemoryRouter>
  </ToastProvider>;
}

function renderScreen(activeSessionId = 'session-1', entry = '/files') {
  return render(screenElement(activeSessionId, entry));
}

describe('FileLibraryScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(conversationFileApi.quota).mockResolvedValue({
      usedBytes: 2048, usedFiles: 2, maxFileBytes: 32 * 1024 * 1024, maxFilesPerSession: 50,
    });
    vi.mocked(conversationFileApi.remove).mockResolvedValue(undefined);
    vi.mocked(conversationFileApi.content).mockResolvedValue(new Blob(['download']));
    vi.mocked(conversationFileApi.archive).mockResolvedValue({
      blob: new Blob(['PK']), filename: 'workspace-session-1.zip',
    });
    vi.mocked(conversationFileApi.listLibrary).mockImplementation(async (query) => {
      if (query?.sessionId) return page([]);
      return page([file('f-1', '报告.txt')]);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('文件行可访问名称包含可见类型/大小/日期/状态', async () => {
    renderScreen();
    const row = await screen.findByRole('button', { name: /打开文件 报告\.txt/ });
    const label = row.getAttribute('aria-label') ?? '';
    for (const visible of ['报告.txt', '文本', '2.0 KB', '12/3', '可预览']) {
      expect(label).toContain(visible);
    }
  });

  it('上传中可取消：中止请求、移除队列且不插入文件', async () => {
    const user = userEvent.setup();
    let uploadSignal: AbortSignal | undefined;
    vi.mocked(conversationFileApi.upload).mockImplementation((_sessionId, _file, onProgress, signal) => {
      onProgress(35);
      uploadSignal = signal;
      return new Promise<ConversationFile>((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    });
    renderScreen();

    await screen.findByText('报告.txt');
    await user.upload(screen.getByLabelText('选择文件上传'), new File(['content'], '大报告.txt', { type: 'text/plain' }));

    expect(await screen.findByText('大报告.txt')).toBeInTheDocument();
    expect(conversationFileApi.upload).toHaveBeenCalledWith('session-1', expect.any(File), expect.any(Function), expect.any(AbortSignal));
    expect(await screen.findByRole('progressbar', { name: '上传进度 大报告.txt' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '取消上传 大报告.txt' }));
    await waitFor(() => expect(screen.queryByText('大报告.txt')).not.toBeInTheDocument());
    expect(uploadSignal?.aborted).toBe(true);
    expect(conversationFileApi.upload).toHaveBeenCalledTimes(1);
  });

  it('按会话分组展示真实文件并标注可预览状态', async () => {
    renderScreen();
    const group = await screen.findByRole('region', { name: '市场研究 的文件' });
    expect(group).toHaveTextContent('1 个文件');
    expect(group).toHaveTextContent('报告.txt');
    expect(group).toHaveTextContent('可预览');
    expect(screen.getByTestId('location')).toHaveTextContent('/files');
  });

  it('无激活会话且文件库为空时只出现一条新建会话提示', async () => {
    vi.mocked(conversationFileApi.listLibrary).mockResolvedValue(page([]));
    renderScreen('');

    await screen.findByText('文件库还是空的');
    expect(screen.getAllByText(/先选择或新建/)).toHaveLength(1);
    expect(screen.queryByText(/还没有激活会话/)).not.toBeInTheDocument();
  });

  it('无激活会话但已有历史文件时上传区只提示一次', async () => {
    renderScreen('');

    await screen.findByText('报告.txt');
    // 非空列表没有空态区，上传区保留唯一一条无会话提示。
    expect(screen.getAllByText(/先选择或新建/)).toHaveLength(1);
    expect(screen.queryByText('先选择或新建一个会话，再上传第一个文件。')).not.toBeInTheDocument();
  });

  it('删除确认失败时保留文件行并恢复可操作状态', async () => {
    const user = userEvent.setup();
    vi.mocked(conversationFileApi.remove).mockRejectedValueOnce(new Error('服务暂时不可用'));
    renderScreen();

    await screen.findByText('报告.txt');
    await user.click(screen.getByRole('button', { name: '删除文件 报告.txt' }));
    const keep = await screen.findByRole('button', { name: '保留文件' });
    expect(keep).toHaveFocus();
    await user.click(screen.getByRole('button', { name: '删除文件' }));

    expect(await screen.findByText('删除失败，请重试。')).toBeInTheDocument();
    expect(screen.getAllByText('报告.txt').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: '删除文件' })).not.toBeDisabled();
  });

  it('上传成功后当前会话筛选不包含该文件时不插入列表', async () => {
    const user = userEvent.setup();
    vi.mocked(conversationFileApi.listLibrary).mockResolvedValue(page([]));
    vi.mocked(conversationFileApi.upload).mockResolvedValue(file('f-2', '新报告.txt'));
    renderScreen('session-1', '/files?session=session-2');

    await screen.findByText('没有匹配的文件');
    await user.upload(screen.getByLabelText('选择文件上传'), new File(['content'], '新报告.txt', { type: 'text/plain' }));

    expect(await screen.findByText('已上传 新报告.txt')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '打开文件 新报告.txt' })).not.toBeInTheDocument();
  });

  it('上传成功后当前 q 不匹配时不插入列表', async () => {
    const user = userEvent.setup();
    vi.mocked(conversationFileApi.listLibrary).mockImplementation(async (query) => (
      query?.q ? page([]) : page([file('f-1', '报告.txt')])
    ));
    vi.mocked(conversationFileApi.upload).mockResolvedValue(file('f-2', '新报告.txt'));
    renderScreen('session-1', '/files?q=季度');

    await screen.findByText('没有匹配的文件');
    await user.upload(screen.getByLabelText('选择文件上传'), new File(['content'], '新报告.txt', { type: 'text/plain' }));

    expect(await screen.findByText('已上传 新报告.txt')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '打开文件 新报告.txt' })).not.toBeInTheDocument();
  });

  it('重试上传沿用入队会话，不随当前激活会话漂移', async () => {
    const user = userEvent.setup();
    const upload = vi.mocked(conversationFileApi.upload);
    upload.mockRejectedValueOnce(new Error('上传中断'))
      .mockResolvedValueOnce(file('f-2', '失败后重试.txt'));
    const view = renderScreen('session-1');

    await screen.findByText('报告.txt');
    await user.upload(screen.getByLabelText('选择文件上传'), new File(['content'], '失败后重试.txt', { type: 'text/plain' }));
    expect((await screen.findAllByText(/上传失败/)).length).toBeGreaterThan(0);

    view.rerender(screenElement('session-2'));
    const retry = await screen.findByRole('button', { name: '重试上传 失败后重试.txt' });
    await waitFor(() => expect(retry).not.toBeDisabled());
    await user.click(retry);

    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
    expect(upload.mock.calls[1][0]).toBe('session-1');
  });

  it('配额不可用时禁用上传重试并说明原因', async () => {
    const user = userEvent.setup();
    vi.mocked(conversationFileApi.upload).mockRejectedValueOnce(new Error('上传中断'));
    const view = renderScreen('session-1');

    await screen.findByText('报告.txt');
    await user.upload(screen.getByLabelText('选择文件上传'), new File(['content'], '配额失败.txt', { type: 'text/plain' }));
    await screen.findAllByText(/上传失败/);

    vi.mocked(conversationFileApi.quota).mockRejectedValueOnce(new Error('配额服务不可用'));
    view.rerender(screenElement('session-2'));

    expect(await screen.findByText('无法加载文件配额')).toBeInTheDocument();
    const retry = screen.getByRole('button', { name: '重试上传 配额失败.txt' });
    expect(retry).toBeDisabled();
    expect(retry).toHaveAttribute('title', '文件配额不可用，暂时不能重试上传。');
  });

  it('离线时禁用预览、下载、上传、删除与加载更多', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    vi.mocked(conversationFileApi.listLibrary).mockResolvedValue(page([file('f-1', '报告.txt')], 'cursor-1'));
    renderScreen();

    await screen.findByText('报告.txt');
    expect(screen.getByRole('button', { name: /打开文件 报告\.txt/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: '预览文件 报告.txt' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '下载文件 报告.txt' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '删除文件 报告.txt' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '上传文件' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '加载更多' })).toBeDisabled();
  });

  it('V-08：文件行显示人类类型而非裸 MIME', async () => {
    vi.mocked(conversationFileApi.listLibrary).mockResolvedValue(page([
      { ...file('f-1', '扫描件.pdf'), mimeType: 'application/pdf', preview: undefined },
      { ...file('f-2', '无预览.txt'), mimeType: 'application/octet-stream', preview: undefined },
    ]));
    renderScreen();

    const pdf = await screen.findByRole('button', { name: /打开文件 扫描件\.pdf/ });
    const text = screen.getByRole('button', { name: /打开文件 无预览\.txt/ });
    expect(pdf.getAttribute('aria-label')).toContain('PDF');
    expect(pdf.getAttribute('aria-label')).not.toContain('application/pdf');
    expect(text.getAttribute('aria-label')).toContain('文本');
    expect(text.getAttribute('aria-label')).not.toContain('application/octet-stream');
  });

  it('V-03：摘要已含“没有更多了”时底部不再重复；有下一页时不显示', async () => {
    vi.mocked(conversationFileApi.listLibrary).mockResolvedValue(page([file('f-1', '唯一.txt')], null));
    const view = renderScreen();
    await screen.findByText('唯一.txt');
    expect(screen.getByText('已加载 1 个文件，没有更多了')).toBeInTheDocument();
    expect(screen.getAllByText(/没有更多了/)).toHaveLength(1);

    view.unmount();
    vi.mocked(conversationFileApi.listLibrary).mockResolvedValue(page([file('f-2', '还有.txt')], 'cursor-1'));
    renderScreen();
    await screen.findByText('还有.txt');
    expect(screen.queryByText(/没有更多了/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '加载更多' })).toBeInTheDocument();
  });

  it('V-05：390 窄屏只渲染拖拽区一个选择入口，不重复工具栏上传', async () => {
    const original = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        matches: query.includes('max-width: 560px'), media: query, onchange: null,
        addEventListener: () => undefined, removeEventListener: () => undefined,
        addListener: () => undefined, removeListener: () => undefined,
        dispatchEvent: () => false,
      }),
    });
    try {
      renderScreen();
      await screen.findByText('报告.txt');
      expect(screen.queryByRole('button', { name: '上传文件' })).not.toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: '选择文件' })).toHaveLength(1);
      expect(screen.getByLabelText('选择文件上传')).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: original });
    }
  });

  it('删除后焦点落到相邻文件行', async () => {
    const user = userEvent.setup();
    vi.mocked(conversationFileApi.listLibrary).mockResolvedValue(page([
      file('f-1', '第一份.txt'), file('f-2', '第二份.txt'),
    ]));
    renderScreen();

    await screen.findByText('第一份.txt');
    await user.click(screen.getByRole('button', { name: '删除文件 第一份.txt' }));
    await user.click(await screen.findByRole('button', { name: '删除文件' }));

    await waitFor(() => expect(conversationFileApi.remove).toHaveBeenCalledWith('session-1', 'f-1'));
    await waitFor(() => expect(screen.getByRole('button', { name: /打开文件 第二份\.txt/ })).toHaveFocus());
  });

  it('删除成功提示由统一 ToastProvider 展示并可关闭', async () => {
    const user = userEvent.setup();
    renderScreen();

    await screen.findByText('报告.txt');
    await user.click(screen.getByRole('button', { name: '删除文件 报告.txt' }));
    await user.click(await screen.findByRole('button', { name: '删除文件' }));

    expect(await screen.findByText('已删除 1 个文件。来源会话中不再显示。')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '关闭通知' }));
    expect(screen.queryByText('已删除 1 个文件。来源会话中不再显示。')).not.toBeInTheDocument();
  });

  describe('T-118 全部下载', () => {
    const withSessionFiles = () => {
      vi.mocked(conversationFileApi.listLibrary).mockImplementation(async (query) => (
        query?.sessionId ? page([file('f-session', '会话文件.txt')]) : page([file('f-1', '报告.txt')])
      ));
    };

    it('空会话禁用并给出“暂无可下载文件”原因', async () => {
      renderScreen();
      await screen.findByText('报告.txt');
      const button = screen.getByRole('button', { name: '全部下载' });
      await waitFor(() => expect(button).toHaveAttribute('title', '暂无可下载文件'));
      expect(button).toBeDisabled();
    });

    it('离线时禁用并给出离线原因', async () => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      renderScreen();
      await screen.findByText('报告.txt');
      const button = screen.getByRole('button', { name: '全部下载' });
      await waitFor(() => expect(button).toHaveAttribute('title', '离线时无法下载'));
      expect(button).toBeDisabled();
    });

    it('200 保存 zip：调用当前会话 archive 并提示开始下载', async () => {
      withSessionFiles();
      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
      const user = userEvent.setup();
      renderScreen();
      await screen.findByText('报告.txt');
      const button = screen.getByRole('button', { name: '全部下载' });
      await waitFor(() => expect(button).not.toBeDisabled());

      await user.click(button);

      await waitFor(() => expect(conversationFileApi.archive).toHaveBeenCalledWith('session-1'));
      expect(await screen.findByText('已开始下载全部文件。')).toBeInTheDocument();
      expect(clickSpy).toHaveBeenCalledTimes(1);
    });

    it('204 提示空会话且不生成下载', async () => {
      withSessionFiles();
      vi.mocked(conversationFileApi.archive).mockResolvedValue(null);
      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
      const user = userEvent.setup();
      renderScreen();
      await screen.findByText('报告.txt');
      const button = screen.getByRole('button', { name: '全部下载' });
      await waitFor(() => expect(button).not.toBeDisabled());

      await user.click(button);

      expect(await screen.findByText('这个会话还没有可下载的文件')).toBeInTheDocument();
      expect(clickSpy).not.toHaveBeenCalled();
    });

    it('413 提示先单独下载', async () => {
      withSessionFiles();
      vi.mocked(conversationFileApi.archive).mockRejectedValueOnce(new AppError({
        status: 413, code: 'FILE_ARCHIVE_TOO_LARGE', message: '总量超限', retryable: false,
      }));
      const user = userEvent.setup();
      renderScreen();
      await screen.findByText('报告.txt');
      const button = screen.getByRole('button', { name: '全部下载' });
      await waitFor(() => expect(button).not.toBeDisabled());

      await user.click(button);

      expect(await screen.findByText('文件总量超过下载上限，请先单独下载')).toBeInTheDocument();
    });

    it('404 提示会话不存在或已删除', async () => {
      withSessionFiles();
      vi.mocked(conversationFileApi.archive).mockRejectedValueOnce(new AppError({
        status: 404, code: 'NOT_FOUND', message: '不存在', retryable: false,
      }));
      const user = userEvent.setup();
      renderScreen();
      await screen.findByText('报告.txt');
      const button = screen.getByRole('button', { name: '全部下载' });
      await waitFor(() => expect(button).not.toBeDisabled());

      await user.click(button);

      expect(await screen.findByText('会话不存在或已被删除')).toBeInTheDocument();
    });

    it('网络失败给出可重试文案', async () => {
      withSessionFiles();
      vi.mocked(conversationFileApi.archive).mockRejectedValueOnce(new AppError({
        status: 0, code: 'NETWORK_ERROR', message: 'Failed to fetch', retryable: true,
      }));
      const user = userEvent.setup();
      renderScreen();
      await screen.findByText('报告.txt');
      const button = screen.getByRole('button', { name: '全部下载' });
      await waitFor(() => expect(button).not.toBeDisabled());

      await user.click(button);

      expect(await screen.findByText('网络不可用，下载失败，请重试。')).toBeInTheDocument();
    });

    it('下载中禁用 + aria-busy，重复点击不重复请求', async () => {
      withSessionFiles();
      let resolveArchive: ((value: { blob: Blob; filename: string } | null) => void) | undefined;
      vi.mocked(conversationFileApi.archive).mockReturnValue(new Promise((resolve) => { resolveArchive = resolve; }));
      const user = userEvent.setup();
      renderScreen();
      await screen.findByText('报告.txt');
      const button = screen.getByRole('button', { name: '全部下载' });
      await waitFor(() => expect(button).not.toBeDisabled());

      await user.click(button);

      expect(conversationFileApi.archive).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(button).toBeDisabled());
      expect(button).toHaveAttribute('aria-busy', 'true');
      fireEvent.click(button);
      expect(conversationFileApi.archive).toHaveBeenCalledTimes(1);

      await act(async () => { resolveArchive?.(null); });
      await waitFor(() => expect(button).not.toHaveAttribute('aria-busy', 'true'));
    });
  });
});
