import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ArtifactReference } from '@/domain/runtime/types';
import { ArtifactViewerShell } from './ArtifactViewerShell';
import type { ArtifactContentDataSource } from './gateway/ArtifactContentDataSource';
import type { ArtifactViewV1 } from './view/ArtifactView';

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

function view(overrides: Partial<ArtifactViewV1> = {}): ArtifactViewV1 {
  return {
    schemaVersion: 'v1', artifactId: 'art-1', reference: 'call-1::art-1', name: 'report.md', artifactType: 'report',
    mimeType: 'text/markdown', size: 1024, summary: 'safe summary', visibility: 'VISIBLE', primary: null,
    relativePath: 'outputs/report.md',
    access: { state: 'AVAILABLE', missingReason: null, missingMessage: null },
    preview: { kind: 'markdown', schemaVersion: 'v1' },
    capabilities: { preview: true, download: true },
    provenance: { sourceType: 'report', sourceName: 'report', toolInvocationId: 'tool-1', toolCallId: 'call-1', stepNo: 2, stage: 'report' },
    ...overrides,
  };
}

function artifactWith(value: ArtifactViewV1): ArtifactReference {
  return { ...base, ...value, view: value } as ArtifactReference;
}

function source(overrides: Partial<ArtifactContentDataSource> = {}): ArtifactContentDataSource {
  return {
    loadPreview: vi.fn().mockResolvedValue({ kind: 'text', content: '# 正文标题' }),
    download: vi.fn().mockResolvedValue(new Blob(['file'])),
    ...overrides,
  } as unknown as ArtifactContentDataSource;
}

const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
const onlineDescriptor = Object.getOwnPropertyDescriptor(navigator, 'onLine');
const execCommandDescriptor = Object.getOwnPropertyDescriptor(document, 'execCommand');

function installClipboard(ok = true): ReturnType<typeof vi.fn> {
  const writeText = ok ? vi.fn().mockResolvedValue(undefined) : vi.fn().mockRejectedValue(new Error('denied'));
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
  return writeText;
}

function stubDownloadEnv() {
  const createObjectURL = vi.fn(() => 'blob:download');
  const revokeObjectURL = vi.fn();
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: createObjectURL });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revokeObjectURL });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  return { createObjectURL, revokeObjectURL, click };
}

afterEach(() => {
  vi.restoreAllMocks();
  if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
  else delete (navigator as unknown as Record<string, unknown>).clipboard;
  if (onlineDescriptor) Object.defineProperty(navigator, 'onLine', onlineDescriptor);
  else delete (navigator as unknown as Record<string, unknown>).onLine;
  if (execCommandDescriptor) Object.defineProperty(document, 'execCommand', execCommandDescriptor);
  else delete (document as unknown as Record<string, unknown>).execCommand;
});

