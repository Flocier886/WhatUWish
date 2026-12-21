import { StrictMode } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/gateways/app-error';
import { ToastProvider } from '@/components/ui';
import { ArtifactLibraryScreen } from './ArtifactLibraryScreen';
import { artifactLibraryApi } from './ArtifactLibraryApi';
import css from './artifactLibrary.module.css?raw';
import type { ArtifactContentDataSource } from '../gateway/ArtifactContentDataSource';
import type { ArtifactViewV1 } from '../view/ArtifactView';

vi.mock('./ArtifactLibraryApi', () => ({
  artifactLibraryApi: {
    list: vi.fn(), detail: vi.fn(), remove: vi.fn(), batchDelete: vi.fn(), batchDownload: vi.fn(),
  },
}));

function item(id: string, name: string): ArtifactViewV1 {
  return {
    schemaVersion: 'v1',
    artifactId: id,
    reference: id,
    runId: 'run-1',
    sessionId: 'session-1',
    createdAt: '2026-12-03T00:00:00Z',
    name,
    artifactType: 'report',
    mimeType: 'text/markdown',
    size: 128,
    summary: '可交付报告',
    visibility: 'VISIBLE',
    access: { state: 'AVAILABLE' },
    preview: { kind: 'markdown', schemaVersion: 'v1' },
    capabilities: { preview: true, download: true },
  };
}

function contentSource(): ArtifactContentDataSource {
  return {
    loadPreview: vi.fn(async () => ({ kind: 'text' as const, content: '# 预览正文' })),
    download: vi.fn(async () => new Blob(['download'])),
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname + location.search}</output>;
}

function screenElement(source = contentSource(), entry = '/artifacts') {
  return <ToastProvider>
    <MemoryRouter initialEntries={[entry]}>
      <ArtifactLibraryScreen sessionTitles={{ 'session-1': '市场研究' }} sessionOptions={[{ value: 'session-1', label: '市场研究' }]}
        dataSource={source} />
      <LocationProbe />
    </MemoryRouter>
  </ToastProvider>;
}

function renderScreen(source = contentSource(), entry = '/artifacts') {
  return render(screenElement(source, entry));
}

function renderScreenStrict(source = contentSource(), entry = '/artifacts') {
  return render(<StrictMode>{screenElement(source, entry)}</StrictMode>);
}

