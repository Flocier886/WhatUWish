import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { artifactDeepLink } from './deepLink';
import { toolbarDownloadCopy } from './downloadLabels';
import {
  ToolbarIconButton, ViewerModeToggle, ViewerPageGroup, ViewerStatusLine, ViewerToolbar, ViewerZoomGroup,
} from './ViewerToolbar';
import toolbarCss from './ViewerToolbar.module.css?raw';
import statesCss from './ViewerStates.module.css?raw';

describe('ViewerToolbar 方向 A', () => {
  it('无上下文且无动作时不渲染空工具栏', () => {
    const { container } = render(<ViewerToolbar />);
    expect(container).toBeEmptyDOMElement();
  });

  it('渲染唯一 role=toolbar 与左右两组，动作文案/禁用/反馈符合能力表', async () => {
    const user = userEvent.setup();
    const onCopyLink = vi.fn();
    const onRefresh = vi.fn();
    const onDownload = vi.fn();
    const { rerender } = render(<ViewerToolbar
      context={<span>上下文控件</span>}
      showCopyLink
      onCopyLink={onCopyLink}
      showRefresh
      onRefresh={onRefresh}
      showDownload
      downloadName="report.pdf"
      onDownload={onDownload}
    />);

    const toolbar = screen.getByRole('toolbar', { name: '查看器工具栏' });
    expect(toolbar).toHaveAttribute('data-testid', 'viewer-toolbar');
    expect(screen.getByRole('group', { name: '渲染器控件' })).toHaveTextContent('上下文控件');
    expect(screen.getByRole('group', { name: '文件操作' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /下载/ })).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: '复制链接' }));
    await user.click(screen.getByRole('button', { name: '刷新预览' }));
    await user.click(screen.getByRole('button', { name: '下载文件 report.pdf' }));
    expect(onCopyLink).toHaveBeenCalledTimes(1);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(onDownload).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: '下载文件 report.pdf' })).toHaveTextContent('下载');

    rerender(<ViewerToolbar showDownload downloadName="report.pdf" downloadState="LOADING" onDownload={onDownload} />);
    const loading = screen.getByRole('button', { name: '下载中… report.pdf' });
    expect(loading).toBeDisabled();
    expect(loading).toHaveAttribute('aria-busy', 'true');
    expect(loading).toHaveTextContent('下载中…');

    rerender(<ViewerToolbar showDownload downloadName="report.pdf" downloadState="ERROR" onDownload={onDownload} />);
    const retry = screen.getByRole('button', { name: '重试下载 report.pdf' });
    expect(retry).toBeEnabled();
    expect(retry).toHaveTextContent('重试');

    rerender(<ViewerToolbar showRefresh showDownload offline downloadName="report.pdf" onRefresh={onRefresh} />);
    expect(screen.getByRole('button', { name: '下载文件 report.pdf' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '刷新预览' })).toBeEnabled();
  });

  it('刷新中禁用且 aria-busy，复制反馈保持按钮可识别名', () => {
    render(<ViewerToolbar showRefresh refreshing showCopyLink copied />);
    const refresh = screen.getByRole('button', { name: '刷新预览' });
    expect(refresh).toBeDisabled();
    expect(refresh).toHaveAttribute('aria-busy', 'true');
    expect(refresh).toHaveAttribute('title', '正在加载预览');
    expect(screen.getByRole('button', { name: '复制链接' })).toBeInTheDocument();
  });

  it('状态行是 role=status aria-live=polite，空消息仍保留节点', () => {
    const { rerender } = render(<ViewerStatusLine message="已刷新预览" />);
    const status = screen.getByTestId('viewer-status');
    expect(status).toHaveAttribute('role', 'status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status).toHaveTextContent('已刷新预览');
    rerender(<ViewerStatusLine message="" />);
    expect(screen.getByTestId('viewer-status')).toHaveTextContent('');
  });
});

