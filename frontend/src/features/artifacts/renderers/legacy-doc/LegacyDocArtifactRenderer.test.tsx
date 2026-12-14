import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocModel } from '@extend-ai/react-docx';
import { LegacyDocArtifactRenderer } from './LegacyDocArtifactRenderer';
import { buildLegacyDocModel, isLegacyDocModelEmpty, loadLegacyDocModule } from './legacyDocModule';

const docxMock = vi.hoisted(() => ({
  loadLegacyDocModule: vi.fn(),
  buildLegacyDocModel: vi.fn(),
  isLegacyDocModelEmpty: vi.fn(),
  fakeModule: undefined as unknown,
}));

vi.mock('./legacyDocModule', async () => {
  const React = await import('react');

  const useDocxEditor = (options?: { starterModel?: { marker?: string } }) => ({
    model: options?.starterModel ?? {},
  });

  const DocxEditorViewer = ({ editor }: { editor: { model?: { marker?: string } } }) => React.createElement(
    'div',
    { 'data-testid': 'docx-canvas', 'data-marker': editor.model?.marker ?? '' },
    React.createElement('a', { href: 'javascript:alert(1)', 'data-testid': 'bad-link' }, 'bad'),
    React.createElement('a', { href: 'https://example.com/doc', 'data-testid': 'good-link' }, 'good'),
  );

  const fakeModule = { useDocxEditor, DocxEditorViewer, setWasmSource: vi.fn() };
  docxMock.fakeModule = fakeModule;
  docxMock.loadLegacyDocModule.mockResolvedValue(fakeModule);

  return {
    loadLegacyDocModule: docxMock.loadLegacyDocModule,
    buildLegacyDocModel: docxMock.buildLegacyDocModel,
    isLegacyDocModelEmpty: docxMock.isLegacyDocModelEmpty,
  };
});

const buildMock = vi.mocked(buildLegacyDocModel);
const emptyMock = vi.mocked(isLegacyDocModelEmpty);
const loadMock = vi.mocked(loadLegacyDocModule);

function docModel(marker: string): DocModel {
  return {
    marker,
    nodes: [{ type: 'paragraph', children: [{ type: 'text', text: marker }] }],
    metadata: {
      sourceParts: 1,
      warnings: [],
      headerSections: [],
      footerSections: [],
      paragraphStyles: [],
    },
  } as unknown as DocModel;
}

function response({
  status = 200,
  headers = {},
  body = new ArrayBuffer(16),
}: {
  status?: number;
  headers?: Record<string, string>;
  body?: ArrayBuffer;
} = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    arrayBuffer: vi.fn(async () => body),
  } as unknown as Response;
}

const scrollRootRef = { current: null };

function renderDoc(props: Partial<Parameters<typeof LegacyDocArtifactRenderer>[0]> = {}, objectUrl = 'blob:legacy-doc') {
  return render(
    <LegacyDocArtifactRenderer
      preview={{ kind: 'binary', objectUrl }}
      scrollRootRef={scrollRootRef}
      {...props}
    />,
  );
}

