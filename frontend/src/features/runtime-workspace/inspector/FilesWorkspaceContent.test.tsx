import { render, screen } from '@testing-library/react';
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

  it('历史会话无文件凭据时不显示文件列表', () => {
    render(<FilesWorkspaceContent sessionId="s-1" files={[]} hasFileAccess={false} />);
    expect(screen.getByText('此历史会话没有文件访问凭据')).toBeInTheDocument();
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
});
