import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ConversationFile } from '@/gateways/ConversationFileApi';
import { FilesWorkspaceContent } from './FilesWorkspaceContent';

function file(overrides: Partial<ConversationFile> = {}): ConversationFile {
  return {
    fileId: 'f-1', sessionId: 's-1', name: 'brief.pdf', mimeType: 'application/pdf', size: 2048,
    status: 'READY', createdAt: '2026-11-29T00:00:00Z', preview: { kind: 'pdf', schemaVersion: 'v1' },
    downloadSupported: true, ...overrides,
  };
}

describe('FilesWorkspaceContent', () => {
  it('空会话给出上传指引', async () => {
    const list = vi.fn().mockResolvedValue([]);
    render(<FilesWorkspaceContent sessionId="s-1" fileApi={{ list }} />);
    expect(await screen.findByText('这个会话还没有文件')).toBeInTheDocument();
    expect(screen.getByText('在输入框附件中上传。')).toBeInTheDocument();
  });

  it('READY/UNAVAILABLE/REMOVED 状态与预览入口正确', async () => {
    const list = vi.fn().mockResolvedValue([
      file(),
      file({ fileId: 'f-2', name: 'old.docx', status: 'UNAVAILABLE', preview: null }),
      file({ fileId: 'f-3', name: 'gone.png', status: 'REMOVED', preview: null }),
    ]);
    render(<FilesWorkspaceContent sessionId="s-1" fileApi={{ list }} />);
    expect(await screen.findByText('brief.pdf')).toBeInTheDocument();
    expect(screen.getByText('可读取')).toBeInTheDocument();
    expect(screen.getByText('暂不可用')).toBeInTheDocument();
    expect(screen.getByText('已移除')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '预览文件 brief.pdf' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '预览文件 old.docx' })).not.toBeInTheDocument();
  });

  it('历史会话无文件凭据时不显示文件列表且不发起请求（D176）', () => {
    const list = vi.fn().mockResolvedValue([file()]);
    const { rerender } = render(<FilesWorkspaceContent sessionId="s-1" hasFileAccess={false} fileApi={{ list }} />);
    expect(screen.getByText('此历史会话没有文件访问凭据')).toBeInTheDocument();
    expect(list).not.toHaveBeenCalled();

    rerender(<FilesWorkspaceContent sessionId="s-1" hasFileAccess fileApi={{ list }} />);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('加载失败显示区域错误并可重试', async () => {
    const list = vi.fn().mockRejectedValueOnce(new Error('网络错误')).mockResolvedValueOnce([file()]);
    render(<FilesWorkspaceContent sessionId="s-1" fileApi={{ list }} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('无法加载会话文件');
    await userEvent.setup().click(screen.getByRole('button', { name: /重试/ }));
    expect(await screen.findByText('brief.pdf')).toBeInTheDocument();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('令牌错误按无凭据说明处理', async () => {
    const list = vi.fn().mockRejectedValue(new Error('登录状态已失效，请重新登录。'));
    render(<FilesWorkspaceContent sessionId="s-1" fileApi={{ list }} />);
    expect(await screen.findByText('此历史会话没有文件访问凭据')).toBeInTheDocument();
  });

  it('搜索按名称不区分大小写过滤并显示 M / N 摘要', async () => {
    const user = userEvent.setup();
    const list = vi.fn().mockResolvedValue([
      file({ fileId: 'f-1', name: 'Brief.PDF' }),
      file({ fileId: 'f-2', name: 'notes.md', mimeType: 'text/markdown', preview: { kind: 'markdown', schemaVersion: 'v1' } }),
      file({ fileId: 'f-3', name: 'chart.png', mimeType: 'image/png', preview: { kind: 'image', schemaVersion: 'v1' } }),
    ]);
    render(<FilesWorkspaceContent sessionId="s-1" fileApi={{ list }} />);
    await screen.findByText('Brief.PDF');
    expect(screen.getByText('3 个文件')).toBeInTheDocument();

    await user.type(screen.getByRole('searchbox', { name: '搜索文件' }), 'brief');
    expect(screen.getByText('1 / 3 个文件')).toBeInTheDocument();
    expect(screen.getByText('Brief.PDF')).toBeInTheDocument();
    expect(screen.queryByText('notes.md')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '清除输入' }));
    expect(await screen.findByText('notes.md')).toBeInTheDocument();
    expect(screen.getByText('3 个文件')).toBeInTheDocument();
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('搜索无匹配时显示空态并可清除搜索', async () => {
    const user = userEvent.setup();
    const list = vi.fn().mockResolvedValue([
      file(),
      file({ fileId: 'f-2', name: 'notes.md', mimeType: 'text/markdown', preview: { kind: 'markdown', schemaVersion: 'v1' } }),
    ]);
    render(<FilesWorkspaceContent sessionId="s-1" fileApi={{ list }} />);
    await screen.findByText('brief.pdf');

    await user.type(screen.getByRole('searchbox', { name: '搜索文件' }), 'zzz');
    expect(await screen.findByText('没有匹配的文件')).toBeInTheDocument();
    expect(screen.getByText('0 / 2 个文件')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '清除搜索' }));
    expect(await screen.findByText('brief.pdf')).toBeInTheDocument();
    expect(screen.queryByText('没有匹配的文件')).not.toBeInTheDocument();
    expect(screen.getByText('2 个文件')).toBeInTheDocument();
  });

  it('默认最近上传，名称与大小排序切换后顺序正确且可键盘操作', async () => {
    const user = userEvent.setup();
    const list = vi.fn().mockResolvedValue([
      file({
        fileId: 'f-a', name: 'beta.md', createdAt: '2026-11-28T00:00:00Z', size: 300,
        mimeType: 'text/markdown', preview: { kind: 'markdown', schemaVersion: 'v1' },
      }),
      file({
        fileId: 'f-b', name: 'alpha.md', createdAt: '2026-11-30T00:00:00Z', size: 100,
        mimeType: 'text/markdown', preview: { kind: 'markdown', schemaVersion: 'v1' },
      }),
      file({
        fileId: 'f-c', name: 'gamma.md', createdAt: '2026-11-29T00:00:00Z', size: 200,
        mimeType: 'text/markdown', preview: { kind: 'markdown', schemaVersion: 'v1' },
      }),
    ]);
    render(<FilesWorkspaceContent sessionId="s-1" fileApi={{ list }} />);
    await screen.findByText('beta.md');
    const listEl = screen.getByRole('list', { name: '会话文件' });
    const names = () => within(listEl).getAllByRole('listitem')
      .map((item) => item.querySelector('strong')?.textContent);

    expect(names()).toEqual(['alpha.md', 'gamma.md', 'beta.md']);

    const sort = screen.getByRole('combobox', { name: '排序' });
    await user.click(sort);
    await user.click(screen.getByRole('option', { name: '名称' }));
    expect(names()).toEqual(['alpha.md', 'beta.md', 'gamma.md']);

    sort.focus();
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    await waitFor(() => expect(names()).toEqual(['beta.md', 'gamma.md', 'alpha.md']));
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('相同上传时间按 fileId 稳定倒序', async () => {
    const list = vi.fn().mockResolvedValue([
      file({ fileId: 'f-a', name: 'a.md', createdAt: '2026-11-29T00:00:00Z', mimeType: 'text/markdown', preview: { kind: 'markdown', schemaVersion: 'v1' } }),
      file({ fileId: 'f-b', name: 'b.md', createdAt: '2026-11-29T00:00:00Z', mimeType: 'text/markdown', preview: { kind: 'markdown', schemaVersion: 'v1' } }),
    ]);
    render(<FilesWorkspaceContent sessionId="s-1" fileApi={{ list }} />);
    await screen.findByText('a.md');
    const listEl = screen.getByRole('list', { name: '会话文件' });
    const names = within(listEl).getAllByRole('listitem')
      .map((item) => item.querySelector('strong')?.textContent);
    expect(names).toEqual(['b.md', 'a.md']);
  });

  it('按 preview.kind/MIME 映射类型图标与语义色', async () => {
    const list = vi.fn().mockResolvedValue([
      file({ fileId: 'f-7', name: 'g.bin', createdAt: '2026-11-23T00:00:00Z', mimeType: 'application/octet-stream', preview: null }),
      file({ fileId: 'f-6', name: 'f.html', createdAt: '2026-11-24T00:00:00Z', mimeType: 'text/html', preview: { kind: 'html', schemaVersion: 'v1' } }),
      file({ fileId: 'f-5', name: 'e.md', createdAt: '2026-11-25T00:00:00Z', mimeType: 'text/markdown', preview: { kind: 'markdown', schemaVersion: 'v1' } }),
      file({ fileId: 'f-4', name: 'd.csv', createdAt: '2026-11-26T00:00:00Z', mimeType: 'text/csv', preview: null }),
      file({ fileId: 'f-3', name: 'c.png', createdAt: '2026-11-27T00:00:00Z', mimeType: 'image/png', preview: { kind: 'image', schemaVersion: 'v1' } }),
      file({ fileId: 'f-2', name: 'b.docx', createdAt: '2026-11-28T00:00:00Z', preview: { kind: 'docx', schemaVersion: 'v1' } }),
      file({ fileId: 'f-1', name: 'a.pdf', createdAt: '2026-11-29T00:00:00Z' }),
    ]);
    const { container } = render(<FilesWorkspaceContent sessionId="s-1" fileApi={{ list }} />);
    await screen.findByText('g.bin');

    const icons = [...container.querySelectorAll('[data-file-kind]')];
    expect(icons.map((icon) => icon.getAttribute('data-file-kind')))
      .toEqual(['pdf', 'docx', 'image', 'spreadsheet', 'markdown', 'html', 'text']);
    expect(icons.map((icon) => icon.getAttribute('data-tone')))
      .toEqual(['danger', 'neutral', 'neutral', 'success', 'neutral', 'brand', 'neutral']);
    icons.forEach((icon) => expect(icon.querySelector('svg')).toHaveAttribute('aria-hidden', 'true'));
  });
});
