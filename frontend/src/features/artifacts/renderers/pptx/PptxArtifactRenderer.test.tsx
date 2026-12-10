import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PptxArtifactRenderer } from './PptxArtifactRenderer';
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

    // 第二次 Esc 才退出元素选择并卸载 overlay。
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.getByRole('button', { name: '选择元素' })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: '季度汇报' })).not.toBeInTheDocument();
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
