import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ArtifactReference } from '@/domain/runtime/types';
import { CodeCommentWorkspaceContext, type CodeCommentWorkspaceValue } from '@/features/prompt-contexts/codeCommentBridge';
import type { ArtifactContentDataSource } from '../gateway/ArtifactContentDataSource';
import type { ArtifactViewV1 } from '../view/ArtifactView';
import { WebElementPickerBridgeContext, type WebElementPickerBridgeValue } from '@/features/web-element-picker/pickerComposerBridge';
import { WEB_ELEMENT_PICKER_BOOTSTRAP_MARKER } from '@/features/web-element-picker/bootstrapScript';
import { PICKER_MESSAGE_RESULT, PICKER_MESSAGE_START } from '@/features/web-element-picker/protocol';
import { ArtifactViewerPane } from './ArtifactViewerPane';
import { browserItem } from './artifactBrowserModel';
import { createArtifactPreviewCache } from './useArtifactPreviewCache';
import { DEFAULT_VIEWER_STATE, type ArtifactViewerState } from './viewState';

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

function renderPane(
  artifact: ArtifactReference,
  source = dataSource(),
  viewState: ArtifactViewerState = DEFAULT_VIEWER_STATE,
  wrap?: (children: ReactNode) => ReactNode,
) {
  const content = <ArtifactViewerPane
    artifact={artifact}
    runId="run-1"
    dataSource={source}
    cache={createArtifactPreviewCache()}
    refreshToken={0}
    viewState={viewState}
    onViewStateChange={vi.fn()}
    onRefresh={vi.fn()}
    onBackToList={vi.fn()}
    recentGroups={[]}
    onSelectArtifact={vi.fn()}
  />;
  return render(wrap ? wrap(content) : content);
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

describe('T-185 源码模式可评论 / 不可评论说明（P1-2）', () => {
  function previewSource(content: string): ArtifactContentDataSource {
    return {
      loadPreview: vi.fn().mockResolvedValue({ kind: 'text', content }),
      download: vi.fn().mockResolvedValue(new Blob(['x'])),
      inspectPreview: vi.fn(),
    } as unknown as ArtifactContentDataSource;
  }

  it('code 产物源码模式复用可评论代码查看器，可直接选行打开草稿', async () => {
    const workspace: CodeCommentWorkspaceValue = {
      comments: [],
      addComment: vi.fn(),
      updateComment: vi.fn(),
      removeComment: vi.fn(),
      setInComposer: vi.fn(),
    };
    const { container } = renderPane(
      artifactWith(view({
        name: 'demo.ts', mimeType: 'text/typescript', relativePath: 'outputs/demo.ts', size: 32,
        preview: { kind: 'code', schemaVersion: 'v1' },
        capabilities: { preview: true, download: true },
      })),
      previewSource('const a = 1;\nconst b = 2;'),
      { ...DEFAULT_VIEWER_STATE, mode: 'source' },
      (children) => <CodeCommentWorkspaceContext.Provider value={workspace}>{children}</CodeCommentWorkspaceContext.Provider>,
    );
    expect(await screen.findByTestId('code-renderer')).toBeInTheDocument();
    expect(screen.queryByTestId('artifact-source')).not.toBeInTheDocument();
    await waitFor(() => expect(container.querySelector('[data-line-handle="1"]')).not.toBeNull());
    fireEvent.mouseDown(container.querySelector('[data-line-handle="1"]')!);
    fireEvent.mouseUp(window);
    fireEvent.click(await screen.findByRole('button', { name: '添加评论，第 1 行' }));
    expect(await screen.findByPlaceholderText('写下这里要怎么改')).toHaveFocus();
  });

  it('markdown 源码模式保留源码并明确说明暂不支持行评论及下一步', async () => {
    renderPane(
      artifactWith(view({
        name: 'report.md', mimeType: 'text/markdown', relativePath: 'outputs/report.md', size: 16,
        preview: { kind: 'markdown', schemaVersion: 'v1' },
        capabilities: { preview: true, download: true },
      })),
      previewSource('# 标题\n正文'),
      { ...DEFAULT_VIEWER_STATE, mode: 'source' },
    );
    expect(await screen.findByTestId('artifact-source')).toHaveTextContent('# 标题');
    expect(screen.getByText(/当前格式的源码模式暂不支持代码行评论/)).toBeInTheDocument();
    expect(screen.getByText(/在会话产物查看器中打开代码或文本产物添加评论/)).toBeInTheDocument();
    expect(screen.queryByTestId('code-renderer')).not.toBeInTheDocument();
  });

  it('T-198 Pane HTML 预览可选元素：单入口 + 安全 sandbox + bootstrap，切源码后隐藏', async () => {
    const bridge: WebElementPickerBridgeValue = {
      sessionId: 's-1',
      webElements: [],
      evaluateWebElement: () => ({ ok: true }),
      addWebElement: () => ({ ok: true }),
    };
    const { container } = renderPane(
      artifactWith(view({
        name: 'index.html', mimeType: 'text/html', relativePath: 'outputs/index.html', size: 64,
        preview: { kind: 'html', schemaVersion: 'v1' },
        capabilities: { preview: true, download: true },
      })),
      previewSource('<html><body><button id="buy">加入购物车</button></body></html>'),
      DEFAULT_VIEWER_STATE,
      (children) => <WebElementPickerBridgeContext.Provider value={bridge}>{children}</WebElementPickerBridgeContext.Provider>,
    );

    const entry = await screen.findByRole('button', { name: '选择元素' });
    await waitFor(() => expect(entry).toBeEnabled());
    expect(screen.getAllByRole('button', { name: '选择元素' })).toHaveLength(1);
    const iframe = container.querySelector('iframe');
    expect(iframe).toHaveAttribute('sandbox', 'allow-scripts');
    expect(iframe?.getAttribute('srcdoc')).toContain(WEB_ELEMENT_PICKER_BOOTSTRAP_MARKER);
    expect(screen.queryByTestId('web-element-picker-reason')).not.toBeInTheDocument();
  });
});

describe('T-20261215-221 D3 多标签 header 布局', () => {
  const htmlArtifact = (artifactId: string, name: string): ArtifactReference => ({
    ...artifactWith(view({
      artifactId, name, mimeType: 'text/html', relativePath: `outputs/${name}`, size: 64,
      preview: { kind: 'html', schemaVersion: 'v1' },
      capabilities: { preview: true, download: true },
    })),
    artifactId,
    reference: `call-1::${artifactId}`,
    name,
    mimeType: 'text/html',
  });

  function sourceWithHtml(): ArtifactContentDataSource {
    return {
      loadPreview: vi.fn().mockResolvedValue({
        kind: 'text',
        content: '<html><body><button id="buy">加入购物车</button></body></html>',
      }),
      download: vi.fn().mockResolvedValue(new Blob(['x'])),
      inspectPreview: vi.fn(),
    } as unknown as ArtifactContentDataSource;
  }

  const bridge: WebElementPickerBridgeValue = {
    sessionId: 's-1',
    webElements: [],
    evaluateWebElement: () => ({ ok: true }),
    addWebElement: () => ({ ok: true }),
  };

  it('两标签 1440：header 标记多标签布局，选择元素/下载/切换器/关闭等动作全部在同 header 内可见不隐藏', async () => {
    const firstItem = browserItem(htmlArtifact('art-shop', 'shop.html'), { runId: 'run-1' });
    const secondItem = browserItem(htmlArtifact('art-slides', 'autumn-slides.html'), { runId: 'run-1' });
    const { container } = render(<WebElementPickerBridgeContext.Provider value={bridge}>
      <ArtifactViewerPane
        artifact={firstItem.artifact}
        runId="run-1"
        dataSource={sourceWithHtml()}
        cache={createArtifactPreviewCache()}
        refreshToken={0}
        viewState={DEFAULT_VIEWER_STATE}
        onViewStateChange={vi.fn()}
        onRefresh={vi.fn()}
        onBackToList={vi.fn()}
        recentGroups={[]}
        onSelectArtifact={vi.fn()}
        documentTabs={[firstItem, secondItem]}
        activeDocumentKey={firstItem.key}
        onActivateDocument={vi.fn()}
        onCloseDocument={vi.fn()}
        onCloseCurrentDocument={vi.fn()}
        canPreviousDocument
        canNextDocument
      />
    </WebElementPickerBridgeContext.Provider>);

    const header = container.querySelector('header');
    expect(header).not.toBeNull();
    expect(header).toHaveAttribute('data-multi-tab', 'true');
    const pickerEntry = await screen.findByRole('button', { name: '选择元素' });
    await waitFor(() => expect(pickerEntry).toBeEnabled());
    const expectedButtons = [
      screen.getByRole('button', { name: /已打开 2 个产物，打开切换器/ }),
      screen.getByRole('button', { name: '关闭当前产物' }),
      pickerEntry,
      screen.getByRole('button', { name: '刷新预览' }),
      screen.getByRole('button', { name: '复制产物名称 shop.html' }),
      screen.getByRole('button', { name: '下载文件 shop.html' }),
    ];
    expect(screen.getAllByRole('button', { name: '选择元素' })).toHaveLength(1);
    for (const button of expectedButtons) {
      expect(header?.contains(button)).toBe(true);
      expect(button).not.toHaveAttribute('hidden');
      expect(button).not.toHaveStyle({ display: 'none' });
    }

    // CSS 断言：仅桌面多标签启用 header/actions 换行与可收缩，单标签/390 不改变既有媒体查询。
    const css = readFileSync('src/features/artifacts/workspace/ArtifactViewerPane.module.css', 'utf8');
    expect(css).toMatch(/@media \(min-width: 641px\)[\s\S]*\.header\[data-multi-tab='true'\][\s\S]*flex-wrap:\s*wrap/u);
    expect(css).toMatch(/\.header\[data-multi-tab='true'\] \.actions\s*\{[\s\S]*?min-width:\s*0;[\s\S]*?max-width:\s*100%;[\s\S]*?flex-wrap:\s*wrap;/u);
  });

  it('单标签 1440：不启用多标签 header 布局标记，既有动作与入口保持', async () => {
    const firstItem = browserItem(htmlArtifact('art-only', 'shop.html'), { runId: 'run-1' });
    const { container } = render(<WebElementPickerBridgeContext.Provider value={bridge}>
      <ArtifactViewerPane
        artifact={firstItem.artifact}
        runId="run-1"
        dataSource={sourceWithHtml()}
        cache={createArtifactPreviewCache()}
        refreshToken={0}
        viewState={DEFAULT_VIEWER_STATE}
        onViewStateChange={vi.fn()}
        onRefresh={vi.fn()}
        onBackToList={vi.fn()}
        recentGroups={[]}
        onSelectArtifact={vi.fn()}
        documentTabs={[firstItem]}
        activeDocumentKey={firstItem.key}
      />
    </WebElementPickerBridgeContext.Provider>);

    const header = container.querySelector('header');
    expect(header).not.toHaveAttribute('data-multi-tab');
    const entry = await screen.findByRole('button', { name: '选择元素' });
    await waitFor(() => expect(entry).toBeEnabled());
    expect(screen.getByRole('button', { name: '下载文件 shop.html' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /已打开 .* 个产物/ })).not.toBeInTheDocument();
  });
});

describe('T-20261215-224 D4 工作区确认 dock 覆盖层接线', () => {
  it('Pane 的 picker dock 标记为 viewport-overlay 并聚焦可见主操作', async () => {
    const htmlArtifact: ArtifactReference = {
      ...artifactWith(view({
        artifactId: 'art-dock-overlay', name: 'shop.html', mimeType: 'text/html',
        relativePath: 'outputs/shop.html', size: 64,
        preview: { kind: 'html', schemaVersion: 'v1' },
        capabilities: { preview: true, download: true },
      })),
      artifactId: 'art-dock-overlay', reference: 'call-1::art-dock-overlay', name: 'shop.html', mimeType: 'text/html',
    };
    const item = browserItem(htmlArtifact, { runId: 'run-1' });
    const source = {
      loadPreview: vi.fn().mockResolvedValue({ kind: 'text', content: '<html><body><button id="buy">加入购物车</button></body></html>' }),
      download: vi.fn().mockResolvedValue(new Blob(['x'])),
      inspectPreview: vi.fn(),
    } as unknown as ArtifactContentDataSource;
    const overlayBridge: WebElementPickerBridgeValue = {
      sessionId: 's-1',
      webElements: [],
      evaluateWebElement: () => ({ ok: true }),
      addWebElement: () => ({ ok: true }),
    };
    const container = render(<WebElementPickerBridgeContext.Provider value={overlayBridge}>
      <ArtifactViewerPane
        artifact={item.artifact}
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
      />
    </WebElementPickerBridgeContext.Provider>).container;

    const entry = await screen.findByRole('button', { name: '选择元素' });
    await waitFor(() => expect(entry).toBeEnabled());
    const iframe = container.querySelector('iframe');
    expect(iframe).not.toBeNull();
    const postMessage = vi.fn();
    const target = { postMessage } as unknown as Window;
    Object.defineProperty(iframe!, 'contentWindow', { value: target, configurable: true });

    fireEvent.click(entry);
    await waitFor(() => expect(postMessage).toHaveBeenCalled());
    const start = postMessage.mock.calls
      .map(([value]) => value as Record<string, unknown>)
      .find((value) => value?.type === PICKER_MESSAGE_START);
    expect(start).toBeTruthy();
    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        data: {
          type: PICKER_MESSAGE_RESULT,
          nonce: String(start?.nonce),
          status: 'selected',
          element: {
            pageUrl: 'https://shop.example.com/autumn',
            pageTitle: '纸白咖啡',
            tagName: 'button',
            role: 'button',
            accessibleName: '加入购物车',
            selector: '#buy',
            text: '加入购物车',
            htmlExcerpt: '<button id="buy">加入购物车</button>',
            rect: { x: 10, y: 20, width: 96, height: 38 },
            capturedAt: 1_766_000_000_000,
          },
        },
        source: target,
      }));
    });

    const dock = await screen.findByTestId('web-element-picker-dock');
    expect(dock).toHaveAttribute('data-dock-placement', 'viewport-overlay');
    expect(screen.getByRole('button', { name: '加入对话' })).toHaveFocus();
  });
});
