import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { conversationFileApi, type ConversationFile } from '@/gateways/ConversationFileApi';
import {
  ATTACHMENT_EMPTY_ERROR,
  ATTACHMENT_TOO_LARGE_ERROR,
  MAX_ATTACHMENT_BYTES,
  validateAttachmentFile,
  useAttachmentUploads,
} from './useAttachmentUploads';

vi.mock('@/gateways/ConversationFileApi', () => ({
  conversationFileApi: {
    upload: vi.fn(), list: vi.fn(), metadata: vi.fn(), remove: vi.fn(), content: vi.fn(),
  },
}));

function fileView(fileId: string, name: string, sessionId: string): ConversationFile {
  return {
    fileId, sessionId, name, mimeType: 'text/plain', size: 3, status: 'READY',
    createdAt: '2026-12-01T00:00:00Z', downloadSupported: true,
  };
}

/** 文件内容只为占位；size 用 defineProperty 模拟，避免真的分配 32 MB。 */
function fileOfSize(name: string, size: number, content = 'abc'): File {
  const file = new File([content], name, { type: 'text/plain' });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

function queueOf(current: { order: string[]; queue: Record<string, { status: string; error?: string; file: File }> }) {
  return current.order.map((id) => current.queue[id]);
}

describe('validateAttachmentFile', () => {
  it('32 MB 为上限：等于上限有效，超出或空文件返回文案', () => {
    expect(MAX_ATTACHMENT_BYTES).toBe(32 * 1024 * 1024);
    expect(validateAttachmentFile(fileOfSize('exact.bin', MAX_ATTACHMENT_BYTES))).toBeUndefined();
    expect(validateAttachmentFile(fileOfSize('over.bin', MAX_ATTACHMENT_BYTES + 1))).toBe(ATTACHMENT_TOO_LARGE_ERROR);
    expect(validateAttachmentFile(fileOfSize('empty.txt', 0, ''))).toBe(ATTACHMENT_EMPTY_ERROR);
  });
});

describe('useAttachmentUploads 校验', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(conversationFileApi.upload).mockImplementation(async (sessionId, file) =>
      fileView(`file-${file.name}`, file.name, sessionId));
  });

  it('已有会话：有效文件走上传，超限与空文件保留为 error 且不调用 upload', async () => {
    const { result } = renderHook(() => useAttachmentUploads('session-1'));
    const big = fileOfSize('big.bin', MAX_ATTACHMENT_BYTES + 1);
    const empty = fileOfSize('empty.txt', 0, '');
    const ok = fileOfSize('ok.txt', 3);

    act(() => { result.current.add([big, empty, ok]); });

    await waitFor(() => expect(result.current.queue[result.current.order[2]]?.status).toBe('success'));
    const queued = queueOf(result.current);
    expect(queued).toHaveLength(3);
    expect(queued[0]).toMatchObject({ status: 'error', error: ATTACHMENT_TOO_LARGE_ERROR, file: big });
    expect(queued[1]).toMatchObject({ status: 'error', error: ATTACHMENT_EMPTY_ERROR, file: empty });
    expect(queued[2]).toMatchObject({ status: 'success' });

    expect(conversationFileApi.upload).toHaveBeenCalledTimes(1);
    expect(vi.mocked(conversationFileApi.upload).mock.calls[0][1]).toBe(ok);
  });

  it('校验失败项重试也不会重新上传', () => {
    const { result } = renderHook(() => useAttachmentUploads('session-1'));
    act(() => { result.current.add([fileOfSize('big.bin', MAX_ATTACHMENT_BYTES + 1)]); });

    const id = result.current.order[0];
    act(() => { result.current.retry(id); });

    expect(conversationFileApi.upload).not.toHaveBeenCalled();
    expect(result.current.queue[id]).toMatchObject({ status: 'error', error: ATTACHMENT_TOO_LARGE_ERROR });
  });

  it('空会话：有效文件 staged，无效文件仍是 error 且不发上传', () => {
    const { result } = renderHook(() => useAttachmentUploads(''));
    act(() => { result.current.add([fileOfSize('ok.txt', 3), fileOfSize('empty.txt', 0, '')]); });

    const [ok, empty] = queueOf(result.current);
    expect(ok).toMatchObject({ status: 'staged' });
    expect(empty).toMatchObject({ status: 'error', error: ATTACHMENT_EMPTY_ERROR });
    expect(conversationFileApi.upload).not.toHaveBeenCalled();
  });

  it('普通上传失败可重试成功，校验文案不混入上传错误', async () => {
    vi.mocked(conversationFileApi.upload)
      .mockRejectedValueOnce(new Error('上传连接失败，请重试。'))
      .mockImplementationOnce(async (sessionId, file) => fileView('file-ok', file.name, sessionId));
    const { result } = renderHook(() => useAttachmentUploads('session-1'));
    act(() => { result.current.add([fileOfSize('ok.txt', 3)]); });

    await waitFor(() => expect(queueOf(result.current)[0]).toMatchObject({ status: 'error', error: '上传连接失败，请重试。' }));
    const id = result.current.order[0];
    act(() => { result.current.retry(id); });

    await waitFor(() => expect(queueOf(result.current)[0]).toMatchObject({ status: 'success' }));
    expect(conversationFileApi.upload).toHaveBeenCalledTimes(2);
  });
});
