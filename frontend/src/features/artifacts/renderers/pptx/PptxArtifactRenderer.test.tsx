import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PptxArtifactRenderer } from './PptxArtifactRenderer';
import { ArtifactViewerShell } from '../../ArtifactViewerShell';
import { Dialog } from '@/components/ui';
import { isPptxSelectionActive } from '../../viewer/pptxEscapeLayers';
import type { ArtifactReference } from '@/domain/runtime/types';
import type { ArtifactContentDataSource } from '../../gateway/ArtifactContentDataSource';
import { pptxRendererPreviewEngine } from './pptxRendererPreviewEngine';
import type {
  PresentationPageElement,
  PresentationPreviewDocument,
} from './types';

vi.mock('./pptxRendererPreviewEngine', () => ({
  pptxRendererPreviewEngine: { open: vi.fn() },
}));

const openMock = vi.mocked(pptxRendererPreviewEngine.open);
const scrollRootRef = { current: null };

function makeDocument(
  pageCount: number,
  elements: readonly PresentationPageElement[] = [],
): PresentationPreviewDocument {
  return {
    pageCount,
    pageSize: { width: 960, height: 540 },
    getPageElements: vi.fn(() => elements),
    renderPage: vi.fn((_pageIndex: number, container: HTMLElement) => {
      const element = document.createElement('div');
      element.dataset.fakeSlide = 'true';
      container.append(element);
      return {
        ready: Promise.resolve(),
        dispose: vi.fn(() => element.remove()),
      };
    }),
    dispose: vi.fn(),
  };
}

function element(overrides: Partial<PresentationPageElement> = {}): PresentationPageElement {
  return {
    slideIndex: 0,
    slidePart: 'ppt/slides/slide1.xml',
    nodeId: 'el-1',
    nodeName: '标题',
    nodeType: 'shape',
    text: '季度汇报',
    bounds: { x: 10, y: 10, width: 120, height: 40 },
    zIndex: 0,
    ...overrides,
  };
}

function renderRenderer(objectUrl = 'blob:one', onDownload?: () => void) {
  return render(<PptxArtifactRenderer
    preview={{ kind: 'binary', objectUrl }}
    scrollRootRef={scrollRootRef}
    onDownload={onDownload}
  />);
}

