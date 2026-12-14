import { render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { SandboxedHtmlArtifactRenderer } from './SandboxedHtmlArtifactRenderer';

describe('SandboxedHtmlArtifactRenderer', () => {
  it('在无同源权限、受控静态资源白名单的 iframe 中隔离预览 HTML', () => {
    render(<SandboxedHtmlArtifactRenderer
      preview={{ kind: 'text', content: '<html><head></head><body><script>window.top.location = "https://bad.example"</script><h1>报告</h1></body></html>' }}
      scrollRootRef={createRef<HTMLDivElement>()}
    />);

    const frame = screen.getByTitle('隔离的 HTML Artifact 预览');
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
    expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer');
    expect(frame).not.toHaveAttribute('sandbox', expect.stringContaining('allow-same-origin'));
    expect(frame).toHaveAttribute('srcdoc', expect.stringContaining("default-src 'none'"));
    expect(frame).toHaveAttribute('srcdoc', expect.stringContaining("connect-src 'none'"));
    expect(frame).toHaveAttribute('srcdoc', expect.stringContaining('https://unpkg.com'));
    expect(frame).toHaveAttribute('srcdoc', expect.stringContaining('https://cdn.jsdelivr.net'));
    expect(frame).toHaveAttribute('srcdoc', expect.stringContaining('报告'));
    // T-20261214-193：默认不注入 picker bootstrap，现有预览行为不变。
    expect(frame.getAttribute('srcdoc')).not.toContain('data-whatuwish-picker-bootstrap');
    expect(frame.getAttribute('srcdoc')).not.toContain('cute-picker:');
  });

  it('为缺少 head 的完整 HTML 文档在原 html 根节点下补齐 CSP', () => {
    render(<SandboxedHtmlArtifactRenderer
      preview={{ kind: 'text', content: '<html><body><h1>无 Head 的报告</h1></body></html>' }}
      scrollRootRef={createRef<HTMLDivElement>()}
    />);

    const source = screen.getByTitle('隔离的 HTML Artifact 预览').getAttribute('srcdoc') ?? '';
    expect(source).toContain('<html><head>');
    expect(source).toContain("default-src 'none'");
    expect(source.match(/<html/gu)).toHaveLength(1);
  });

  it('T-193：可选注入 picker bootstrap，保持 allow-scripts 隔离并回传 iframe', () => {
    const onIframeReady = vi.fn();
    render(<SandboxedHtmlArtifactRenderer
      preview={{ kind: 'text', content: '<html><head></head><body><h1>报告</h1></body></html>' }}
      scrollRootRef={createRef<HTMLDivElement>()}
      picker={{ bootstrap: true, onIframeReady }} />);

    const frame = screen.getByTitle('隔离的 HTML Artifact 预览');
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
    expect(frame).not.toHaveAttribute('sandbox', expect.stringContaining('allow-same-origin'));
    const source = frame.getAttribute('srcdoc') ?? '';
    expect(source).toContain('data-whatuwish-picker-bootstrap');
    expect(source).toContain('cute-picker:start');
    expect(source).toContain('cute-picker:result');
    expect(source).toContain("default-src 'none'");
    expect(onIframeReady).toHaveBeenCalled();
    expect(onIframeReady.mock.calls.at(-1)?.[0]).toBe(frame);
  });

  it('T-193：picker bootstrap 默认关闭时不注入脚本（仅回调 iframe 可用）', () => {
    const onIframeReady = vi.fn();
    render(<SandboxedHtmlArtifactRenderer
      preview={{ kind: 'text', content: '<html><head></head><body>普通</body></html>' }}
      scrollRootRef={createRef<HTMLDivElement>()}
      picker={{ onIframeReady }} />);

    const source = screen.getByTitle('隔离的 HTML Artifact 预览').getAttribute('srcdoc') ?? '';
    expect(source).not.toContain('data-whatuwish-picker-bootstrap');
    // 回调本身仍可用（后续接线需要拿到 iframe），但不注入 bootstrap。
    expect(onIframeReady).toHaveBeenCalled();
  });

  it('丢弃模型误置于 HTML 文档前的文本，避免 CSP meta 落入 body', () => {
    render(<SandboxedHtmlArtifactRenderer
      preview={{ kind: 'text', content: '模型说明\n<!doctype html><html><head><title>报告</title></head><body>正文</body></html>' }}
      scrollRootRef={createRef<HTMLDivElement>()}
    />);

    const source = screen.getByTitle('隔离的 HTML Artifact 预览').getAttribute('srcdoc') ?? '';
    expect(source.startsWith('<!doctype html>')).toBe(true);
    expect(source).not.toContain('模型说明');
    expect(source).toContain("default-src 'none'");
  });
});