describe('T-267 方向 A 工具栏/状态行', () => {
  it('复制链接写入当前产物深链并显示状态行；不泄露 storageKey 且不改路由', async () => {
    const user = userEvent.setup();
    const writeText = installClipboard();
    const hrefBefore = window.location.href;
    render(<ArtifactViewerShell artifact={artifactWith(view())} runId="run-1" dataSource={source()} />);
    await screen.findByRole('heading', { name: '正文标题' });

    await user.click(screen.getByRole('button', { name: '复制链接' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copied = String(writeText.mock.calls[0][0]);
    expect(copied).toBe(`${window.location.origin}${window.location.pathname}?panel=artifacts&artifactId=art-1&run=run-1`);
    expect(copied).not.toContain('storageKey');
    expect(screen.getByTestId('viewer-status')).toHaveTextContent('已复制产物链接');
    expect(window.location.href).toBe(hrefBefore);
  });

  it('复制失败提示明确原因', async () => {
    const user = userEvent.setup();
    installClipboard(false);
    Object.defineProperty(document, 'execCommand', { configurable: true, value: vi.fn(() => false) });
    render(<ArtifactViewerShell artifact={artifactWith(view())} runId="run-1" dataSource={source()} />);
    await screen.findByRole('heading', { name: '正文标题' });

    await user.click(screen.getByRole('button', { name: '复制链接' }));
    await waitFor(() => expect(screen.getByTestId('viewer-status')).toHaveTextContent('复制链接失败，请检查浏览器权限。'));
  });

  it('刷新重新请求预览并播报；下载成功播报“已开始下载文件”', async () => {
    const user = userEvent.setup();
    const loadPreview = vi.fn().mockResolvedValue({ kind: 'text', content: '# 正文标题' });
    const download = vi.fn().mockResolvedValue(new Blob(['file']));
    const env = stubDownloadEnv();
    render(<ArtifactViewerShell artifact={artifactWith(view())} runId="run-1" dataSource={source({ loadPreview, download })} />);
    await screen.findByRole('heading', { name: '正文标题' });
    expect(loadPreview).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: '刷新预览' }));
    await waitFor(() => expect(loadPreview).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('viewer-status')).toHaveTextContent('已刷新预览');
    await screen.findByRole('heading', { name: '正文标题' });

    await user.click(screen.getByRole('button', { name: '下载文件 report.md' }));
    await waitFor(() => expect(download).toHaveBeenCalledWith('run-1', 'art-1'));
    await waitFor(() => expect(screen.getByTestId('viewer-status')).toHaveTextContent('已开始下载文件'));
    expect(env.click).toHaveBeenCalledTimes(1);
  });

  it('图片工具栏提供缩放边界与适应宽度 pressed 状态', async () => {
    const user = userEvent.setup();
    const env = stubDownloadEnv();
    render(<ArtifactViewerShell
      artifact={artifactWith(view({
        name: 'photo.png', mimeType: 'image/png', preview: { kind: 'image', schemaVersion: 'v1' },
      }))}
      runId="run-1"
      dataSource={source({ loadPreview: vi.fn(async () => ({ kind: 'binary' as const, blob: new Blob(['img'], { type: 'image/png' }) })) })}
    />);
    const zoomGroup = await screen.findByRole('group', { name: '缩放' });
    expect(within(zoomGroup).getByText('100%')).toBeInTheDocument();
    const zoomIn = within(zoomGroup).getByRole('button', { name: '放大' });
    for (let index = 0; index < 4; index += 1) await user.click(zoomIn);
    expect(within(zoomGroup).getByText('200%')).toBeInTheDocument();
    expect(zoomIn).toBeDisabled();
    const fit = within(zoomGroup).getByRole('button', { name: '适应宽度' });
    expect(fit).toHaveAttribute('aria-pressed', 'false');
    await user.click(fit);
    expect(fit).toHaveAttribute('aria-pressed', 'true');
    expect(env.createObjectURL).toHaveBeenCalled();
  });
});

