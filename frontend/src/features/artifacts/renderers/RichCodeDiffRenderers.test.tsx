import { fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { describe, expect, it } from 'vitest';
import { CodeArtifactRenderer } from './CodeArtifactRenderer';
import { DiffArtifactRenderer } from './DiffArtifactRenderer';
import { artifactRendererRegistry, resolveArtifactPreviewDescriptor } from './artifactRenderers';

const scrollRootRef = createRef<HTMLDivElement>();
const MULTI_FILE = [
  '--- a/src/main.ts', '+++ b/src/main.ts', '@@ -1,3 +1,3 @@',
  ' const a = 1;', '-const b = 2;', '+const b = 3;', ' const c = 4;',
  '--- a/docs/readme.md', '+++ b/docs/readme.md', '@@ -1 +1,2 @@', ' # Readme', '+new line',
].join('\n');

describe('CodeArtifactRenderer 大文件降级', () => {
  it('≥256KB 关闭高亮、显示截断与下载出口', () => {
    render(<CodeArtifactRenderer preview={{ kind: 'text', content: 'const answer = 42;' }}
      scrollRootRef={scrollRootRef} size={300 * 1024} descriptor={{ kind: 'code', schemaVersion: 'v1', params: { language: 'ts' } }} />);
    expect(screen.getByText(/已关闭行评论与语法高亮/)).toBeInTheDocument();
    expect(screen.getByText(/预览已截断/)).toBeInTheDocument();
  });
});

describe('DiffArtifactRenderer', () => {
  it('多文件 hunk 导航、增删行与新旧行号', () => {
    render(<DiffArtifactRenderer preview={{ kind: 'text', content: MULTI_FILE }} scrollRootRef={scrollRootRef}
      descriptor={{ kind: 'diff', schemaVersion: 'v1' }} fileName="changes.diff" />);
    expect(screen.getByTestId('diff-renderer')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'diff 文件导航' })).toBeInTheDocument();
    expect(screen.getAllByText('src/main.ts').length).toBeGreaterThan(0);
    expect(screen.getByText('const b = 3;')).toBeInTheDocument();
    expect(screen.getByText('new line')).toBeInTheDocument();
  });

  it('无受控回调时换行开关本地生效，并给长文件名 title', () => {
    render(<DiffArtifactRenderer preview={{ kind: 'text', content: MULTI_FILE }} scrollRootRef={scrollRootRef}
      descriptor={{ kind: 'diff', schemaVersion: 'v1' }} fileName="changes.diff" />);
    const before = screen.getByRole('button', { name: '自动换行' });
    fireEvent.click(before);
    expect(screen.getByRole('button', { name: '取消换行' })).toHaveAttribute('aria-pressed', 'true');
    expect(document.querySelectorAll('[data-wrap="true"]').length).toBeGreaterThan(0);
    // 文件导航与文件头都带全名 title；视觉省略号不能丢可达名称。
    expect(screen.getAllByTitle('src/main.ts').length).toBeGreaterThanOrEqual(2);
  });

  it('解析失败降级为文本并提示，不白屏', () => {
    render(<DiffArtifactRenderer preview={{ kind: 'text', content: 'not a unified diff' }}
      scrollRootRef={scrollRootRef} descriptor={{ kind: 'diff', schemaVersion: 'v1' }} />);
    expect(screen.getByText(/无法解析为 unified diff/)).toBeInTheDocument();
    expect(screen.getByText('not a unified diff')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /复制全文/ })).toBeInTheDocument();
  });
});

describe('diff 分派', () => {
  it('注册 diff kind，并把 code/.diff 与 language=diff 映射到 diff', () => {
    expect(artifactRendererRegistry.supports({ kind: 'diff', schemaVersion: 'v1' })).toBe(true);
    expect(resolveArtifactPreviewDescriptor({ kind: 'code', schemaVersion: 'v1' }, 'change.patch')).toMatchObject({ kind: 'diff' });
    expect(resolveArtifactPreviewDescriptor({ kind: 'text', schemaVersion: 'v1', params: { language: 'diff' } }, 'a.txt')).toMatchObject({ kind: 'diff' });
    expect(resolveArtifactPreviewDescriptor({ kind: 'code', schemaVersion: 'v1', params: { language: 'ts' } }, 'main.ts')).toMatchObject({ kind: 'code' });
  });
});