describe('ViewerToolbar 控件组', () => {
  it('预览/源码分段按钮反映 aria-pressed 并回传模式', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ViewerModeToggle mode="preview" onChange={onChange} />);
    expect(screen.getByRole('group', { name: '查看方式' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '预览' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '源码' })).toHaveAttribute('aria-pressed', 'false');
    await user.click(screen.getByRole('button', { name: '源码' }));
    expect(onChange).toHaveBeenCalledWith('source');
  });

  it('翻页组支持上下页边界、Enter 与失焦提交', () => {
    const onCommit = vi.fn();
    const onPrev = vi.fn();
    const onNext = vi.fn();
    const { rerender } = render(<ViewerPageGroup
      pageInput="1"
      total={5}
      inputType="number"
      min={1}
      max={5}
      totalTestId="page-total"
      prevDisabled
      onPageInputChange={vi.fn()}
      onCommit={onCommit}
      onPrev={onPrev}
      onNext={onNext}
    />);
    const input = screen.getByRole('spinbutton', { name: '页码' });
    expect(input).toHaveValue(1);
    expect(input).toHaveAttribute('min', '1');
    expect(input).toHaveAttribute('max', '5');
    expect(screen.getByTestId('page-total')).toHaveTextContent('/ 5');
    expect(screen.getByRole('button', { name: '上一页' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '下一页' })).toBeEnabled();
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenNthCalledWith(1, 'enter');
    expect(onCommit).toHaveBeenNthCalledWith(2, 'blur');

    rerender(<ViewerPageGroup
      pageInput="5"
      total={5}
      totalTestId="page-total"
      nextDisabled
      onPageInputChange={vi.fn()}
      onCommit={onCommit}
      onPrev={onPrev}
      onNext={onNext}
    />);
    expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '上一页' }));
    expect(onPrev).toHaveBeenCalledTimes(1);
  });

  it('缩放组显示百分比、边界禁用、适宽 pressed 与测试标识', async () => {
    const user = userEvent.setup();
    const onZoomIn = vi.fn();
    const onZoomOut = vi.fn();
    const onToggle = vi.fn();
    render(<ViewerZoomGroup
      zoomPercent={100}
      canZoomOut={false}
      canZoomIn={false}
      zoomTestId="pdf-zoom"
      fit={{ label: '适应宽度', pressed: true, iconOnly: true, onToggle }}
      onZoomIn={onZoomIn}
      onZoomOut={onZoomOut}
    />);
    expect(screen.getByTestId('pdf-zoom')).toHaveTextContent('100%');
    expect(screen.getByTestId('pdf-zoom')).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByRole('button', { name: '缩小' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '放大' })).toBeDisabled();
    const fit = screen.getByRole('button', { name: '适应宽度' });
    expect(fit).toHaveAttribute('aria-pressed', 'true');
    await user.click(fit);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('ToolbarIconButton 默认 title 同名、透传 pressed/busy/disabled', () => {
    render(<ToolbarIconButton label="缩略图" pressed busy disabled><span /></ToolbarIconButton>);
    const button = screen.getByRole('button', { name: '缩略图' });
    expect(button).toHaveAttribute('title', '缩略图');
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toBeDisabled();
  });
});

describe('复制链接深链与文案 helper', () => {
  it('深链仅包含 origin/pathname 与 artifactId/run，编码特殊字符且不含 storageKey', () => {
    const url = artifactDeepLink('artifact/a b', 'run?1&x=2', {
      origin: 'https://app.example',
      pathname: '/workspace',
    });
    expect(url).toBe('https://app.example/workspace?panel=artifacts&artifactId=artifact%2Fa%20b&run=run%3F1%26x%3D2');
    expect(url).not.toContain('storageKey');
  });

  it('下载文案按工具栏短标签与离线/错误状态切换', () => {
    expect(toolbarDownloadCopy('IDLE', 'a.zip', false)).toMatchObject({ label: '下载', ariaLabel: '下载文件 a.zip' });
    expect(toolbarDownloadCopy('LOADING', 'a.zip', false)).toMatchObject({ label: '下载中…', ariaLabel: '下载中… a.zip' });
    expect(toolbarDownloadCopy('ERROR', 'a.zip', false)).toMatchObject({ label: '重试', ariaLabel: '重试下载 a.zip' });
    expect(toolbarDownloadCopy('IDLE', 'a.zip', true)).toMatchObject({ label: '下载', ariaLabel: '下载文件 a.zip' });
  });

  it('CSS 契约：桌面 30×30、≤640 按组折行且 ≥40、无私有色值', () => {
    const css = toolbarCss;
    expect(css).toContain('width: 30px;');
    expect(css).toContain('height: 30px;');
    expect(css).toMatch(/@media \(max-width: 640px\)[\s\S]*\.row \{ flex-wrap: wrap;/);
    expect(css).toMatch(/@media \(max-width: 640px\)[\s\S]*\.toolButton \{ width: 40px; height: 40px; min-width: 40px; \}/);
    expect(css).toContain('flex-wrap: nowrap;');
    expect(css).toContain('var(--focus)');
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
  });

  it('T-20261217-314 R1：按容器宽度收拢桌面控件尺寸（≥24 命中、不换行、不溢出）', () => {
    const css = toolbarCss;
    expect(css).toContain('container-type: inline-size;');
    expect(css).toMatch(/@container \(max-width: 560px\)[\s\S]*\.toolButton \{ width: 28px; height: 30px; min-width: 28px; \}/);
    expect(css).toMatch(/@container \(max-width: 560px\)[\s\S]*\.pageInput \{ width: 29px; \}/);
    expect(css).toMatch(/@media \(max-width: 640px\)[\s\S]*\.contextGroup \{ gap: 1px; \}/);
    expect(css).toMatch(/@media \(max-width: 640px\)[\s\S]*\.toolbar \{ padding: 6px 4px; \}/);
    expect(css).not.toMatch(/overflow-x:\s*(auto|scroll)/);
  });

  it('下载卡 CSS 契约：340px 紧凑卡、类型块 50×50、无私有色值', () => {
    expect(statesCss).toMatch(/\.downloadCard \{[^}]*width:\s*min\(100%, 340px\);[^}]*padding:\s*18px;/s);
    expect(statesCss).toMatch(/\.typeTile \{[^}]*width:\s*50px;[^}]*height:\s*50px;/s);
    expect(statesCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
    expect(statesCss).toMatch(/@media \(max-width: 640px\)[\s\S]*\.cardAction \{ min-height: 40px; \}/);
  });
});