describe('T-267 查看器六态与 JSON 宿主集成', () => {
  it('载入态显示“正在加载产物…”与禁用的刷新（aria-busy）', async () => {
    const sourcePending = source({ loadPreview: vi.fn(() => new Promise<never>(() => undefined)) });
    render(<ArtifactViewerShell artifact={artifactWith(view())} runId="run-1" dataSource={sourcePending} />);
    expect(await screen.findByText('正在加载产物…')).toBeInTheDocument();
    const refresh = screen.getByRole('button', { name: '刷新预览' });
    expect(refresh).toBeDisabled();
    expect(refresh).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: '复制链接' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '下载文件 report.md' })).toBeInTheDocument();
  });

  it('预览失败显示“预览加载失败”，主重试恢复 ready', async () => {
    const user = userEvent.setup();
    const loadPreview = vi.fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue({ kind: 'text', content: '# 正文标题' });
    render(<ArtifactViewerShell artifact={artifactWith(view())} runId="run-1" dataSource={source({ loadPreview })} />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('预览加载失败');
    expect(alert).toHaveTextContent('预览服务暂时不可用，未加载任何内容。可重试，或直接下载文件后本地查看。');
    expect(screen.getByRole('button', { name: '刷新预览' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '下载文件 report.md' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByRole('heading', { name: '正文标题' })).toBeInTheDocument();
    expect(loadPreview).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('viewer-status')).toHaveTextContent('已刷新预览');
  });

  it('离线态禁用下载但保留刷新/复制链接，恢复网络后回到内容', async () => {
    render(<ArtifactViewerShell artifact={artifactWith(view())} runId="run-1" dataSource={source()} />);
    await screen.findByRole('heading', { name: '正文标题' });

    act(() => { window.dispatchEvent(new Event('offline')); });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('当前离线');
    expect(alert).toHaveTextContent('网络已断开，无法加载预览，下载也暂不可用。恢复网络后点重试。');
    expect(screen.getByRole('button', { name: '下载文件 report.md' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '刷新预览' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '复制链接' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重试' })).toBeEnabled();

    act(() => { window.dispatchEvent(new Event('online')); });
    expect(await screen.findByRole('heading', { name: '正文标题' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('无权限/缺失保留头部与返回，不渲染工具栏；旧数据缺失保留旧标题', async () => {
    const onBack = vi.fn();
    const { unmount } = render(<ArtifactViewerShell
      artifact={artifactWith(view({ access: { state: 'FORBIDDEN', missingReason: 'ACCESS_DENIED', missingMessage: null } }))}
      runId="run-1"
      dataSource={source()}
      onBackToList={onBack}
    />);
    const forbidden = screen.getByRole('alert');
    expect(forbidden).toHaveTextContent('没有权限查看这个文件');
    expect(forbidden).toHaveTextContent('当前账号无权访问这个产物，下载也受权限限制。可返回产物列表查看其他文件，或联系文件所有者。');
    expect(screen.queryByRole('toolbar', { name: '查看器工具栏' })).not.toBeInTheDocument();
    expect(screen.queryByText('详情')).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: '返回全部产物' }));
    expect(onBack).toHaveBeenCalledTimes(1);
    unmount();

    const missing = render(<ArtifactViewerShell
      artifact={artifactWith(view({ access: { state: 'NOT_FOUND', missingReason: 'DELETED', missingMessage: null } }))}
      runId="run-1"
      dataSource={source()}
      onBackToList={vi.fn()}
    />);
    expect(screen.getByRole('alert')).toHaveTextContent('这个文件已不存在');
    expect(screen.getByRole('alert')).toHaveTextContent('它可能已被删除，或本次运行没有保留这个文件。可返回产物列表查看其他文件。');
    expect(screen.getByRole('button', { name: '返回全部产物' })).toBeInTheDocument();
    missing.unmount();

    render(<ArtifactViewerShell
      artifact={{ ...base, accessState: 'NOT_FOUND', previewSupported: false, downloadSupported: false }}
      runId="run-1"
      dataSource={source()}
    />);
    expect(screen.getByRole('alert')).toHaveTextContent('这个文件不存在或已被删除');
  });

  it('已知不支持 ZIP：下载卡四件套、唯一主下载、工具栏仅复制链接；失败后卡内 alert 与重新下载', async () => {
    const user = userEvent.setup();
    const download = vi.fn().mockRejectedValue(new Error('boom'));
    render(<ArtifactViewerShell
      artifact={artifactWith(view({
        artifactId: 'art-zip', name: 'bundle.zip', mimeType: 'application/zip', size: 2048,
        preview: null, capabilities: { preview: false, download: true },
      }))}
      runId="run-1"
      dataSource={source({ download })}
      onBackToList={vi.fn()}
    />);
    const card = screen.getByTestId('download-card');
    expect(card).toHaveTextContent('bundle.zip');
    expect(card).toHaveTextContent('ZIP 压缩包');
    expect(card).toHaveTextContent('2.0 KB');
    expect(card).toHaveTextContent('压缩包无法在线预览。下载到本地后解压查看。');
    expect(card).not.toHaveAttribute('data-oversize');
    const actions = screen.getByRole('group', { name: '文件操作' });
    expect(within(actions).getByRole('button', { name: '复制链接' })).toBeInTheDocument();
    expect(within(actions).queryByRole('button', { name: '刷新预览' })).not.toBeInTheDocument();
    expect(within(actions).queryByRole('button', { name: /下载/ })).not.toBeInTheDocument();
    expect(within(card).getAllByRole('button', { name: /下载/ })).toHaveLength(1);
    // R8：卡片内不重复渲染返回入口，仅标题栏“全部产物”返回。
    expect(within(card).queryByRole('button', { name: /返回/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全部产物' })).toBeInTheDocument();

    await user.click(within(card).getByRole('button', { name: '下载文件 bundle.zip' }));
    const alert = await within(card).findByRole('alert');
    expect(alert).toHaveTextContent('下载失败，未开始保存。请检查网络连接后重试。');
    expect(within(card).getByRole('button', { name: '重新下载 bundle.zip' })).toBeEnabled();
    expect(within(card).getByRole('button', { name: '重新下载 bundle.zip' })).toHaveTextContent('重新下载');
    expect(card).toHaveTextContent('ZIP 压缩包');
  });

  it('未知 MIME 显示“未知类型（mime）”与通用不可预览描述', () => {
    render(<ArtifactViewerShell
      artifact={artifactWith(view({
        artifactId: 'art-bin', name: 'blob.bin', mimeType: 'application/octet-stream', size: 512,
        preview: null, capabilities: { preview: false, download: true },
      }))}
      runId="run-1"
      dataSource={source()}
    />);
    const card = screen.getByTestId('download-card');
    expect(card).toHaveTextContent('未知类型（application/octet-stream）');
    expect(card).toHaveTextContent('这个文件的格式无法在线预览。下载到本地后可查看内容。');
    expect(card).toHaveTextContent('512 B');
  });

  it('空 JSON：专属标题、主下载在空态、无源码切换、工具栏无重复下载但有刷新/复制链接', async () => {
    const loadPreview = vi.fn().mockResolvedValue({ kind: 'text', content: '   \n' });
    render(<ArtifactViewerShell
      artifact={artifactWith(view({
        artifactId: 'art-json', name: 'data.json', mimeType: 'application/json', size: 4,
        preview: { kind: 'json', schemaVersion: 'v1' },
      }))}
      runId="run-1"
      dataSource={source({ loadPreview })}
      onBackToList={vi.fn()}
    />);
    const empty = await screen.findByText('这个 JSON 文件是空的');
    expect(empty).toBeInTheDocument();
    const emptyState = empty.closest('section') as HTMLElement;
    expect(emptyState).toHaveTextContent('没有可显示的内容。可以下载原文件本地查看，或返回列表选择其他产物。');
    expect(emptyState.textContent).not.toMatch(/canDownload|: null\)/);
    expect(within(emptyState).getByRole('button', { name: '下载文件 data.json' })).toBeInTheDocument();
    expect(within(emptyState).getByRole('button', { name: '返回全部产物' })).toBeInTheDocument();
    const actions = screen.getByRole('group', { name: '文件操作' });
    expect(within(actions).getByRole('button', { name: '复制链接' })).toBeInTheDocument();
    expect(within(actions).getByRole('button', { name: '刷新预览' })).toBeInTheDocument();
    expect(within(actions).queryByRole('button', { name: /下载/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '源码' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('json-tree')).not.toBeInTheDocument();

    await userEvent.setup().click(within(actions).getByRole('button', { name: '刷新预览' }));
    await waitFor(() => expect(loadPreview).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('这个 JSON 文件是空的')).toBeInTheDocument();
  });

  it('普通空文件：标题“这个文件是空的”与方向 A 描述；无源码切换', async () => {
    const loadPreview = vi.fn().mockResolvedValue({ kind: 'text', content: '' });
    render(<ArtifactViewerShell artifact={artifactWith(view())} runId="run-1" dataSource={source({ loadPreview })} />);
    expect(await screen.findByText('这个文件是空的')).toBeInTheDocument();
    expect(screen.getByText('没有可显示的内容。可以下载原文件本地查看，或返回列表选择其他产物。')).toBeInTheDocument();
    const emptyState = screen.getByText('这个文件是空的').closest('section') as HTMLElement;
    expect(emptyState.textContent).not.toMatch(/canDownload|: null\)/);
    expect(screen.getByRole('button', { name: '下载文件 report.md' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '源码' })).not.toBeInTheDocument();
  });

  it('非法 JSON 不显示预览/源码切换，保留复制链接/刷新/下载与原文；JSON 复制上报状态行', async () => {
    const user = userEvent.setup();
    const writeText = installClipboard();
    render(<ArtifactViewerShell
      artifact={artifactWith(view({
        artifactId: 'art-json', name: 'bad.json', mimeType: 'application/json', size: 10,
        preview: { kind: 'json', schemaVersion: 'v1' },
      }))}
      runId="run-1"
      dataSource={source({ loadPreview: vi.fn().mockResolvedValue({ kind: 'text', content: '{"a": 1,' }) })}
    />);
    expect(await screen.findByTestId('json-raw')).toHaveTextContent('{"a": 1,');
    expect(screen.getByText('JSON 语法无效，已显示原文。请检查括号、引号或逗号后重试。')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '源码' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('json-tree')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '复制链接' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '刷新预览' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '下载文件 bad.json' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '复制' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('{"a": 1,'));
    expect(screen.getByTestId('viewer-status')).toHaveTextContent('已复制 JSON');
  });

  it('JSON 展开路径在宿主持久化：切源码再回预览仍保持展开集合', async () => {
    const user = userEvent.setup();
    render(<ArtifactViewerShell
      artifact={artifactWith(view({
        artifactId: 'art-json', name: 'data.json', mimeType: 'application/json', size: 30,
        preview: { kind: 'json', schemaVersion: 'v1' },
      }))}
      runId="run-1"
      dataSource={source({ loadPreview: vi.fn().mockResolvedValue({ kind: 'text', content: '{"items":[1,2]}' }) })}
    />);
    expect(await screen.findByRole('button', { name: '展开 $.items，数组，2 项' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '展开 $.items，数组，2 项' }));
    expect(screen.getByRole('button', { name: '折叠 $.items，数组，2 项' })).toHaveAttribute('aria-expanded', 'true');

    await user.click(screen.getByRole('button', { name: '源码' }));
    expect(screen.getByTestId('artifact-source')).toHaveTextContent('{"items":[1,2]}');
    expect(screen.queryByTestId('json-tree')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '预览' }));
    expect(await screen.findByRole('button', { name: '折叠 $.items，数组，2 项' })).toHaveAttribute('aria-expanded', 'true');
  });
});

describe('T-20261217-321 D1 空态操作区无裸 JSX 文本', () => {
  const emptyCases = [
    {
      label: '空文件', name: 'report.md', mimeType: 'text/markdown',
      preview: { kind: 'markdown', schemaVersion: 'v1' }, title: '这个文件是空的',
    },
    {
      label: '空 JSON', name: 'data.json', mimeType: 'application/json',
      preview: { kind: 'json', schemaVersion: 'v1' }, title: '这个 JSON 文件是空的',
    },
  ] as const;

  it.each(emptyCases.flatMap((item) => [true, false].map((canDownload) => ({ ...item, canDownload }))))(
    '$label（canDownload=$canDownload）：仅渲染真实按钮与文案，无 canDownload/null 裸文本',
    async ({ name, mimeType, preview, title, canDownload }) => {
      render(<ArtifactViewerShell
        artifact={artifactWith(view({
          artifactId: 'art-empty', name, mimeType, size: 0,
          preview,
          capabilities: { preview: true, download: canDownload },
        }))}
        runId="run-1"
        dataSource={source({ loadPreview: vi.fn().mockResolvedValue({ kind: 'text', content: '' }) })}
        onBackToList={vi.fn()}
      />);
      const empty = await screen.findByText(title);
      const emptyState = empty.closest('section') as HTMLElement;
      expect(emptyState).toHaveTextContent('没有可显示的内容。可以下载原文件本地查看，或返回列表选择其他产物。');
      expect(emptyState.textContent).not.toMatch(/canDownload|: null\)|\?/);
      const actions = emptyState.querySelector('[role="group"]') ?? emptyState;
      if (canDownload) {
        expect(within(emptyState).getByRole('button', { name: `下载文件 ${name}` })).toBeInTheDocument();
      } else {
        expect(within(emptyState).queryByRole('button', { name: /下载/ })).not.toBeInTheDocument();
      }
      expect(within(actions as HTMLElement).getByRole('button', { name: '返回全部产物' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '全部产物' })).toBeInTheDocument();
    },
  );
});