describe('LegacyDocArtifactRenderer', () => {
  beforeEach(() => {
    // restoreAllMocks() 会清掉 vi.fn 的实现，因此每个用例重新挂回 fake module。
    docxMock.loadLegacyDocModule.mockReset();
    docxMock.loadLegacyDocModule.mockResolvedValue(docxMock.fakeModule);
    buildMock.mockReset();
    emptyMock.mockReset();
    emptyMock.mockReturnValue(false);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('解析前显示“正在排版 Word 文档…”', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response());
    vi.stubGlobal('fetch', fetchMock);
    buildMock.mockImplementation(() => new Promise(() => undefined));

    renderDoc();

    expect(screen.getByRole('status')).toHaveTextContent('正在排版 Word 文档…');
    await waitFor(() => expect(buildMock).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('status')).toHaveTextContent('正在排版 Word 文档…');
  });

  it('解析成功后渲染只读分页画布，并净化文档链接', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response()));
    buildMock.mockResolvedValue(docModel('ready'));

    renderDoc();

    const canvas = await screen.findByTestId('docx-canvas');
    expect(canvas).toHaveAttribute('data-marker', 'ready');
    expect(loadMock).toHaveBeenCalledTimes(1);

    const badLink = screen.getByTestId('bad-link');
    // React 会先把 javascript: URL 写成 blocked 占位 href；等净化 effect 移除后再断言，
    // 避免全量运行时的提交/effect 时序 flake。安全语义不变：恶意链接最终不可点。
    await waitFor(() => expect(badLink).not.toHaveAttribute('href'));
    expect(badLink).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByTestId('good-link')).toHaveAttribute('href', 'https://example.com/doc');
  });

  it('空文档显示空态与下载入口，不白屏', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response()));
    buildMock.mockResolvedValue(docModel('empty'));
    emptyMock.mockReturnValue(true);
    const onDownload = vi.fn();

    renderDoc({ onDownload });

    expect(await screen.findByText('这个文档没有可显示的页面')).toBeInTheDocument();
    expect(screen.queryByTestId('docx-canvas')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '下载原件' }));
    expect(onDownload).toHaveBeenCalledTimes(1);
  });

  it('解析失败显示错误 + 重试；重试成功后焦点回到文档区', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response()));
    buildMock
      .mockRejectedValueOnce(new Error('wasm init failed'))
      .mockResolvedValueOnce(docModel('recovered'));

    renderDoc();

    expect(await screen.findByRole('alert')).toHaveTextContent('Word 文件无法预览');
    await userEvent.click(screen.getByRole('button', { name: '重试' }));

    expect(await screen.findByTestId('docx-canvas')).toHaveAttribute('data-marker', 'recovered');
    expect(buildMock).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('legacy-doc-reader')));
  });

  it('404 显示缺文件文案，不提供无意义的重试，仍可下载', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ status: 404 })));

    renderDoc({ onDownload: vi.fn() });

    expect(await screen.findByRole('alert')).toHaveTextContent('文件不存在或超过预览上限');
    expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '下载原件' })).toBeInTheDocument();
    expect(buildMock).not.toHaveBeenCalled();
  });

  it('Content-Length 超过 50MB 时在读取正文前拒绝', async () => {
    const body = new ArrayBuffer(1);
    const responseMock = response({ headers: { 'Content-Length': String(50 * 1024 * 1024 + 1) }, body });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(responseMock));

    renderDoc();

    expect(await screen.findByRole('alert')).toHaveTextContent('文件不存在或超过预览上限');
    expect(responseMock.arrayBuffer).not.toHaveBeenCalled();
    expect(buildMock).not.toHaveBeenCalled();
  });

  it('网络失败显示暂时不可用并可重试', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    renderDoc();

    expect(await screen.findByRole('alert')).toHaveTextContent('预览服务暂时不可用，请稍后重试');
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument();
  });

  it('403 兜底为无权限文案', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ status: 403 })));

    renderDoc();

    expect(await screen.findByRole('alert')).toHaveTextContent('你当前没有权限访问这个文件');
    expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument();
  });

  it('快速切换产物只提交最后一次解析', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response()));
    let resolveFirst: ((model: DocModel) => void) | undefined;
    const first = new Promise<DocModel>((resolve) => { resolveFirst = resolve; });
    buildMock
      .mockImplementationOnce(() => first)
      .mockResolvedValueOnce(docModel('second'));

    const { rerender } = renderDoc({}, 'blob:first');
    await waitFor(() => expect(buildMock).toHaveBeenCalledTimes(1));

    rerender(
      <LegacyDocArtifactRenderer
        preview={{ kind: 'binary', objectUrl: 'blob:second' }}
        scrollRootRef={scrollRootRef}
      />,
    );

    expect(await screen.findByTestId('docx-canvas')).toHaveAttribute('data-marker', 'second');

    await act(async () => {
      resolveFirst?.(docModel('first'));
      await first;
    });

    expect(screen.getByTestId('docx-canvas')).toHaveAttribute('data-marker', 'second');
  });

  it('就绪后安装 ResizeObserver 以适应宽度', async () => {
    const observe = vi.fn();
    const disconnect = vi.fn();
    class TestResizeObserver {
      observe = observe;
      unobserve = vi.fn();
      disconnect = disconnect;
    }
    vi.stubGlobal('ResizeObserver', TestResizeObserver);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response()));
    buildMock.mockResolvedValue(docModel('observed'));

    const { unmount } = renderDoc();

    expect(await screen.findByTestId('docx-canvas')).toBeInTheDocument();
    expect(observe).toHaveBeenCalledTimes(2);

    unmount();
    expect(disconnect).toHaveBeenCalled();
  });
});
