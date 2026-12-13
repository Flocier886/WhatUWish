import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ImageArtifactRenderer } from './ImageArtifactRenderer';
import { JsonArtifactRenderer } from './JsonArtifactRenderer';
import { CodeArtifactRenderer } from './CodeArtifactRenderer';
import { MediaArtifactRenderer } from './MediaArtifactRenderer';
import { SvgArtifactRenderer } from './SvgArtifactRenderer';
import { Model3dArtifactRenderer } from './Model3dArtifactRenderer';
import { ArtifactRendererErrorBoundary } from './ArtifactRendererErrorBoundary';

vi.mock('@/features/genui/GenUiModel3D', () => ({
  default: () => <div data-testid="genui-model3d" />,
}));

const scrollRootRef = createRef<HTMLDivElement>();

/** userEvent.setup() 会安装自己的 clipboard stub；要在它之后替换成可断言的 spy。 */
function installClipboard(): ReturnType<typeof vi.fn> {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
  return writeText;
}

describe('SVG renderer', () => {
  it('以 img 渲染，不直出 HTML', () => {
    const { container } = render(<SvgArtifactRenderer
      preview={{ kind: 'text', content: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' }}
      scrollRootRef={scrollRootRef}
      fileName="chart.svg"
      zoom={2}
    />);
    const image = screen.getByRole('img', { name: /chart\.svg/ });
    expect(image.tagName).toBe('IMG');
    expect(image).toHaveStyle({ width: '200%' });
    expect(container.querySelector('script')).toBeNull();
    expect(container.innerHTML).not.toContain('<script>');
  });
});

describe('JSON renderer', () => {
  it('树形展开/折叠与复制', async () => {
    const user = userEvent.setup();
    const writeText = installClipboard();
    const onTogglePath = vi.fn();
    render(<JsonArtifactRenderer
      preview={{ kind: 'text', content: JSON.stringify({ name: '报告', items: [1, 2] }) }}
      scrollRootRef={scrollRootRef}
      expandedPaths={['$', '$.items']}
      onTogglePath={onTogglePath}
    />);
    expect(screen.getByText('"报告"')).toBeInTheDocument();
    expect(screen.getAllByText('1').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: '折叠 $.items' }));
    expect(onTogglePath).toHaveBeenCalledWith('$.items');
    await user.click(screen.getByRole('button', { name: /复制/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(await screen.findByText('已复制')).toBeInTheDocument();
  });
});

describe('Code renderer', () => {
  it('行号、换行开关、复制与语言标签', async () => {
    const user = userEvent.setup();
    const writeText = installClipboard();
    const onWrapChange = vi.fn();
    render(<CodeArtifactRenderer
      preview={{ kind: 'text', content: 'const answer = 42; // 注释\nconsole.log(answer);' }}
      scrollRootRef={scrollRootRef}
      descriptor={{ kind: 'code', schemaVersion: 'v1', params: { language: 'ts' } }}
      wrap={false}
      onWrapChange={onWrapChange}
    />);
    expect(screen.getByText('ts')).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('const')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /自动换行/ }));
    expect(onWrapChange).toHaveBeenCalledWith(true);
    await user.click(screen.getByRole('button', { name: /复制/ }));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('const answer'));
  });
});

describe('Media renderer', () => {
  it('原生视频控件；解码失败给出重试与下载', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const onDownload = vi.fn();
    const { container } = render(<MediaArtifactRenderer
      preview={{ kind: 'binary', objectUrl: 'blob:video' }}
      scrollRootRef={scrollRootRef}
      descriptor={{ kind: 'video', schemaVersion: 'v1' }}
      onRetry={onRetry}
      onDownload={onDownload}
    />);
    const video = container.querySelector('video');
    expect(video).not.toBeNull();
    fireEvent.error(video!);
    expect(await screen.findByRole('alert')).toHaveTextContent('媒体无法播放');
    await user.click(screen.getByRole('button', { name: /重试/ }));
    expect(onRetry).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '下载' }));
    expect(onDownload).toHaveBeenCalled();
  });
});

describe('Image renderer', () => {
  it('文件名 alt、缩放与透明底容器', () => {
    const { container } = render(<ImageArtifactRenderer
      preview={{ kind: 'binary', objectUrl: 'blob:image' }}
      scrollRootRef={scrollRootRef}
      fileName="价格带.png"
      zoom={1.5}
    />);
    expect(screen.getByRole('img', { name: /价格带\.png/ })).toHaveStyle({ width: '150%' });
    expect(container.querySelector('figure')).not.toBeNull();
  });
});

describe('Model3D renderer', () => {
  it('懒加载复用 GenUiModel3D', async () => {
    render(<Model3dArtifactRenderer
      preview={{ kind: 'binary', objectUrl: 'blob:model' }}
      scrollRootRef={scrollRootRef}
      descriptor={{ kind: 'model3d', schemaVersion: 'v1' }}
    />);
    expect(await screen.findByTestId('genui-model3d')).toBeInTheDocument();
  });
});

describe('T-20261213-139d 非 PDF renderer 收到 pdf-range', () => {
  const rangePreview = {
    kind: 'pdf-range' as const,
    totalSize: 5 * 1024 * 1024,
    loadRange: vi.fn(),
  };

  it('图片 renderer 视为不可渲染，不崩溃也不暴露地址', () => {
    const { container } = render(<ImageArtifactRenderer
      preview={rangePreview}
      scrollRootRef={scrollRootRef}
      fileName="big.pdf"
    />);
    expect(container).toBeEmptyDOMElement();
    expect(container.innerHTML).not.toContain('blob:');
  });

  it('媒体 renderer 显示未就绪状态而不是白屏', () => {
    render(<MediaArtifactRenderer
      preview={rangePreview}
      scrollRootRef={scrollRootRef}
      descriptor={{ kind: 'video', schemaVersion: 'v1' }}
    />);
    expect(screen.getByRole('status')).toHaveTextContent('媒体内容尚未就绪');
  });
});

describe('ArtifactRendererErrorBoundary', () => {
  function Broken(): ReactElement {
    throw new Error('render failed');
  }

  it('renderer 抛错时给重试/下载出口而不是白屏', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const onDownload = vi.fn();
    render(<ArtifactRendererErrorBoundary resetKey="a:1" onRetry={onRetry} onDownload={onDownload}>
      <Broken />
    </ArtifactRendererErrorBoundary>);
    expect(screen.getByRole('alert')).toHaveTextContent('预览渲染失败');
    await user.click(screen.getByRole('button', { name: /重试/ }));
    expect(onRetry).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /下载文件/ }));
    expect(onDownload).toHaveBeenCalled();
    consoleError.mockRestore();
  });
});
