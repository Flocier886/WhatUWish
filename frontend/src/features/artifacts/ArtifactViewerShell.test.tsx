import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ArtifactReference } from '@/domain/runtime/types';
import { CodeCommentWorkspaceContext, type CodeCommentWorkspaceValue } from '@/features/prompt-contexts/codeCommentBridge';
import { WebElementPickerBridgeContext, type WebElementPickerBridgeValue } from '@/features/web-element-picker/pickerComposerBridge';
import { PICKER_REASON_SOURCE } from '@/features/web-element-picker/pickerAvailability';
import { WEB_ELEMENT_PICKER_BOOTSTRAP_MARKER } from '@/features/web-element-picker/bootstrapScript';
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
  return { ...base, view: value } as ArtifactReference;
}

function source(overrides: Partial<ArtifactContentDataSource> = {}): ArtifactContentDataSource {
  return {
    loadPreview: vi.fn().mockResolvedValue({ kind: 'text', content: '# 正文标题' }),
    download: vi.fn().mockResolvedValue(new Blob(['file'])),
    ...overrides,
  };
}

describe('ArtifactViewerShell', () => {
  it('AVAILABLE 可预览时用统一 renderer，并按类型显示 Markdown 身份', async () => {
    render(<ArtifactViewerShell artifact={artifactWith(view({ primary: true }))} runId="run-1" dataSource={source()} />);
    expect(await screen.findByRole('heading', { name: '正文标题' })).toBeInTheDocument();
    expect(screen.getByText('Markdown · 1.0 KB')).toBeInTheDocument();
    expect(screen.queryByText('主产物')).not.toBeInTheDocument();
    expect(screen.queryByText('主交付')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '下载文件 report.md' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /放大阅读/ })).not.toBeInTheDocument();
  });

  it('文本类可切“预览/源码”，源码复用同一内容 API', async () => {
    const dataSource = source({ loadPreview: vi.fn().mockResolvedValue({ kind: 'text', content: '# 正文标题\n\n表格 | A' }) });
    render(<ArtifactViewerShell artifact={artifactWith(view())} runId="run-1" dataSource={dataSource} />);
    expect(await screen.findByRole('heading', { name: '正文标题' })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: '源码' }));
    expect(screen.getByTestId('artifact-source')).toHaveTextContent('# 正文标题');
    expect(screen.getByText(/当前格式的源码模式暂不支持代码行评论/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '正文标题' })).not.toBeInTheDocument();
    expect(dataSource.loadPreview).toHaveBeenCalledTimes(1);
    await userEvent.setup().click(screen.getByRole('button', { name: '预览' }));
    expect(await screen.findByRole('heading', { name: '正文标题' })).toBeInTheDocument();
  });

  it('P1-2 code 产物源码模式通过 ArtifactPreviewContent 复用可评论代码查看器（带 relativePath）', async () => {
    const workspace: CodeCommentWorkspaceValue = {
      comments: [],
      addComment: vi.fn(),
      updateComment: vi.fn(),
      removeComment: vi.fn(),
      setInComposer: vi.fn(),
    };
    const dataSource = source({
      loadPreview: vi.fn().mockResolvedValue({ kind: 'text', content: 'const a = 1;\nconst b = 2;' }),
    });
    const { container } = render(<CodeCommentWorkspaceContext.Provider value={workspace}>
      <ArtifactViewerShell
        artifact={artifactWith(view({
          name: 'demo.ts', mimeType: 'text/typescript', relativePath: 'outputs/demo.ts',
          preview: { kind: 'code', schemaVersion: 'v1' },
        }))}
        runId="run-1"
        dataSource={dataSource}
      />
    </CodeCommentWorkspaceContext.Provider>);
    expect(await screen.findByTestId('code-renderer', {}, { timeout: 5000 })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: '源码' }));
    expect(screen.queryByTestId('artifact-source')).not.toBeInTheDocument();
    expect(await screen.findByTestId('code-renderer')).toBeInTheDocument();
    const handle = container.querySelector('[data-line-handle="1"]');
    expect(handle).not.toBeNull();
    fireEvent.mouseDown(handle!);
    fireEvent.mouseUp(window);
    fireEvent.click(await screen.findByRole('button', { name: '添加评论，第 1 行' }));
    expect(await screen.findByPlaceholderText('写下这里要怎么改')).toHaveFocus();
  });

  it('图片/PDF/DOCX 二进制不显示源码按钮', () => {
    render(<ArtifactViewerShell artifact={artifactWith(view({
      preview: { kind: 'pdf', schemaVersion: 'v1' },
    }))} runId="run-1" dataSource={source({ loadPreview: vi.fn().mockResolvedValue({ kind: 'binary', blob: new Blob(['x']) }) })} />);
    expect(screen.queryByRole('button', { name: '源码' })).not.toBeInTheDocument();
  });

  it('AVAILABLE 但没有 preview 时说明格式不支持，不显示错误', () => {
    render(<ArtifactViewerShell artifact={artifactWith(view({ preview: null, capabilities: { preview: false, download: true } }))} runId="run-1" dataSource={source()} />);
    const card = screen.getByTestId('download-card');
    expect(card).toHaveTextContent('这个文件的格式无法在线预览。下载到本地后可查看内容。');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '下载文件 report.md' })).toBeInTheDocument();
    expect(screen.getByRole('toolbar', { name: '查看器工具栏' })).toBeInTheDocument();
  });

  it('T-166：previewUnavailable=OVERSIZE 显示大小/上限/下载，且不发预览请求', async () => {
    const loadPreview = vi.fn();
    const dataSource = source({ loadPreview });
    render(<ArtifactViewerShell
      artifact={artifactWith(view({
        size: 34603018,
        preview: null,
        capabilities: { preview: false, download: true },
        previewUnavailable: { reason: 'OVERSIZE', size: 34603018, limit: 33554432 },
      }))}
      runId="run-1"
      dataSource={dataSource}
      onBackToList={() => undefined}
    />);

    const card = screen.getByTestId('download-card');
    expect(card).toHaveAttribute('data-oversize', 'true');
    expect(card).toHaveTextContent('文件超过预览上限 32.0 MB，未加载预览。下载后可本地查看。');
    expect(card).toHaveTextContent('33.0 MB');
    expect(card).toHaveTextContent('32.0 MB');
    expect(screen.getByRole('button', { name: '下载文件 report.md' })).toBeInTheDocument();
    // T-20261217-314 R8：下载卡内不再重复返回；仅保留标题栏返回入口。
    expect(within(card).queryByRole('button', { name: /返回/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '返回全部产物' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全部产物' })).toBeInTheDocument();
    expect(screen.queryByText(/此格式暂不支持预览/)).not.toBeInTheDocument();
    expect(screen.queryByText(/预览服务暂时不可用/)).not.toBeInTheDocument();
    expect(loadPreview).not.toHaveBeenCalled();
  });

  it('T-166：非法 previewUnavailable 回退到既有“格式不支持”文案', () => {
    render(<ArtifactViewerShell
      artifact={artifactWith(view({
        preview: null,
        capabilities: { preview: false, download: true },
        previewUnavailable: { reason: 'OVERSIZE', size: 0, limit: 33554432 } as never,
      }))}
      runId="run-1"
      dataSource={source()}
    />);
    expect(screen.getByText(/这个文件的格式无法在线预览/)).toBeInTheDocument();
    expect(screen.queryByTestId('download-card')).not.toHaveAttribute('data-oversize', 'true');
  });

  it('UNAVAILABLE 显示原因、重试与允许的下载', () => {
    render(<ArtifactViewerShell artifact={artifactWith(view({
      access: { state: 'UNAVAILABLE', missingReason: 'STORAGE_UNAVAILABLE', missingMessage: '产物暂时无法读取，请稍后重试' },
    }))} runId="run-1" dataSource={source()} />);
    expect(screen.getByRole('alert')).toHaveTextContent('产物暂时无法读取，请稍后重试');
    expect(screen.getByRole('button', { name: /重试/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '下载文件 report.md' })).toBeInTheDocument();
  });

  it('FORBIDDEN 只显示原因，不提供无效重试或下载', () => {
    render(<ArtifactViewerShell artifact={artifactWith(view({
      access: { state: 'FORBIDDEN', missingReason: 'ACCESS_DENIED', missingMessage: null },
    }))} runId="run-1" dataSource={source()} />);
    expect(screen.getByRole('alert')).toHaveTextContent('没有权限查看这个文件');
    expect(screen.queryByRole('toolbar', { name: '查看器工具栏' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /重试/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /下载文件/ })).not.toBeInTheDocument();
  });

  it('NOT_FOUND + DELETED 显示已删除且不提供下载', () => {
    render(<ArtifactViewerShell artifact={artifactWith(view({
      access: { state: 'NOT_FOUND', missingReason: 'DELETED', missingMessage: null },
    }))} runId="run-1" dataSource={source()} />);
    expect(screen.getByRole('alert')).toHaveTextContent('这个文件已不存在');
    expect(screen.getByRole('alert')).toHaveTextContent('它可能已被删除，或本次运行没有保留这个文件。');
    expect(screen.queryByRole('toolbar', { name: '查看器工具栏' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /下载文件/ })).not.toBeInTheDocument();
  });

  it('下载失败保持查看器并给出可重试文案', async () => {
    const download = vi.fn().mockRejectedValue(new Error('boom'));
    render(<ArtifactViewerShell artifact={artifactWith(view())} runId="run-1" dataSource={source({ download })} />);
    await userEvent.setup().click(screen.getByRole('button', { name: '下载文件 report.md' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('下载失败，未开始保存。请检查网络连接后重试。');
    expect(screen.getByTestId('artifact-viewer-shell')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重试下载 report.md' })).toBeEnabled();
  });

  it('standalone 保留 viewer 标题；embedded 时由外层 host 提供唯一标题', () => {
    const { rerender } = render(<ArtifactViewerShell artifact={artifactWith(view())} runId="run-1" dataSource={source()} />);
    expect(screen.getByRole('heading', { name: 'report.md' })).toBeInTheDocument();
    rerender(<ArtifactViewerShell artifact={artifactWith(view())} runId="run-1" dataSource={source()} embedded />);
    expect(screen.queryByRole('heading', { name: 'report.md' })).not.toBeInTheDocument();
  });

  it('详情把已知工具机器标识翻成人话，不显示内部标识', async () => {
    render(<ArtifactViewerShell artifact={artifactWith(view({
      provenance: {
        sourceType: 'tool_output', sourceName: 'deep_search_tool',
        toolInvocationId: 'tool-1', toolCallId: 'call-1', stepNo: 2, stage: 'report',
      },
    }))} runId="run-1" dataSource={source()} />);
    await userEvent.setup().click(screen.getByText('详情'));
    expect(screen.getByText('深度研究')).toBeInTheDocument();
    expect(screen.getByText('工具产出')).toBeInTheDocument();
    for (const raw of ['deep_search_tool', 'tool_output']) {
      expect(screen.queryByText(raw)).not.toBeInTheDocument();
      expect(document.body.textContent).not.toContain(raw);
    }
  });

  it('详情映射工作区/代码执行来源，仍不暴露 runId', async () => {
    render(<ArtifactViewerShell artifact={artifactWith(view({
      provenance: {
        sourceType: 'code_execution', sourceName: 'workspace_register',
        toolInvocationId: 'tool-1', toolCallId: 'call-1', stepNo: 2, stage: 'report',
      },
    }))} runId="run-1" dataSource={source()} />);
    await userEvent.setup().click(screen.getByText('详情'));
    expect(screen.getByText('工作区文件')).toBeInTheDocument();
    expect(screen.getByText('代码执行')).toBeInTheDocument();
    for (const raw of ['workspace_register', 'code_execution', 'run-1']) {
      expect(document.body.textContent).not.toContain(raw);
    }
  });

  it('详情对未知机器标识回退人话，未知来源类型整行省略', async () => {
    render(<ArtifactViewerShell artifact={artifactWith(view({
      provenance: {
        sourceType: 'mystery_type', sourceName: 'mystery_tool',
        toolInvocationId: 'tool-1', toolCallId: 'call-1', stepNo: 2, stage: 'report',
      },
    }))} runId="run-1" dataSource={source()} />);
    await userEvent.setup().click(screen.getByText('详情'));
    expect(screen.getByText('来源')).toBeInTheDocument();
    expect(screen.getByText('本会话产物')).toBeInTheDocument();
    expect(screen.queryByText('来源类型')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain('mystery_tool');
    expect(document.body.textContent).not.toContain('mystery_type');
  });

  it('详情只显示人话来源/类型/访问态，不暴露 runId、工具调用 ID 或相对路径', async () => {
    const artifact = { ...artifactWith(view()), storageKey: 'private/key', storageRef: '/private/file' } as ArtifactReference;
    render(<ArtifactViewerShell artifact={artifact} runId="run-1" dataSource={source()} />);
    await userEvent.setup().click(screen.getByText('详情'));
    expect(screen.getByText('来源')).toBeInTheDocument();
    expect(screen.getByText('文件类型')).toBeInTheDocument();
    expect(screen.getByText('访问状态')).toBeInTheDocument();
    expect(screen.queryByText('技术信息')).not.toBeInTheDocument();
    expect(screen.queryByText('outputs/report.md')).not.toBeInTheDocument();
    expect(screen.queryByText('run-1')).not.toBeInTheDocument();
    expect(screen.queryByText('tool-1')).not.toBeInTheDocument();
    expect(screen.queryByText('call-1')).not.toBeInTheDocument();
    expect(screen.queryByText(/private\/key|private\/file/)).not.toBeInTheDocument();
  });

  it('T-198 HTML 预览 header action slot 显示唯一“选择元素”，iframe 仍无同源权限并注入 bootstrap', async () => {
    const bridge: WebElementPickerBridgeValue = {
      sessionId: 's-1',
      webElements: [],
      evaluateWebElement: () => ({ ok: true }),
      addWebElement: () => ({ ok: true }),
    };
    const htmlView = view({
      name: 'index.html',
      mimeType: 'text/html',
      preview: { kind: 'html', schemaVersion: 'v1' },
      capabilities: { preview: true, download: true },
    });
    const htmlSource = source({
      loadPreview: vi.fn().mockResolvedValue({
        kind: 'text',
        content: '<!doctype html><html><body><button id="buy">加入购物车</button></body></html>',
      }),
    });
    const { container } = render(<WebElementPickerBridgeContext.Provider value={bridge}>
      <ArtifactViewerShell artifact={artifactWith(htmlView)} runId="run-1" dataSource={htmlSource} />
    </WebElementPickerBridgeContext.Provider>);

    const entry = await screen.findByRole('button', { name: '选择元素' });
    await waitFor(() => expect(entry).toBeEnabled());
    expect(screen.getAllByRole('button', { name: '选择元素' })).toHaveLength(1);
    const iframe = container.querySelector('iframe');
    expect(iframe).not.toBeNull();
    expect(iframe).toHaveAttribute('sandbox', 'allow-scripts');
    expect(iframe?.getAttribute('srcdoc')).toContain(WEB_ELEMENT_PICKER_BOOTSTRAP_MARKER);
    expect(iframe?.getAttribute('srcdoc')).toContain('cute-picker:start');
    // 入口位于 header actions，而非叠在 iframe/preview 上的第二个按钮。
    expect(entry.closest('[role="toolbar"]')).not.toBeNull();
  });

  it('T-198 切到源码后隐藏“选择元素”并显示源码模式原因', async () => {
    const bridge: WebElementPickerBridgeValue = {
      sessionId: 's-1',
      webElements: [],
      evaluateWebElement: () => ({ ok: true }),
      addWebElement: () => ({ ok: true }),
    };
    const htmlView = view({
      name: 'index.html',
      mimeType: 'text/html',
      preview: { kind: 'html', schemaVersion: 'v1' },
      capabilities: { preview: true, download: true },
    });
    const htmlSource = source({
      loadPreview: vi.fn().mockResolvedValue({ kind: 'text', content: '<html><body><p>hi</p></body></html>' }),
    });
    render(<WebElementPickerBridgeContext.Provider value={bridge}>
      <ArtifactViewerShell artifact={artifactWith(htmlView)} runId="run-1" dataSource={htmlSource} />
    </WebElementPickerBridgeContext.Provider>);
    const entry = await screen.findByRole('button', { name: '选择元素' });
    await waitFor(() => expect(entry).toBeEnabled());

    await userEvent.setup().click(screen.getByRole('button', { name: '源码' }));
    expect(screen.queryByRole('button', { name: '选择元素' })).not.toBeInTheDocument();
    expect(screen.getByTestId('web-element-picker-reason')).toHaveTextContent(PICKER_REASON_SOURCE);
    expect(screen.getByTestId('artifact-source')).toBeInTheDocument();
  });

  it('T-198 非 HTML（Markdown）预览不显示“选择元素”入口', async () => {
    const bridge: WebElementPickerBridgeValue = {
      sessionId: 's-1',
      webElements: [],
      evaluateWebElement: () => ({ ok: true }),
      addWebElement: () => ({ ok: true }),
    };
    render(<WebElementPickerBridgeContext.Provider value={bridge}>
      <ArtifactViewerShell artifact={artifactWith(view())} runId="run-1" dataSource={source()} />
    </WebElementPickerBridgeContext.Provider>);
    expect(await screen.findByRole('heading', { name: '正文标题' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '选择元素' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('web-element-picker-reason')).not.toBeInTheDocument();
  });

});