describe('ArtifactLibraryScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(artifactLibraryApi.remove).mockResolvedValue(undefined);
    vi.mocked(artifactLibraryApi.batchDownload).mockResolvedValue(new Blob(['zip']));
    vi.mocked(artifactLibraryApi.batchDelete).mockResolvedValue({
      requested: 1, deleted: 1, notFound: 0, items: [{ artifactId: 'a-1', status: 'DELETED' }],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('类型图标使用共享 artifactTypePresentation 的 7 种 kind，未知 preview/MIME 回退 text', async () => {
    const previewKinds = ['markdown', 'html', 'image', 'pdf', 'docx', 'spreadsheet', 'text'] as const;
    const items: ArtifactViewV1[] = [
      ...previewKinds.map((kind) => ({
        ...item(`kind-${kind}`, `kind-${kind}.md`),
        mimeType: 'application/octet-stream',
        preview: { kind, schemaVersion: 'v1' },
      })),
      {
        ...item('kind-unknown-preview', 'kind-unknown-preview.bin'),
        mimeType: 'application/octet-stream',
        preview: { kind: 'unknown-kind', schemaVersion: 'v1' },
      },
      {
        ...item('kind-unknown-mime', 'kind-unknown-mime.bin'),
        mimeType: 'application/octet-stream',
        preview: null,
      },
    ];
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({ items, nextCursor: null });
    renderScreen();
    await screen.findByText('kind-markdown.md');

    // TypeIcon 只从共享映射取 kind/icon；data-artifact-kind 用于稳定断言。
    const renderedKinds = Array.from(document.querySelectorAll('[data-artifact-kind]'))
      .map((element) => element.getAttribute('data-artifact-kind'));
    expect(renderedKinds).toEqual([...previewKinds, 'text', 'text']);
  });

  it('筛选变化重置游标并从第一页重新加载', async () => {
    const user = userEvent.setup();
    vi.mocked(artifactLibraryApi.list)
      .mockResolvedValueOnce({ items: [item('a-1', '第一页.md')], nextCursor: 'cursor-1' })
      .mockResolvedValueOnce({ items: [item('a-2', '第二页.md')], nextCursor: null })
      .mockResolvedValueOnce({ items: [item('a-3', '筛选后.md')], nextCursor: null });
    renderScreen();

    await screen.findByText('第一页.md');
    await user.click(screen.getByRole('button', { name: '加载更多' }));
    await screen.findByText('第二页.md');
    expect(vi.mocked(artifactLibraryApi.list).mock.calls[1][0]).toMatchObject({ cursor: 'cursor-1' });

    await user.click(screen.getByRole('combobox', { name: '类型' }));
    await user.click(screen.getByRole('option', { name: '报告' }));
    await screen.findByText('筛选后.md');

    const filteredQuery = vi.mocked(artifactLibraryApi.list).mock.calls[2][0];
    expect(filteredQuery.type).toBe('report');
    expect(filteredQuery.cursor).toBeUndefined();
    expect(screen.getByTestId('location')).toHaveTextContent('/artifacts?type=report');
  });

  it('选中行后把内联详情滚入视口（390 首屏外可见）', async () => {
    const user = userEvent.setup();
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({ items: [item('a-1', '季度复盘.md')], nextCursor: null });
    const scrollIntoView = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      renderScreen();
      await user.click(await screen.findByRole('button', { name: /季度复盘\.md/ }));
      expect(await screen.findByTestId('artifact-preview-panel')).toBeInTheDocument();
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('删除当前选中产物后清空预览并移除列表行', async () => {
    const user = userEvent.setup();
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({ items: [item('a-1', '季度报告.md')], nextCursor: null });
    renderScreen();

    await user.click(await screen.findByRole('button', { name: /季度报告\.md/ }));
    expect(await screen.findByTestId('artifact-preview-panel')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: '季度报告.md' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '删除产物 季度报告.md' }));
    const keep = await screen.findByRole('button', { name: '保留产物' });
    expect(keep).toHaveFocus();
    await user.click(screen.getByRole('button', { name: '删除产物' }));

    await waitFor(() => expect(artifactLibraryApi.remove).toHaveBeenCalledWith('a-1'));
    await waitFor(() => expect(screen.queryByTestId('artifact-preview-panel')).not.toBeInTheDocument());
    expect(screen.queryByText('季度报告.md')).not.toBeInTheDocument();
    expect(screen.getByText('产物库还是空的')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('region', { name: '产物列表' })).toHaveFocus());
  });

  it('删除后焦点落到相邻行', async () => {
    const user = userEvent.setup();
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({
      items: [item('a-1', '第一份.md'), item('a-2', '第二份.md')], nextCursor: null,
    });
    renderScreen();

    await user.click(await screen.findByRole('button', { name: /第一份\.md/ }));
    await user.click(screen.getByRole('button', { name: '删除产物 第一份.md' }));
    await user.click(await screen.findByRole('button', { name: '删除产物' }));

    await waitFor(() => expect(artifactLibraryApi.remove).toHaveBeenCalledWith('a-1'));
    await waitFor(() => expect(screen.getByRole('button', { name: /第二份\.md/ })).toHaveFocus());
  });

  it('删除成功提示由统一 ToastProvider 展示并可关闭', async () => {
    const user = userEvent.setup();
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({ items: [item('a-1', '季度报告.md')], nextCursor: null });
    renderScreen();

    await user.click(await screen.findByRole('button', { name: /季度报告\.md/ }));
    await user.click(screen.getByRole('button', { name: '删除产物 季度报告.md' }));
    await user.click(await screen.findByRole('button', { name: '删除产物' }));

    expect(await screen.findByText('已删除 1 个产物。历史回放会显示为已删除。')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '关闭通知' }));
    expect(screen.queryByText('已删除 1 个产物。历史回放会显示为已删除。')).not.toBeInTheDocument();
  });

  it('深链产物不在当前列表时用详情接口补齐预览', async () => {
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({ items: [item('a-1', '列表内.md')], nextCursor: null });
    vi.mocked(artifactLibraryApi.detail).mockResolvedValue(item('a-2', '第二页.md'));
    renderScreen(contentSource(), '/artifacts?type=report&artifact=a-2');

    expect(await screen.findByRole('heading', { name: '第二页.md' })).toBeInTheDocument();
    expect(artifactLibraryApi.detail).toHaveBeenCalledWith('a-2', expect.any(AbortSignal));
    expect(screen.getByText('列表内.md')).toBeInTheDocument();
  });

  it('P1-3 /artifacts 无输入框宿主：代码产物预览说明评论需在会话产物查看器使用，不出现假入口', async () => {
    const user = userEvent.setup();
    const codeItem: ArtifactViewV1 = {
      ...item('a-code', 'demo.py'),
      artifactType: 'text',
      mimeType: 'text/plain',
      relativePath: 'outputs/demo.py',
      preview: { kind: 'code', schemaVersion: 'v1' },
    };
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({ items: [codeItem], nextCursor: null });
    const source = {
      loadPreview: vi.fn(async () => ({ kind: 'text' as const, content: 'const a = 1;\nconst b = 2;' })),
      download: vi.fn(async () => new Blob(['download'])),
    } as unknown as ArtifactContentDataSource;
    renderScreen(source);

    await user.click(await screen.findByRole('button', { name: /demo\.py/ }));
    expect(await screen.findByTestId('code-comment-workspace-notice'))
      .toHaveTextContent('代码行评论需在带输入框的会话产物查看器中打开；请从对应会话打开此产物。');
    expect(screen.queryByRole('button', { name: /添加评论/ })).not.toBeInTheDocument();
  });

  it('列表先完成时详情请求仍会完成，预览不会卡在加载态', async () => {
    const detail = deferred<ArtifactViewV1>();
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({ items: [item('a-1', '列表内.md')], nextCursor: null });
    vi.mocked(artifactLibraryApi.detail).mockReturnValue(detail.promise);
    renderScreen(contentSource(), '/artifacts?artifact=a-2');

    expect(await screen.findByText('列表内.md')).toBeInTheDocument();
    expect(screen.getByText('正在加载产物…')).toBeInTheDocument();
    expect(artifactLibraryApi.detail).toHaveBeenCalledTimes(1);

    detail.resolve(item('a-2', '第二页.md'));
    expect(await screen.findByRole('heading', { name: '第二页.md' })).toBeInTheDocument();
    expect(artifactLibraryApi.detail).toHaveBeenCalledTimes(1);
  });

  it('StrictMode 重放不会让深链详情永久停在加载态', async () => {
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({ items: [item('a-1', '列表内.md')], nextCursor: null });
    vi.mocked(artifactLibraryApi.detail).mockResolvedValue(item('a-2', 'Strict 深链.md'));
    renderScreenStrict(contentSource(), '/artifacts?artifact=a-2');

    expect(await screen.findByRole('heading', { name: 'Strict 深链.md' })).toBeInTheDocument();
    expect(screen.queryByText('正在加载产物…')).not.toBeInTheDocument();
  });

  it('列表加载更多不打断进行中的详情请求', async () => {
    const user = userEvent.setup();
    const detail = deferred<ArtifactViewV1>();
    vi.mocked(artifactLibraryApi.list)
      .mockResolvedValueOnce({ items: [item('a-1', '第一页.md')], nextCursor: 'cursor-1' })
      .mockResolvedValueOnce({ items: [item('a-3', '第二页列表.md')], nextCursor: null });
    vi.mocked(artifactLibraryApi.detail).mockReturnValue(detail.promise);
    renderScreen(contentSource(), '/artifacts?artifact=a-2');

    await screen.findByText('第一页.md');
    await user.click(screen.getByRole('button', { name: '加载更多' }));
    await screen.findByText('第二页列表.md');
    expect(artifactLibraryApi.detail).toHaveBeenCalledTimes(1);

    detail.resolve(item('a-2', '深链产物.md'));
    expect(await screen.findByRole('heading', { name: '深链产物.md' })).toBeInTheDocument();
    expect(artifactLibraryApi.detail).toHaveBeenCalledTimes(1);
  });

  it('深链详情 404 时给出说明且不清空列表', async () => {
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({ items: [item('a-1', '列表内.md')], nextCursor: null });
    vi.mocked(artifactLibraryApi.detail).mockRejectedValue(new AppError({
      status: 404, code: 'ARTIFACT_NOT_FOUND', message: '产物不存在',
    }));
    renderScreen(contentSource(), '/artifacts?artifact=missing');

    expect(await screen.findByText('这个产物不存在或已删除')).toBeInTheDocument();
    expect(screen.getByText('列表内.md')).toBeInTheDocument();
    expect(screen.queryByText('无法加载产物')).not.toBeInTheDocument();
  });

  it('离线时禁用预览、下载、加载更多与重试，不请求预览内容', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const source = contentSource();
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({
      items: [item('a-1', '离线报告.md')], nextCursor: 'cursor-1',
    });
    renderScreen(source);

    await userEvent.setup().click(await screen.findByRole('button', { name: /离线报告\.md/ }));
    expect(await screen.findByText('网络不可用，恢复后可预览和下载。')).toBeInTheDocument();
    expect(source.loadPreview).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '下载副本' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '加载更多' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '删除产物 离线报告.md' })).toBeDisabled();
  });

  it('离线时列表重试禁用并说明原因', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    vi.mocked(artifactLibraryApi.list).mockRejectedValue(new Error('网络不可用'));
    renderScreen();

    expect(await screen.findByText('无法加载产物')).toBeInTheDocument();
    const retry = screen.getByRole('button', { name: '重试' });
    expect(retry).toBeDisabled();
    expect(retry).toHaveAttribute('title', '网络不可用，恢复后再重试。');
  });

  it('类型筛选只提供真实 artifact_type，PDF/DOCX 归属文件', async () => {
    const user = userEvent.setup();
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({ items: [item('a-1', '报告.md')], nextCursor: null });
    renderScreen();

    await screen.findByText('报告.md');
    await user.click(screen.getByRole('combobox', { name: '类型' }));
    expect(screen.getByRole('option', { name: '文件（含 PDF/DOCX）' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'PDF' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'DOCX' })).not.toBeInTheDocument();
  });

  it('产物行用可见文本作为 accessible name，不再手写 aria-label', async () => {
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({
      items: [{ ...item('a-1', '季度报告.md'), provenance: { stage: 'workspace_register' } }], nextCursor: null,
    });
    renderScreen();

    const row = await screen.findByRole('button', { name: /季度报告\.md/ });
    // 不再依赖手写 aria-label；可见文本本身就是名称。
    expect(row).not.toHaveAttribute('aria-label');
    expect(row).toHaveTextContent('来源：本次运行');
    expect(row).not.toHaveTextContent('登记文件');
    // 名称按 DOM 顺序包含名称、来源、类型/大小，避免字段顺序错位。
    expect(screen.getByRole('button', {
      name: /季度报告\.md.*来源：本次运行.*报告 · 128 B/,
    })).toBe(row);
    expect(row).not.toHaveTextContent('可交付报告');
  });

  it('V-02：来源用 sourceName 人话映射；runTask 原文/换行/“登记文件”不出现', async () => {
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({ items: [
      {
        ...item('a-1', '工作区报告.md'),
        provenance: { sourceName: 'workspace_register', runTask: '登记文件\n请分析这次输出的全部内容并整理成长报告' },
      },
      { ...item('a-2', '研究.md'), provenance: { sourceName: 'deep_search_tool' } },
      item('a-3', '无来源.md'),
    ], nextCursor: null });
    renderScreen();

    expect(await screen.findByText('来源：工作区文件')).toBeInTheDocument();
    expect(screen.getByText('来源：深度研究')).toBeInTheDocument();
    expect(screen.getByText('来源：本次运行')).toBeInTheDocument();
    const row = screen.getByRole('button', { name: /工作区报告\.md/ });
    expect(row).not.toHaveTextContent('登记文件');
    expect(row).not.toHaveTextContent('请分析这次输出');
    expect(row).not.toHaveTextContent('\n');
    expect(screen.queryByText(/请分析这次输出的全部内容/)).not.toBeInTheDocument();
  });

  it('产物行显示 provenance.sourceName；缺失回退“本次运行”，不回退会话标题', async () => {
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({ items: [
      { ...item('a-1', '有来源.md'), provenance: { sourceName: '汇总课程反馈并给出行动建议。' } },
      item('a-2', '无来源.md'),
    ], nextCursor: null });
    renderScreen();
    expect(await screen.findByText('来源：汇总课程反馈并给出行动建议。')).toBeInTheDocument();
    expect(screen.getByText('来源：本次运行')).toBeInTheDocument();
    expect(screen.queryByText('来源：市场研究')).not.toBeInTheDocument();
  });

  it('来源只显示人话标签，run/tool/session ID 不进入可见文本', async () => {
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({
      items: [{
        ...item('a-1', '带内部来源.md'),
        provenance: { sourceName: 'run-1', toolInvocationId: 'tool-1', toolCallId: 'call-1', stepNo: 2, stage: 'report' },
      }],
      nextCursor: null,
    });
    const user = userEvent.setup();
    renderScreen();
    const row = await screen.findByRole('button', { name: /带内部来源\.md/ });
    expect(row).toHaveTextContent('来源：本次运行');
    for (const internal of ['run-1', 'tool-1', 'call-1', 'session-1']) {
      expect(row).not.toHaveTextContent(internal);
      expect(screen.queryByRole('button', { name: new RegExp(internal, 'i') })).not.toBeInTheDocument();
    }

    await user.click(row);
    const preview = await screen.findByTestId('artifact-preview-panel');
    expect(preview).toHaveTextContent('来源：本次运行');
    for (const internal of ['run-1', 'tool-1', 'call-1', 'session-1']) {
      expect(preview).not.toHaveTextContent(internal);
    }
  });

  it('V-03：摘要已含“没有更多了”时底部不再重复；有下一页时不显示', async () => {
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({ items: [item('a-1', '唯一.md')], nextCursor: null });
    const view = renderScreen();
    await screen.findByText('唯一.md');
    expect(screen.getByText('已加载 1 个产物，没有更多了')).toBeInTheDocument();
    expect(screen.getAllByText(/没有更多了/)).toHaveLength(1);

    view.unmount();
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({ items: [item('a-2', '还有.md')], nextCursor: 'cursor-1' });
    renderScreen();
    await screen.findByText('还有.md');
    expect(screen.queryByText(/没有更多了/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '加载更多' })).toBeInTheDocument();
  });

  it('V-06：行内保留“类型 · 大小”，来源在次行', async () => {
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({
      items: [{ ...item('a-1', '季度报告.md'), provenance: { sourceName: 'report_tool' } }], nextCursor: null,
    });
    renderScreen();
    const row = await screen.findByRole('button', { name: /季度报告\.md/ });
    expect(row).toHaveTextContent('来源：生成报告');
    expect(row).toHaveTextContent('报告 · 128 B');
  });

  it('列表摘要不展示工作区内部路径', async () => {
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({
      items: [{ ...item('a-1', '季度报告.md'), summary: '工作区生成文件：outputs/季度报告.md' }],
      nextCursor: null,
    });
    renderScreen();

    const row = await screen.findByRole('button', { name: /季度报告\.md/ });
    expect(row).not.toHaveTextContent('outputs/');
    expect(screen.queryByRole('button', { name: /outputs\// })).not.toBeInTheDocument();
  });

  it('表格/代码/文件筛选项发送账本类型 table/text/file', async () => {
    const user = userEvent.setup();
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({ items: [], nextCursor: null });
    renderScreen();
    await screen.findByText('产物库还是空的');

    for (const [label, value] of [['表格', 'table'], ['代码', 'text'], ['文件（含 PDF/DOCX）', 'file']] as const) {
      await user.click(screen.getByRole('combobox', { name: '类型' }));
      await user.click(await screen.findByRole('option', { name: label }));
      await waitFor(() => expect(vi.mocked(artifactLibraryApi.list).mock.calls.at(-1)?.[0]).toMatchObject({ type: value }));
      expect(screen.getByTestId('location')).toHaveTextContent(`/artifacts?type=${value}`);
    }
  });

  it('首屏错误展示重试，成功后恢复列表', async () => {
    const user = userEvent.setup();
    vi.mocked(artifactLibraryApi.list)
      .mockRejectedValueOnce(new Error('服务暂时不可用'))
      .mockResolvedValueOnce({ items: [item('a-1', '恢复报告.md')], nextCursor: null });
    renderScreen();

    expect(await screen.findByText('无法加载产物')).toBeInTheDocument();
    expect(screen.getByText('服务暂时不可用')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText('恢复报告.md')).toBeInTheDocument();
  });

  it('W5-P3：390 工具栏按钮触控目标 ≥44px，桌面规则不变', () => {
    const mobileBlock = css.slice(css.indexOf('@media (max-width: 900px)'));
    const rule = /\.toolbar \.filters button \{([^}]*)\}/.exec(mobileBlock)?.[1] ?? '';
    expect(rule).toContain('min-width: 44px');
    expect(rule).toContain('min-height: 44px');
    // 桌面基础样式不新增该规则，避免抬高桌面工具栏。
    expect(css.slice(0, css.indexOf('@media (max-width: 900px)'))).not.toMatch(/\.toolbar \.filters button/);
  });

  it('时间筛选写入 URL 并把 createdAfter 传给列表接口，清除筛选一并移除', async () => {
    const user = userEvent.setup();
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({ items: [item('a-1', '近七天.md')], nextCursor: null });
    renderScreen();

    await screen.findByText('近七天.md');
    await user.click(screen.getByRole('combobox', { name: '时间范围' }));
    await user.click(await screen.findByRole('option', { name: '最近7天' }));

    await waitFor(() => {
      const query = vi.mocked(artifactLibraryApi.list).mock.calls.at(-1)?.[0];
      expect(query?.createdAfter).toEqual(expect.any(String));
      const age = Date.now() - Date.parse(query!.createdAfter!);
      expect(age).toBeGreaterThan(7 * 86400000 - 60000);
      expect(age).toBeLessThan(7 * 86400000 + 60000);
    });
    expect(screen.getByTestId('location')).toHaveTextContent('/artifacts?range=7d');

    await user.click(screen.getByRole('button', { name: '清除筛选' }));
    await waitFor(() => expect(vi.mocked(artifactLibraryApi.list).mock.calls.at(-1)?.[0]?.createdAfter).toBeUndefined());
    expect(screen.getByTestId('location')).not.toHaveTextContent('range=');
  });

  it('多选/全选当前页，筛选变化后清空选择', async () => {
    const user = userEvent.setup();
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({
      items: [item('a-1', '第一份.md'), item('a-2', '第二份.md')], nextCursor: null,
    });
    renderScreen();
    await screen.findByText('第一份.md');

    await user.click(screen.getByRole('checkbox', { name: '全选当前页' }));
    expect(screen.getByRole('checkbox', { name: '选择 第一份.md' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: '选择 第二份.md' })).toBeChecked();
    expect(screen.getByText('已选 2 个')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '批量下载' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '批量删除' })).toBeEnabled();

    await user.click(screen.getByRole('combobox', { name: '类型' }));
    await user.click(await screen.findByRole('option', { name: '报告' }));
    await waitFor(() => expect(screen.getByText(/勾选后可批量下载或删除/)).toBeInTheDocument());
    expect(screen.getByRole('checkbox', { name: '选择 第一份.md' })).not.toBeChecked();
    expect(screen.queryByRole('button', { name: '批量下载' })).not.toBeInTheDocument();
  });

  it('批量下载调用接口保存 zip 并给出成功/失败反馈', async () => {
    const user = userEvent.setup();
    const createUrl = vi.fn(() => 'blob:batch');
    const revokeUrl = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = createUrl;
    URL.revokeObjectURL = revokeUrl;
    try {
      vi.mocked(artifactLibraryApi.list).mockResolvedValue({
        items: [item('a-1', '第一份.md'), item('a-2', '第二份.md')], nextCursor: null,
      });
      renderScreen();
      await screen.findByText('第一份.md');
      await user.click(screen.getByRole('checkbox', { name: '选择 第一份.md' }));
      await user.click(screen.getByRole('checkbox', { name: '选择 第二份.md' }));
      await user.click(screen.getByRole('button', { name: '批量下载' }));

      await waitFor(() => expect(artifactLibraryApi.batchDownload).toHaveBeenCalledWith(['a-1', 'a-2']));
      expect(await screen.findByText('已下载 2 个产物。')).toBeInTheDocument();
      expect(createUrl).toHaveBeenCalled();
      expect(click).toHaveBeenCalled();

      vi.mocked(artifactLibraryApi.batchDownload).mockRejectedValueOnce(new AppError({
        status: 409, code: 'ARTIFACT_UNAVAILABLE', message: '有产物内容不可用',
      }));
      await user.click(screen.getByRole('button', { name: '批量下载' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('批量下载失败：有产物内容不可用');
    } finally {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
      click.mockRestore();
    }
  });

  it('批量删除需确认，部分失败给出提示并移除已选行', async () => {
    const user = userEvent.setup();
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({
      items: [item('a-1', '第一份.md'), item('a-2', '第二份.md')], nextCursor: null,
    });
    vi.mocked(artifactLibraryApi.batchDelete).mockResolvedValue({
      requested: 2, deleted: 1, notFound: 1,
      items: [
        { artifactId: 'a-1', status: 'DELETED' },
        { artifactId: 'a-2', status: 'NOT_FOUND' },
      ],
    });
    renderScreen();
    await screen.findByText('第一份.md');
    await user.click(screen.getByRole('checkbox', { name: '全选当前页' }));
    await user.click(screen.getByRole('button', { name: '批量删除' }));

    const keep = await screen.findByRole('button', { name: '保留产物' });
    expect(keep).toHaveFocus();
    await user.click(screen.getByRole('button', { name: '删除选中产物' }));

    await waitFor(() => expect(artifactLibraryApi.batchDelete).toHaveBeenCalledWith(['a-1', 'a-2']));
    expect(await screen.findByText('已删除 1 个产物，1 个不存在或已删除。')).toBeInTheDocument();
    expect(screen.queryByText('第一份.md')).not.toBeInTheDocument();
    expect(screen.queryByText('第二份.md')).not.toBeInTheDocument();
    expect(screen.getByText('产物库还是空的')).toBeInTheDocument();
  });

  it('T-20261215-231：内联预览滚动区可键盘聚焦、有可访问名称且保留滚动与 focus-visible', async () => {
    const user = userEvent.setup();
    vi.mocked(artifactLibraryApi.list).mockResolvedValue({ items: [item('a-1', '长报告.md')], nextCursor: null });
    renderScreen();

    await user.click(await screen.findByRole('button', { name: /长报告\.md/ }));
    const scrollRegion = await screen.findByRole('region', { name: '产物预览内容' });
    expect(scrollRegion).toHaveAttribute('data-testid', 'artifact-reader-scroll-root');
    expect(scrollRegion).toHaveAttribute('tabindex', '0');
    scrollRegion.focus();
    expect(scrollRegion).toHaveFocus();

    const previewContentRule = /\.previewContent \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(previewContentRule).toContain('overflow: auto');
    expect(previewContentRule).toContain('max-height: 460px');
    const focusRule = /\.previewContent:focus-visible \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(focusRule).toContain('outline: 2px solid var(--focus)');
    expect(focusRule).toContain('outline-offset: -2px');
  });
});