describe('PptxArtifactRenderer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(8),
    }) as unknown as Response));
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn(async () => undefined) },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('解析成功后显示缩略图轨、页码与幻灯片', async () => {
    const doc = makeDocument(3);
    openMock.mockResolvedValue(doc);
    renderRenderer();

    expect(await screen.findByTestId('pptx-viewer')).toBeInTheDocument();
    expect(screen.getByLabelText('页码')).toHaveValue('1');
    expect(screen.getByTestId('pptx-page-indicator')).toHaveTextContent('/ 3');
    expect(screen.getAllByRole('button', { name: /第 \d+ 页缩略图/ })).toHaveLength(3);
    expect(screen.getByTestId('pptx-slide')).toHaveAttribute('data-page-index', '0');
    expect(openMock).toHaveBeenCalledTimes(1);
  });

  it('缩略图渲染内容与页码不进入可访问树，按钮保留页码可访问名', async () => {
    openMock.mockResolvedValue(makeDocument(3));
    renderRenderer();

    const thumbnails = await screen.findAllByRole('button', { name: /第 \d+ 页缩略图/ });
    expect(thumbnails).toHaveLength(3);
    expect(thumbnails[0]).toHaveAccessibleName('第 1 页缩略图');
    // 按钮本身不含可见文本；幻灯片与页码在按钮外层的 aria-hidden 容器里。
    expect(thumbnails[0].textContent).toBe('');
    const item = thumbnails[0].parentElement as HTMLElement;
    const decorated = Array.from(item.querySelectorAll('[aria-hidden="true"]'));
    expect(decorated).toHaveLength(2);
    expect(item.textContent).toContain('1');
  });

  it('幻灯片内链接被拦截，不触发默认导航', async () => {
    const doc = makeDocument(1);
    vi.mocked(doc.renderPage).mockImplementation((_pageIndex, container) => {
      const link = document.createElement('a');
      link.href = 'https://example.invalid/';
      link.textContent = '外部链接';
      container.append(link);
      return { ready: Promise.resolve(), dispose: vi.fn() };
    });
    openMock.mockResolvedValue(doc);
    renderRenderer();

    await screen.findByTestId('pptx-viewer');
    const link = await screen.findByText('外部链接');
    expect(fireEvent.click(link)).toBe(false);
  });

  it('按钮、页码输入与越界 clamp 生效', async () => {
    const user = userEvent.setup();
    openMock.mockResolvedValue(makeDocument(3));
    renderRenderer();
    await screen.findByTestId('pptx-viewer');

    await user.click(screen.getByRole('button', { name: '下一页' }));
    expect(screen.getByLabelText('页码')).toHaveValue('2');
    await user.click(screen.getByRole('button', { name: '下一页' }));
    expect(screen.getByLabelText('页码')).toHaveValue('3');
    expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled();

    const input = screen.getByLabelText('页码');
    await user.clear(input);
    await user.type(input, '99{Enter}');
    expect(input).toHaveValue('3');

    await user.clear(input);
    await user.type(input, '-5{Enter}');
    expect(input).toHaveValue('1');
  });

  it('键盘左右翻页、+/- 缩放、输入框聚焦不劫持', async () => {
    const user = userEvent.setup();
    openMock.mockResolvedValue(makeDocument(4));
    renderRenderer();
    await screen.findByTestId('pptx-viewer');

    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(screen.getByLabelText('页码')).toHaveValue('2');
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' });
    expect(screen.getByLabelText('页码')).toHaveValue('1');

    expect(screen.getByTestId('pptx-zoom')).toHaveTextContent('100%');
    fireEvent.keyDown(document.body, { key: '+' });
    expect(screen.getByTestId('pptx-zoom')).toHaveTextContent('125%');
    fireEvent.keyDown(document.body, { key: '-' });
    expect(screen.getByTestId('pptx-zoom')).toHaveTextContent('100%');

    for (let index = 0; index < 20; index += 1) {
      fireEvent.keyDown(document.body, { key: '+' });
    }
    expect(screen.getByTestId('pptx-zoom')).toHaveTextContent('300%');
    for (let index = 0; index < 30; index += 1) {
      fireEvent.keyDown(document.body, { key: '-' });
    }
    expect(screen.getByTestId('pptx-zoom')).toHaveTextContent('25%');

    const input = screen.getByLabelText('页码');
    await user.click(input);
    expect(input).toHaveFocus();
    fireEvent.keyDown(input, { key: 'ArrowRight' });
    expect(input).toHaveValue('1');
  });

  it('元素选择、复制文本与 Esc 退出', async () => {
    const user = userEvent.setup();
    // userEvent.setup() 会安装自己的 clipboard stub，这里在 setup 之后替换成本测试 spy。
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const doc = makeDocument(2, [element()]);
    openMock.mockResolvedValue(doc);
    renderRenderer();
    await screen.findByTestId('pptx-viewer');

    await user.click(screen.getByRole('button', { name: '选择元素' }));
    expect(screen.getByTestId('pptx-viewer')).toHaveAttribute('data-pptx-selection-mode', 'true');
    const target = await screen.findByRole('button', { name: '季度汇报' });
    await user.click(target);

    const copy = await screen.findByRole('button', { name: '复制文本' });
    await user.click(copy);
    expect(writeText).toHaveBeenCalledWith('季度汇报');
    expect(await screen.findByText('已复制')).toBeInTheDocument();
    expect(doc.getPageElements).toHaveBeenCalledWith(0);

    // 第一次 Esc 只关闭浮层，保留选择模式，并把焦点还给被选元素的 overlay 按钮。
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: '复制文本' })).not.toBeInTheDocument();
    const elementButton = screen.getByRole('button', { name: '季度汇报' });
    await waitFor(() => expect(elementButton).toHaveFocus());
    expect(screen.getByRole('button', { name: '退出元素选择' })).toBeInTheDocument();
    expect(screen.getByTestId('pptx-viewer')).toHaveAttribute('data-pptx-selection-mode', 'true');

    // 第二次 Esc 才退出元素选择并卸载 overlay，焦点回到 pptx-viewer。
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.getByRole('button', { name: '选择元素' })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: '季度汇报' })).not.toBeInTheDocument();
    expect(screen.getByTestId('pptx-viewer')).not.toHaveAttribute('data-pptx-selection-mode');
    expect(screen.getByTestId('pptx-viewer')).toHaveFocus();
  });

  it('R4：选择模式 Esc 分层不关闭外层 Dialog；退出选择后普通 Esc 仍关闭', async () => {
    const user = userEvent.setup();
    openMock.mockResolvedValue(makeDocument(2, [element()]));
    function DialogHarness() {
      const [open, setOpen] = useState(true);
      return <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="检查器"
        onEscapeKeyDown={(event) => { if (isPptxSelectionActive()) event.preventDefault(); }}
      >
        {open && <PptxArtifactRenderer
          preview={{ kind: 'binary', objectUrl: 'blob:pptx-dialog' }}
          scrollRootRef={scrollRootRef}
        />}
      </Dialog>;
    }
    render(<DialogHarness />);
    await screen.findByTestId('pptx-viewer');
    await user.click(screen.getByRole('button', { name: '选择元素' }));
    await user.click(await screen.findByRole('button', { name: '季度汇报' }));
    expect(await screen.findByRole('button', { name: '复制文本' })).toBeInTheDocument();

    // 第 1 次 Esc：清 selectedElement、保留选择模式，Dialog 不关闭。
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: '检查器' })).toBeInTheDocument();
    expect(screen.getByTestId('pptx-viewer')).toHaveAttribute('data-pptx-selection-mode', 'true');
    expect(screen.queryByRole('button', { name: '复制文本' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '退出元素选择' })).toBeInTheDocument();

    // 第 2 次 Esc：退出选择模式并回焦 pptx-viewer，Dialog 仍不关闭。
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: '检查器' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '选择元素' })).toBeInTheDocument();
    expect(screen.getByTestId('pptx-viewer')).not.toHaveAttribute('data-pptx-selection-mode');
    expect(screen.getByTestId('pptx-viewer')).toHaveFocus();

    // 第 3 次 Esc（普通非选择模式）：Dialog 正常关闭。
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '检查器' })).not.toBeInTheDocument());
  });

  it('无文本元素只显示名称，不显示复制动作', async () => {
    const user = userEvent.setup();
    openMock.mockResolvedValue(makeDocument(1, [
      element({ nodeId: 'pic-1', nodeName: '图片', nodeType: 'picture', text: undefined }),
    ]));
    renderRenderer();
    await screen.findByTestId('pptx-viewer');

    await user.click(screen.getByRole('button', { name: '选择元素' }));
    await user.click(await screen.findByRole('button', { name: '图片' }));

    expect(await screen.findByText('图片')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '复制文本' })).not.toBeInTheDocument();
  });

  it('解析失败显示错误态，重试成功后恢复，并可从错误态下载', async () => {
    const user = userEvent.setup();
    const onDownload = vi.fn();
    openMock.mockRejectedValueOnce(new Error('bad pptx')).mockResolvedValueOnce(makeDocument(1));
    renderRenderer('blob:one', onDownload);

    const error = await screen.findByTestId('pptx-error');
    expect(error).toHaveTextContent('演示文稿无法预览，可下载原件查看');
    await user.click(screen.getByRole('button', { name: '下载原件' }));
    expect(onDownload).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByTestId('pptx-viewer')).toBeInTheDocument();
    expect(openMock).toHaveBeenCalledTimes(2);
  });

  it('fetch 不可读时显示网络错误文案', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false }) as unknown as Response));
    renderRenderer();

    expect(await screen.findByTestId('pptx-error')).toHaveTextContent('预览服务暂时不可用，请稍后重试。');
    expect(openMock).not.toHaveBeenCalled();
  });

  it('0 页文件显示空态并可下载', async () => {
    const user = userEvent.setup();
    const onDownload = vi.fn();
    openMock.mockResolvedValue(makeDocument(0));
    renderRenderer('blob:one', onDownload);

    expect(await screen.findByTestId('pptx-empty')).toHaveTextContent('演示文稿没有可显示的页面');
    await user.click(screen.getByRole('button', { name: '下载原件' }));
    expect(onDownload).toHaveBeenCalledTimes(1);
  });

  it('T-267 外部工具栏 portal：选择/翻页/缩放/缩略图进入宿主槽且不渲染内部工具栏', async () => {
    const user = userEvent.setup();
    const doc = makeDocument(3, [element()]);
    openMock.mockResolvedValue(doc);
    function ExternalPptxHarness() {
      const [slot, setSlot] = useState<HTMLDivElement | null>(null);
      return <>
        <div data-testid="pptx-toolbar-slot" ref={setSlot} />
        {slot && <PptxArtifactRenderer
          preview={{ kind: 'binary', objectUrl: 'blob:pptx-external' }}
          scrollRootRef={scrollRootRef}
          toolbarSlot={slot}
        />}
      </>;
    }
    render(<ExternalPptxHarness />);
    const slot = await screen.findByTestId('pptx-toolbar-slot');
    await screen.findByTestId('pptx-viewer');
    const select = await within(slot).findByRole('button', { name: '选择元素' });
    expect(select).toHaveAttribute('aria-pressed', 'false');
    expect(within(slot).getByLabelText('页码')).toHaveValue('1');
    expect(within(slot).getByTestId('pptx-page-indicator')).toHaveTextContent('/ 3');
    expect(within(slot).getByTestId('pptx-zoom')).toHaveTextContent('100%');
    expect(screen.queryByRole('toolbar', { name: '演示文稿工具栏' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: '缩略图' })).toHaveLength(1);

    await user.click(within(slot).getByRole('button', { name: '下一页' }));
    expect(within(slot).getByLabelText('页码')).toHaveValue('2');
    expect(screen.getByTestId('pptx-slide')).toHaveAttribute('data-page-index', '1');

    await user.click(within(slot).getByRole('button', { name: '放大' }));
    expect(within(slot).getByTestId('pptx-zoom')).not.toHaveTextContent('100%');

    await user.click(select);
    const exitSelect = within(slot).getByRole('button', { name: '退出元素选择' });
    expect(exitSelect).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: '选择元素' })).not.toBeInTheDocument();
    await user.click(exitSelect);
    expect(within(slot).getByRole('button', { name: '选择元素' })).toBeInTheDocument();

    const thumbToggle = within(slot).getByRole('button', { name: '缩略图' });
    expect(thumbToggle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('complementary', { name: '幻灯片缩略图' })).toBeInTheDocument();
    await user.click(thumbToggle);
    expect(thumbToggle).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('complementary', { name: '幻灯片缩略图' })).not.toBeInTheDocument();
  });

  it('T-267 Shell 集成：PPTX 专属控件 portal 到共享 ViewerToolbar 上下文组，唯一工具栏', async () => {
    openMock.mockResolvedValue(makeDocument(3, [element()]));
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: vi.fn(() => 'blob:shell-pptx') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn() });
    try {
      const artifact = {
        artifactId: 'art-pptx', runId: 'run-1', reference: 'call-1::art-pptx', name: 'deck.pptx', artifactType: 'file',
        mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', size: 2048,
        visibility: 'VISIBLE', accessState: 'AVAILABLE', previewSupported: true, downloadSupported: true,
        preview: { kind: 'pptx', schemaVersion: 'v1' },
      } as ArtifactReference;
      const dataSource = {
        loadPreview: vi.fn(async () => ({ kind: 'binary' as const, blob: new Blob(['pptx']) })),
        download: vi.fn(async () => new Blob(['pptx'])),
      } as unknown as ArtifactContentDataSource;
      render(<ArtifactViewerShell artifact={artifact} runId="run-1" dataSource={dataSource} />);
      expect(await screen.findByTestId('pptx-viewer')).toBeInTheDocument();
      const toolbar = screen.getByRole('toolbar', { name: '查看器工具栏' });
      expect(within(toolbar).getByRole('group', { name: '渲染器控件' })).toBeInTheDocument();
      expect(await within(toolbar).findByRole('button', { name: '选择元素' })).toBeInTheDocument();
      expect(within(toolbar).getByLabelText('页码')).toHaveValue('1');
      expect(within(toolbar).getByRole('button', { name: '缩略图' })).toBeInTheDocument();
      expect(within(toolbar).getByRole('button', { name: '下载文件 deck.pptx' })).toBeInTheDocument();
      expect(within(toolbar).getByRole('button', { name: '复制链接' })).toBeInTheDocument();
      expect(within(toolbar).getByRole('button', { name: '刷新预览' })).toBeInTheDocument();
      expect(screen.getAllByRole('toolbar', { name: '查看器工具栏' })).toHaveLength(1);
      expect(screen.queryByRole('toolbar', { name: '演示文稿工具栏' })).not.toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: '下载文件 deck.pptx' })).toHaveLength(1);
    } finally {
      if (originalCreate) Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: originalCreate });
      else delete (URL as unknown as Record<string, unknown>).createObjectURL;
      if (originalRevoke) Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: originalRevoke });
      else delete (URL as unknown as Record<string, unknown>).revokeObjectURL;
    }
  });

  it('快速切换产物时 dispose 旧句柄，只保留最后一次渲染', async () => {
    const first = makeDocument(2);
    const second = makeDocument(1);
    openMock.mockResolvedValueOnce(first).mockResolvedValueOnce(second);

    const view = renderRenderer('blob:first');
    await screen.findByTestId('pptx-viewer');
    expect(first.dispose).not.toHaveBeenCalled();

    view.rerender(<PptxArtifactRenderer
      preview={{ kind: 'binary', objectUrl: 'blob:second' }}
      scrollRootRef={scrollRootRef}
    />);

    await waitFor(() => expect(first.dispose).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId('pptx-viewer')).toBeInTheDocument();
    expect(second.dispose).not.toHaveBeenCalled();
    expect(openMock).toHaveBeenCalledTimes(2);
  });
});
