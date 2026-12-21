import { afterEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from './authTokenStore';
import { archiveFilename, conversationFileApi } from './ConversationFileApi';

function fetchMockOnce(response: Response) {
  const mock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal('fetch', mock);
  return mock;
}

describe('ConversationFileApi.archive（T-118）', () => {
  afterEach(() => {
    setAccessToken(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('GET archive，携带登录凭据与 Accept: application/zip；解析 Content-Disposition 文件名', async () => {
    setAccessToken('access-token-1');
    const fetchMock = fetchMockOnce(new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="workspace-session-a.zip"; filename*=UTF-8\'\'workspace-session-a.zip',
      },
    }));

    const archive = await conversationFileApi.archive('session-a');

    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8091/api/v1/conversation-files/sessions/session-a/archive',
      expect.objectContaining({ credentials: 'include' }),
    );
    const headers = new Headers(fetchMock.mock.calls[0][1].headers);
    expect(headers.get('Accept')).toBe('application/zip');
    expect(headers.get('Authorization')).toBe('Bearer access-token-1');
    expect(archive?.filename).toBe('workspace-session-a.zip');
    expect(archive?.blob.size).toBe(4);
  });

  it('204 返回空结果，不生成空文件', async () => {
    fetchMockOnce(new Response(null, { status: 204 }));
    await expect(conversationFileApi.archive('session-a')).resolves.toBeNull();
  });

  it('413 走统一 envelope 错误，保留稳定业务码', async () => {
    fetchMockOnce(new Response(JSON.stringify({
      code: 'FILE_ARCHIVE_TOO_LARGE',
      info: '会话文件总量超过下载上限',
      error: {
        code: 'FILE_ARCHIVE_TOO_LARGE', message: '会话文件总量超过下载上限',
        retryable: false, action: 'FIX_INPUT', traceId: 'trace-413',
      },
    }), { status: 413, headers: { 'Content-Type': 'application/json' } }));

    await expect(conversationFileApi.archive('session-a')).rejects.toMatchObject({
      status: 413,
      code: 'FILE_ARCHIVE_TOO_LARGE',
      message: '会话文件总量超过下载上限',
      traceId: 'trace-413',
    });
  });

  it('404 走统一 envelope 错误', async () => {
    fetchMockOnce(new Response(JSON.stringify({
      code: 'FILE_SESSION_FORBIDDEN',
      info: '会话不存在或已被删除',
      error: { code: 'NOT_FOUND', message: '会话不存在或已被删除', retryable: false, action: 'BACK' },
    }), { status: 404, headers: { 'Content-Type': 'application/json' } }));

    await expect(conversationFileApi.archive('session-a')).rejects.toMatchObject({
      status: 404, code: 'NOT_FOUND', message: '会话不存在或已被删除',
    });
  });

  it('网络失败映射为可重试 NETWORK_ERROR', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    await expect(conversationFileApi.archive('session-a')).rejects.toMatchObject({
      status: 0, code: 'NETWORK_ERROR', retryable: true,
    });
  });
});

describe('ConversationFileApi.content', () => {
  afterEach(() => {
    setAccessToken(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('C4：下载失败走统一 envelope，保留可读业务文案与业务码而非 HTTP 状态文本', async () => {
    fetchMockOnce(new Response(JSON.stringify({
      code: 'FILE_UNAVAILABLE',
      info: '文件暂时不可用，请刷新后查看',
      error: {
        code: 'CONFLICT', message: '文件暂时不可用，请刷新后查看',
        retryable: false, action: 'REFRESH',
      },
    }), { status: 409, headers: { 'Content-Type': 'application/json' } }));

    await expect(conversationFileApi.content('session-a', 'file-1', 'download')).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
      message: '文件暂时不可用，请刷新后查看',
    });
  });
});

describe('archiveFilename', () => {
  it('优先使用 RFC 5987 filename* 并解码；缺省回退 workspace-<sessionId>.zip', () => {
    expect(archiveFilename('attachment; filename="a.zip"; filename*=UTF-8\'\'workspace-%E4%B8%AD%E6%96%87.zip', 's-1'))
      .toBe('workspace-中文.zip');
    expect(archiveFilename('attachment; filename="plain.zip"', 's-1')).toBe('plain.zip');
    expect(archiveFilename(null, 's-1')).toBe('workspace-s-1.zip');
    expect(archiveFilename('attachment; filename="../../evil.zip"', 's-1')).toBe('evil.zip');
  });
});
