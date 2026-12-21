import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/gateways/app-error';
import { readEnvelope } from '@/gateways/api-envelope';
import { conversationFileApi, type ConversationFile, type ConversationFilePage } from '@/gateways/ConversationFileApi';
import { ToastProvider } from '@/components/ui';
import { FileLibraryScreen } from './FileLibraryScreen';
import fileLibraryCss from './fileLibrary.module.css?raw';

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

function screenElement(activeSessionId = 'session-1', entry = '/files', options: {
  sessionTitles?: Record<string, string>;
  sessionOptions?: { value: string; label: string }[];
  onCreateSession?: () => Promise<{ ok: boolean; sessionId?: string; message?: string }>;
} = {}) {
  const sessionTitles = options.sessionTitles ?? { 'session-1': '市场研究' };
  const sessionOptions = options.sessionOptions
    ?? Object.entries(sessionTitles).map(([value, label]) => ({ value, label }));
  return <ToastProvider>
    <MemoryRouter initialEntries={[entry]}>
      <FileLibraryScreen sessionTitles={sessionTitles} sessionOptions={sessionOptions}
        activeSessionId={activeSessionId}
        onCreateSession={options.onCreateSession ?? vi.fn(async () => ({ ok: true, sessionId: 'session-new' }))} />
      <LocationProbe />
    </MemoryRouter>
  </ToastProvider>;
}

