import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
import paneCss from './ArtifactViewerPane.module.css?raw';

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

    const card = await screen.findByTestId('download-card');
    expect(card).toHaveAttribute('data-oversize', 'true');
    expect(card).toHaveTextContent('文件超过预览上限 32.0 MB，未加载预览。下载后可本地查看。');
    expect(card).toHaveTextContent('33.0 MB');
    expect(card).toHaveTextContent('32.0 MB');
    expect(screen.getByRole('button', { name: '下载文件 oversize.mp3' })).toBeInTheDocument();
    // R8：下载卡内不重复渲染返回入口，仅标题栏“全部产物”返回。
    expect(within(card).queryByRole('button', { name: /返回/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全部产物' })).toBeInTheDocument();
    expect(screen.queryByText(/此格式暂不支持预览/)).not.toBeInTheDocument();
    expect(screen.queryByText(/预览服务暂时不可用/)).not.toBeInTheDocument();

    await waitFor(() => expect(source.loadPreview).not.toHaveBeenCalled());
    expect(source.inspectPreview).not.toHaveBeenCalled();
    expect(source.loadPreviewConditional).not.toHaveBeenCalled();
  });

  it('T-166：无 previewUnavailable 的旧数据保持“格式不支持”并可下载', () => {
    renderPane(artifactWith(view()));
    expect(screen.getByText(/这个文件的格式无法在线预览/)).toBeInTheDocument();
    expect(screen.queryByTestId('download-card')).not.toHaveAttribute('data-oversize', 'true');
    expect(screen.getByRole('button', { name: '下载文件 oversize.mp3' })).toBeInTheDocument();
  });

  it('T-166：非法 previewUnavailable 不触发超限版式', () => {
    const source = dataSource();
    renderPane(artifactWith(view({
      previewUnavailable: { reason: 'OVERSIZE', size: 34603018, limit: Number.NaN } as never,
    })), source);
    expect(screen.getByText(/这个文件的格式无法在线预览/)).toBeInTheDocument();
    expect(screen.queryByTestId('download-card')).not.toHaveAttribute('data-oversize', 'true');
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
    const toolbar = screen.getByRole('toolbar', { name: '查看器工具栏' });
    const headerButtons = [
      screen.getByRole('button', { name: /已打开 2 个产物，打开切换器/ }),
      screen.getByRole('button', { name: '关闭当前产物' }),
    ];
    const toolbarButtons = [
      pickerEntry,
      screen.getByRole('button', { name: '刷新预览' }),
      screen.getByRole('button', { name: '复制链接' }),
      screen.getByRole('button', { name: '下载文件 shop.html' }),
    ];
    expect(screen.getAllByRole('button', { name: '选择元素' })).toHaveLength(1);
    for (const button of headerButtons) {
      expect(header?.contains(button)).toBe(true);
      expect(button).not.toHaveAttribute('hidden');
      expect(button).not.toHaveStyle({ display: 'none' });
    }
    for (const button of toolbarButtons) {
      expect(toolbar.contains(button)).toBe(true);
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

describe('T-267 Pane 方向 A 工具栏集成', () => {
  it('工具栏承载复制链接/刷新/下载并写状态行；离线禁用下载且保留刷新', async () => {
    const user = userEvent.setup();
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      const onRefresh = vi.fn();
      const source = {
        loadPreview: vi.fn().mockResolvedValue({ kind: 'text', content: '# pane 标题' }),
        download: vi.fn().mockResolvedValue(new Blob(['x'])),
      } as unknown as ArtifactContentDataSource;
      render(<ArtifactViewerPane
        artifact={artifactWith(view({
          artifactId: 'art-pane', reference: 'call-1::art-pane', name: 'pane.md', mimeType: 'text/markdown', size: 64,
          access: { state: 'AVAILABLE', missingReason: null, missingMessage: null },
          preview: { kind: 'markdown', schemaVersion: 'v1' },
          capabilities: { preview: true, download: true },
        }))}
        runId="run-1"
        dataSource={source}
        cache={createArtifactPreviewCache()}
        refreshToken={0}
        viewState={DEFAULT_VIEWER_STATE}
        onViewStateChange={vi.fn()}
        onRefresh={onRefresh}
        onBackToList={vi.fn()}
        recentGroups={[]}
        onSelectArtifact={vi.fn()}
      />);
      await screen.findByRole('heading', { name: 'pane 标题' });
      const toolbar = screen.getByRole('toolbar', { name: '查看器工具栏' });
      expect(within(toolbar).getByRole('button', { name: '复制链接' })).toBeInTheDocument();
      expect(within(toolbar).getByRole('button', { name: '刷新预览' })).toBeInTheDocument();
      expect(within(toolbar).getAllByRole('button', { name: /下载/ })).toHaveLength(1);

      await user.click(within(toolbar).getByRole('button', { name: '复制链接' }));
      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
      expect(String(writeText.mock.calls[0][0])).toContain('artifactId=art-pane');
      expect(screen.getByTestId('viewer-status')).toHaveTextContent('已复制产物链接');

      await user.click(within(toolbar).getByRole('button', { name: '刷新预览' }));
      expect(onRefresh).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('viewer-status')).toHaveTextContent('已刷新预览');

      act(() => { window.dispatchEvent(new Event('offline')); });
      expect(await screen.findByRole('alert')).toHaveTextContent('当前离线');
      expect(screen.getByRole('button', { name: '下载文件 pane.md' })).toBeDisabled();
      expect(screen.getByRole('button', { name: '刷新预览' })).toBeEnabled();
      expect(screen.getByRole('button', { name: '复制链接' })).toBeInTheDocument();
    } finally {
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
      else delete (navigator as unknown as Record<string, unknown>).clipboard;
    }
  });
});

describe('T-20261217-314 R2/R7 查看器高度约束与标题焦点样式契约', () => {
  it('壳层填满宿主文档区（height:100% + flex），仅内容区内部滚动', () => {
    expect(paneCss).toMatch(/\.shell \{[^}]*height:\s*100%;[^}]*display:\s*flex;[^}]*flex-direction:\s*column;[^}]*overflow:\s*hidden;/s);
    expect(paneCss).toMatch(/\.shell \{[^}]*flex:\s*1 1 auto;/s);
    expect(paneCss).toMatch(/\.previewArea \{[^}]*min-height:\s*220px;[^}]*flex:\s*1;[^}]*overflow:\s*auto;/s);
  });

  it('非交互文档标题 focus 不显示焦点环；可操作控件仍保留 token 焦点环', () => {
    expect(paneCss).toMatch(/\.name:focus \{ outline:\s*none; \}/);
    expect(paneCss).not.toMatch(/\.name:focus-visible \{/);
    expect(paneCss).toMatch(/\.backButton:focus-visible \{ outline:\s*none; box-shadow:\s*var\(--focus-shadow,/);
    expect(paneCss).toMatch(/\.actions > button:focus-visible \{ outline:\s*none; box-shadow:\s*var\(--focus-shadow,/);
  });
});

describe('T-20261217-321 D2 预览滚动区可键盘聚焦', () => {
  it('滚动区为可聚焦 region（tabIndex=0 + 可访问名称），可接收键盘焦点', async () => {
    renderPane(artifactWith(view()));
    const root = await screen.findByTestId('artifact-reader-scroll-root');
    expect(root).toHaveAttribute('role', 'region');
    expect(root).toHaveAttribute('aria-label', '产物预览内容');
    expect(root).toHaveAttribute('tabindex', '0');
    root.focus();
    expect(root).toHaveFocus();
  });

  it('CSS 契约：previewArea 保留内部滚动并定义可见焦点环', () => {
    expect(paneCss).toMatch(/\.previewArea \{[^}]*overflow:\s*auto;/s);
    expect(paneCss).toMatch(/\.previewArea:focus-visible \{ outline:\s*none; box-shadow:\s*var\(--focus-shadow-inset,/);
  });
});
