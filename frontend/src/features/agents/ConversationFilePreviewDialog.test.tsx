import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationFile } from '@/gateways/ConversationFileApi';
import { conversationFileApi } from '@/gateways/ConversationFileApi';
import { ConversationFilePreviewDialog } from './ConversationFilePreviewDialog';

const captured = vi.hoisted(() => ({
  previews: [] as unknown[],
  selectionMode: false,
  exitClicks: 0,
}));

vi.mock('@/gateways/ConversationFileApi', () => ({
  conversationFileApi: { content: vi.fn() },
}));

// 只验证弹窗把什么形态的 preview 交给 renderer，不加载真实预览引擎。
// selectionMode=true 时模拟 PPTX 元素选择态的“退出元素选择”按钮，用于 Esc 分级测试。
vi.mock('@/features/artifacts/renderers/artifactRenderers', async () => {
  const React = await import('react');
  function ProbeRenderer({ preview }: { preview: unknown }) {
    captured.previews.push(preview);
    const [selecting, setSelecting] = React.useState(captured.selectionMode);
    if (!selecting) return null;
    return React.createElement(
      'button',
      {
        type: 'button',
        'aria-label': '退出元素选择',
        onClick: () => { captured.exitClicks += 1; setSelecting(false); },
      },
      '退出选择',
    );
  }
  return { artifactRendererRegistry: { resolve: () => ProbeRenderer } };
});

function file(kind: string, overrides: Partial<ConversationFile> = {}): ConversationFile {
  return {
    fileId: `file-${kind}`,
    sessionId: 'session-1',
    name: `${kind}.bin`,
    mimeType: 'application/octet-stream',
    size: 2048,
    status: 'READY',
    createdAt: '2026-12-10T00:00:00Z',
    preview: { kind, schemaVersion: 'v1' },
    downloadSupported: true,
    ...overrides,
  };
}

function renderDialog(target: ConversationFile) {
  return render(<ConversationFilePreviewDialog file={target} onClose={() => undefined} />);
}

describe('ConversationFilePreviewDialog', () => {
  beforeEach(() => {
    captured.previews.length = 0;
    captured.selectionMode = false;
    captured.exitClicks = 0;
    vi.clearAllMocks();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:object-1');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.mocked(conversationFileApi.content).mockResolvedValue(new Blob(['PK']));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(['pptx', 'legacy-doc', 'image', 'pdf', 'docx', 'spreadsheet'])(
    '把 %s 预览按二进制交给 renderer 并保留 object URL',
    async (kind) => {
      const text = vi.fn();
      const blob = { text } as unknown as Blob;
      vi.mocked(conversationFileApi.content).mockResolvedValue(blob);

      renderDialog(file(kind));

      await waitFor(() => expect(captured.previews).toHaveLength(1));
      expect(captured.previews[0]).toEqual({ kind: 'binary', objectUrl: 'blob:object-1' });
      expect(URL.createObjectURL).toHaveBeenCalledWith(blob);
      expect(text).not.toHaveBeenCalled();
    },
  );

  it('markdown 仍按文本解码，不创建 object URL', async () => {
    const text = vi.fn().mockResolvedValue('# 报告');
    const blob = { text } as unknown as Blob;
    vi.mocked(conversationFileApi.content).mockResolvedValue(blob);

    renderDialog(file('markdown'));

    await waitFor(() => expect(captured.previews).toHaveLength(1));
    expect(captured.previews[0]).toEqual({ kind: 'text', content: '# 报告' });
    expect(text).toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it('关闭或切换文件时释放旧 object URL', async () => {
    vi.mocked(URL.createObjectURL)
      .mockReturnValueOnce('blob:first')
      .mockReturnValueOnce('blob:second');

    const { rerender, unmount } = renderDialog(file('pptx', { fileId: 'first' }));
    await waitFor(() => expect(captured.previews).toEqual([{ kind: 'binary', objectUrl: 'blob:first' }]));

    rerender(<ConversationFilePreviewDialog file={file('legacy-doc', { fileId: 'second' })} onClose={() => undefined} />);
    await waitFor(() => expect(captured.previews).toHaveLength(2));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:first');

    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:second');
  });

  it('元素选择态第一次 Esc 退出选择且保留弹窗，第二次 Esc 关闭弹窗', async () => {
    const onClose = vi.fn();
    captured.selectionMode = true;
    render(<ConversationFilePreviewDialog file={file('pptx')} onClose={onClose} />);

    await screen.findByRole('button', { name: '退出元素选择' });
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onClose).not.toHaveBeenCalled();
    expect(captured.exitClicks).toBe(1);
    await waitFor(() => expect(screen.queryByRole('button', { name: '退出元素选择' })).not.toBeInTheDocument());
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('无元素选择态时 Esc 仍直接关闭弹窗', async () => {
    const onClose = vi.fn();
    render(<ConversationFilePreviewDialog file={file('pptx')} onClose={onClose} />);

    await screen.findByRole('dialog');
    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });
});