function renderScreen(activeSessionId = 'session-1', entry = '/files', options?: Parameters<typeof screenElement>[2]) {
  return render(screenElement(activeSessionId, entry, options));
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
    expect(screen.getByRole('link', { name: '查看会话' })).toHaveAttribute('href', '/c/session-1');
  });

  it('T-280：1440 桌面“查看会话”链接命中高度 ≥24px，390 仍保留 44px 基线', () => {
    const mediaStart = fileLibraryCss.indexOf('@media');
    expect(mediaStart).toBeGreaterThan(0);
    const desktopRule = /\.groupHeader a\s*\{([^}]*)\}/u.exec(fileLibraryCss.slice(0, mediaStart))?.[1] ?? '';
    expect(desktopRule).toMatch(/display:\s*inline-flex/u);
    expect(desktopRule).toMatch(/align-items:\s*center/u);
    const minHeight = /min-height:\s*(\d+)px/u.exec(desktopRule);
    expect(Number(minHeight?.[1] ?? 0)).toBeGreaterThanOrEqual(24);
    const narrowBlock = fileLibraryCss.slice(mediaStart);
    expect(narrowBlock).toMatch(/\.groupHeader a\s*\{[^}]*min-height:\s*44px/u);
  });

  it('空库不重复零计数，保留限额、上传目标和首个上传动作', async () => {
    vi.mocked(conversationFileApi.listLibrary).mockResolvedValue(page([]));
    vi.mocked(conversationFileApi.quota).mockResolvedValue({
      usedBytes: 0, usedFiles: 0, maxFileBytes: 32 * 1024 * 1024, maxFilesPerSession: 50,
    });
    renderScreen();
    await screen.findByText('文件库还是空的');
    expect(await screen.findByText(/单个文件上限 .*每会话最多 50 个/)).toBeInTheDocument();
    expect(screen.queryByText(/已加载 0 个文件|已用 0 B/)).not.toBeInTheDocument();
    expect(screen.getByText('上传到当前会话：市场研究')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '上传第一个文件' })).toBeEnabled();
  });

  it('无激活会话且文件库为空时只出现一条新建会话提示', async () => {
    vi.mocked(conversationFileApi.listLibrary).mockResolvedValue(page([]));
    renderScreen('');

    await screen.findByText('文件库还是空的');
    expect(await screen.findByText(/已用 .* · 2 个文件/)).toBeInTheDocument();
    expect(screen.getAllByText(/新建文件会话后即可上传第一个文件/)).toHaveLength(1);
    expect(screen.getByRole('button', { name: '新建文件会话' })).toBeInTheDocument();
    expect(screen.queryByText(/还没有可用的文件会话/)).not.toBeInTheDocument();
  });

  it('无激活会话但已有历史文件时上传区只提示一次', async () => {
    renderScreen('');

    await screen.findByText('报告.txt');
    // 非空列表没有空态区，上传区保留唯一一条无会话提示与一个真实签发入口。
    expect(screen.getAllByText(/先新建文件会话/)).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: '新建文件会话' })).toHaveLength(1);
    expect(screen.queryByText(/新建文件会话后即可上传第一个文件/)).not.toBeInTheDocument();
  });

  it('旧文件会话失效时账户配额独立显示，仅一条恢复入口且不显示泛化的会话标签', async () => {
    const create = vi.fn(async () => ({ ok: true, sessionId: 'session-new' }));
    vi.mocked(conversationFileApi.listLibrary).mockImplementation(async (query) => {
      if (query?.sessionId === 'stale-session') {
        throw new AppError({ status: 403, code: 'FILE_SESSION_FORBIDDEN', message: '文件会话不存在或已被删除' });
      }
      if (query?.sessionId === 'session-new') return page([]);
      return page([{ ...file('f-old', '旧会话报告.txt'), sessionId: 'session-old' }]);
    });
    const view = renderScreen('stale-session', '/files', {
      sessionTitles: {}, sessionOptions: [], onCreateSession: create,
    });

    await screen.findByText('旧会话报告.txt');
    expect(await screen.findByText('当前文件会话不可用')).toBeInTheDocument();
    expect(screen.getByText(/这个文件会话不存在或不属于当前账号/)).toBeInTheDocument();
    expect(screen.getAllByText(/这个文件会话不存在或不属于当前账号/)).toHaveLength(1);
    expect(await screen.findByText(/已用 2\.0 KB · 2 个文件/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: '新建文件会话' })).toHaveLength(1);
    expect(screen.queryByText(/上传到当前会话：会话/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '上传文件' })).toBeDisabled();

    await userEvent.setup().click(screen.getByRole('button', { name: '新建文件会话' }));
    expect(create).toHaveBeenCalledTimes(1);

    view.rerender(screenElement('session-new', '/files', {
      sessionTitles: { 'session-new': '新建对话' }, onCreateSession: create,
    }));
    expect(await screen.findByText('上传到当前会话：新建对话')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: '上传文件' })).toBeEnabled());
    expect(screen.queryByText('当前文件会话不可用')).not.toBeInTheDocument();
  });

  it('R5：真实 403 envelope（error.code=FORBIDDEN + 顶层 FILE_SESSION_FORBIDDEN）走失效会话恢复并恢复上传', async () => {
    const user = userEvent.setup();
    const create = vi.fn(async () => ({ ok: true, sessionId: 'session-new' }));
    vi.mocked(conversationFileApi.listLibrary).mockImplementation((query) => {
      if (query?.sessionId === 'stale-session') {
        return readEnvelope<ConversationFilePage>(new Response(JSON.stringify({
          code: 'FILE_SESSION_FORBIDDEN',
          info: '文件会话不存在或已被删除',
          error: {
            code: 'FORBIDDEN', message: '文件会话不存在或已被删除',
            retryable: false, action: 'BACK',
          },
        }), { status: 403, headers: { 'Content-Type': 'application/json' } }));
      }
      if (query?.sessionId === 'session-new') return Promise.resolve(page([]));
      return Promise.resolve(page([{ ...file('f-old', '旧会话报告.txt'), sessionId: 'session-old' }]));
    });
    vi.mocked(conversationFileApi.upload).mockResolvedValue(file('f-new', '新报告.txt'));
    const view = renderScreen('stale-session', '/files', {
      sessionTitles: {}, sessionOptions: [], onCreateSession: create,
    });

    await screen.findByText('旧会话报告.txt');
    expect(await screen.findByText('当前文件会话不可用')).toBeInTheDocument();
    expect(screen.getByText(/这个文件会话不存在或不属于当前账号/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: '新建文件会话' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: '上传文件' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: '新建文件会话' }));
    expect(create).toHaveBeenCalledTimes(1);

    view.rerender(screenElement('session-new', '/files', {
      sessionTitles: { 'session-new': '新建对话' }, onCreateSession: create,
    }));
    expect(await screen.findByText('上传到当前会话：新建对话')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: '上传文件' })).toBeEnabled());

    await user.upload(screen.getByLabelText('选择文件上传'), new File(['content'], '新报告.txt', { type: 'text/plain' }));
    await waitFor(() => expect(conversationFileApi.upload).toHaveBeenCalledWith(
      'session-new', expect.any(File), expect.any(Function), expect.any(AbortSignal),
    ));
    expect(await screen.findByText('已上传 新报告.txt')).toBeInTheDocument();
  });

  it('新账号无文件且旧会话失效时仍保留配额限额并给出新建文件会话入口', async () => {
    vi.mocked(conversationFileApi.listLibrary).mockImplementation(async (query) => {
      if (query?.sessionId === 'stale-session') {
        throw new AppError({ status: 403, code: 'FILE_SESSION_FORBIDDEN', message: '文件会话不存在或已被删除' });
      }
      return page([]);
    });
    vi.mocked(conversationFileApi.quota).mockResolvedValue({
      usedBytes: 0, usedFiles: 0, maxFileBytes: 32 * 1024 * 1024, maxFilesPerSession: 50,
    });
    renderScreen('stale-session', '/files', { sessionTitles: {}, sessionOptions: [] });

    await screen.findByText('文件库还是空的');
    expect(await screen.findByText(/单个文件上限 .*每会话最多 50 个/)).toBeInTheDocument();
    expect(screen.getByText('当前文件会话已失效，新建文件会话后即可上传。')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: '新建文件会话' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: '上传第一个文件' })).not.toBeInTheDocument();
    expect(screen.queryByText(/上传到当前会话：会话/)).not.toBeInTheDocument();
  });

  it('非文件会话失效的权限错误保留真实原因，不引导新建会话', async () => {
    vi.mocked(conversationFileApi.listLibrary).mockImplementation(async (query) => {
      if (query?.sessionId) {
        throw new AppError({ status: 403, code: 'FORBIDDEN', message: '你没有访问此资源的权限' });
      }
      return page([file('f-1', '报告.txt')]);
    });
    renderScreen('session-1');

    await screen.findByText('报告.txt');
    expect(await screen.findByText('无法确认当前文件会话')).toBeInTheDocument();
    expect(screen.getByText('你没有访问此资源的权限')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: '重试' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: '新建文件会话' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '上传文件' })).toBeDisabled();
  });

  it('激活会话缺少标题时上传目标不显示泛化的“会话”', async () => {
    renderScreen('session-1', '/files', { sessionTitles: {}, sessionOptions: [] });
    expect(await screen.findByText('上传到当前会话：未命名文件会话')).toBeInTheDocument();
    expect(screen.queryByText('上传到当前会话：会话')).not.toBeInTheDocument();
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
    expect(screen.getAllByRole('button', { name: '重试' })).toHaveLength(1);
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

  it('P2-6：无 preview 的 JSON 文件状态标“仅可下载”，预览入口全部禁用并说明原因', async () => {
    const user = userEvent.setup();
    vi.mocked(conversationFileApi.listLibrary).mockResolvedValue(page([
      { ...file('f-json', 'data.json'), mimeType: 'application/json', preview: undefined },
    ]));
    renderScreen();

    const row = await screen.findByRole('button', { name: /打开文件 data\.json/ });
    expect(row.getAttribute('aria-label')).toContain('仅可下载');
    const previewButton = screen.getByRole('button', { name: '预览文件 data.json' });
    expect(previewButton).toBeDisabled();
    expect(previewButton).toHaveAttribute('title', '这个文件仅支持下载，暂不支持在线预览。');

    await user.click(row);
    expect(await screen.findByText('这个文件仅支持下载，暂不支持在线预览。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '打开预览' })).toBeDisabled();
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

  it('C5/C4：操作菜单下载失败把焦点还给触发按钮，toast 不暴露 HTTP 状态码', async () => {
    vi.mocked(conversationFileApi.content).mockRejectedValueOnce(new Error('读取文件失败（HTTP 409）。'));
    renderScreen();
    await screen.findByText('报告.txt');

    // 窄屏菜单在 jsdom 中受基础 display:none 影响，直接取真实 DOM 按钮验证交互与焦点。
    const trigger = document.querySelector<HTMLButtonElement>('button[aria-label="更多操作 报告.txt"]');
    expect(trigger).not.toBeNull();
    trigger!.focus();
    fireEvent.click(trigger!);
    const download = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
      .find((item) => item.textContent?.includes('下载'));
    expect(download).toBeDefined();
    download!.focus();
    fireEvent.click(download!);

    expect(await screen.findByText('下载失败，请重试。')).toBeInTheDocument();
    expect(screen.queryByText(/HTTP 409/)).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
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

    it('空会话不展示无效的全部下载入口', async () => {
      renderScreen();
      await screen.findByText('报告.txt');
      await waitFor(() => expect(screen.queryByRole('button', { name: '全部下载' })).not.toBeInTheDocument());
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

    it('C4：413 单文件超限与总量超限区分文案', async () => {
      withSessionFiles();
      vi.mocked(conversationFileApi.archive).mockRejectedValueOnce(new AppError({
        status: 413, code: 'FILE_ARCHIVE_FILE_TOO_LARGE', message: '单个文件超过打包大小限制', retryable: false,
      }));
      const user = userEvent.setup();
      renderScreen();
      await screen.findByText('报告.txt');
      const button = screen.getByRole('button', { name: '全部下载' });
      await waitFor(() => expect(button).not.toBeDisabled());

      await user.click(button);

      expect(await screen.findByText('有单个文件超过打包上限，请先单独下载该文件')).toBeInTheDocument();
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
