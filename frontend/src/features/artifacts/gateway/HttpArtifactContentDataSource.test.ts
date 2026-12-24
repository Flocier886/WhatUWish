import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/gateways/app-error';
import { setAccessToken } from '@/gateways/authTokenStore';
import { ArtifactContentError, ArtifactVersionError } from './ArtifactContentDataSource';
import { HttpArtifactContentDataSource } from './HttpArtifactContentDataSource';

describe('HttpArtifactContentDataSource', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('编码公共文件身份并读取文本响应', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('# report', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const source = new HttpArtifactContentDataSource();
    const signal = new AbortController().signal;

    await expect(source.loadPreview('run / 1', 'artifact?#1', signal)).resolves.toEqual({ kind: 'text', content: '# report' });
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8091/api/v1/artifacts/runs/run%20%2F%201/artifact%3F%231/preview',
      expect.objectContaining({ signal }),
    );
    const previewInit = fetchMock.mock.calls[0][1] as RequestInit;
    expect(previewInit.cache).toBe('no-store');
    const accept = new Headers(previewInit.headers).get('Accept') ?? '';
    for (const mime of ['text/markdown', 'text/csv', 'image/png', 'application/pdf',
      'image/svg+xml', 'video/mp4', 'video/webm', 'audio/mpeg', 'model/gltf-binary', 'application/json']) {
      expect(accept).toContain(mime);
    }
    expect(previewInit.credentials).toBe('include');

    const downloadMock = vi.fn().mockResolvedValue(new Response('file', { status: 200 }));
    vi.stubGlobal('fetch', downloadMock);
    const blob = await source.download('run / 1', 'artifact?#1');
    // jsdom 的 Blob 与 Node 的 Response 可能来自不同 realm，不能跨环境断言 Blob 构造函数；
    // 用响应体长度与类型确认下载内容没有被替换或丢空。
    expect(blob.size).toBe(4);
    expect(blob.type).toContain('text/plain');
    expect(downloadMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8091/api/v1/artifacts/runs/run%20%2F%201/artifact%3F%231/download',
      expect.objectContaining({ cache: 'no-store', credentials: 'include' }),
    );
  });

  it('下载失败同样映射为受控错误', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403, blob: vi.fn() }));
    await expect(new HttpArtifactContentDataSource().download('run-1', 'artifact-1'))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it.each([
    [403, 'FORBIDDEN'],
    [404, 'NOT_FOUND'],
    [409, 'UNAVAILABLE'],
    [500, 'NETWORK_ERROR'],
  ] as const)('将 HTTP %s 映射为受控错误且不读取错误正文', async (status, code) => {
    const text = vi.fn().mockResolvedValue('private path C:\\storage\\secret');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status, text }));

    const failure = await new HttpArtifactContentDataSource().loadPreview('run-1', 'artifact-1', new AbortController().signal).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ArtifactContentError);
    expect((failure as ArtifactContentError).code).toBe(code);
    expect((failure as Error).message).toBe(code);
    expect(text).not.toHaveBeenCalled();
  });

  it('失败分支解析 JSON envelope，保留 traceId/retryable，并仍是 AppError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      code: 'NOT_FOUND',
      info: '内容不存在或已被删除',
      error: { code: 'NOT_FOUND', message: '内容不存在或已被删除', retryable: false, action: 'BACK', traceId: 'trace-artifact' },
    }), { status: 404, headers: { 'Content-Type': 'application/json' } })));

    const failure = await new HttpArtifactContentDataSource()
      .loadPreview('run-1', 'artifact-1', new AbortController().signal)
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AppError);
    expect(failure).toBeInstanceOf(ArtifactContentError);
    expect(failure).toMatchObject({ code: 'NOT_FOUND', status: 404, traceId: 'trace-artifact', action: 'BACK' });
  });

  it('将 fetch 失败收敛为网络错误', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('socket leaked internal host')));
    await expect(new HttpArtifactContentDataSource().loadPreview('run-1', 'artifact-1', new AbortController().signal))
      .rejects.toMatchObject({ code: 'NETWORK_ERROR', message: 'NETWORK_ERROR' });
  });

  it('透传 AbortSignal 并保留取消语义', async () => {
    const controller = new AbortController();
    const abortError = new DOMException('aborted', 'AbortError');
    const fetchMock = vi.fn().mockImplementation((_url: string, init: RequestInit) => {
      expect(init.signal).toBe(controller.signal);
      return Promise.reject(abortError);
    });
    vi.stubGlobal('fetch', fetchMock);
    controller.abort();

    await expect(new HttpArtifactContentDataSource().loadPreview('run-1', 'artifact-1', controller.signal)).rejects.toBe(abortError);
  });

  it('仅依据受控图片 MIME 将 preview 读取为 Blob，不持久化上游 URL', async () => {
    const blob = new Blob(['png'], { type: 'image/png' });
    const fetchMock = vi.fn().mockResolvedValue(new Response(blob, {
      status: 200,
      headers: { 'content-type': 'image/png' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await new HttpArtifactContentDataSource().loadPreview('run-1', 'image-1', new AbortController().signal);

    expect(result.kind).toBe('binary');
    if (result.kind === 'binary') expect(result.blob.type).toBe('image/png');
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/preview'), expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it('将已授权 PDF 预览读取为二进制内容', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Blob(['%PDF-1.7']), {
      status: 200, headers: { 'content-type': 'application/pdf' },
    })));
    const result = await new HttpArtifactContentDataSource().loadPreview('run-1', 'pdf-1', new AbortController().signal);
    expect(result.kind).toBe('binary');
    if (result.kind === 'binary') expect(result.blob.type).toBe('application/pdf');
  });

  it('将 PPTX 官方 MIME 读取为二进制并保留 blob 类型', async () => {
    const mime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Blob(['PK'], { type: mime }), {
      status: 200, headers: { 'content-type': `${mime}; charset=binary` },
    })));

    const result = await new HttpArtifactContentDataSource().loadPreview('run-1', 'pptx-1', new AbortController().signal);

    expect(result.kind).toBe('binary');
    // 判定需剥离 Content-Type 参数；response.blob() 的 type 由响应头派生，保留原始 MIME。
    if (result.kind === 'binary') expect(result.blob.type.startsWith(mime)).toBe(true);
  });

  it('将 legacy DOC application/msword 读取为二进制', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Blob(['\xd0\xcf\x11\xe0'], { type: 'application/msword' }), {
      status: 200, headers: { 'content-type': 'application/msword' },
    })));

    const result = await new HttpArtifactContentDataSource().loadPreview('run-1', 'doc-1', new AbortController().signal);

    expect(result.kind).toBe('binary');
    if (result.kind === 'binary') expect(result.blob.type).toBe('application/msword');
  });

  it('text/markdown 保持文本预览', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('# report', {
      status: 200, headers: { 'content-type': 'text/markdown; charset=UTF-8' },
    })));

    await expect(new HttpArtifactContentDataSource().loadPreview('run-1', 'md-1', new AbortController().signal))
      .resolves.toEqual({ kind: 'text', content: '# report' });
  });

  it('application/octet-stream 保持现状按文本读取（非本卡修复目标）', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('raw-bytes-as-text', {
      status: 200, headers: { 'content-type': 'application/octet-stream' },
    })));

    await expect(new HttpArtifactContentDataSource().loadPreview('run-1', 'octet-1', new AbortController().signal))
      .resolves.toEqual({ kind: 'text', content: 'raw-bytes-as-text' });
  });

  it('将 DOCX/XLSX 作为二进制预览，CSV 保持文本', async () => {
    const source = new HttpArtifactContentDataSource();
    for (const mime of ['application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Blob(['PK'], { type: mime }), {
        status: 200, headers: { 'content-type': mime },
      })));
      await expect(source.loadPreview('run', 'file', new AbortController().signal))
        .resolves.toMatchObject({ kind: 'binary' });
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('名称,金额\n华东,42', {
      status: 200, headers: { 'content-type': 'text/plain; charset=UTF-8' },
    })));
    await expect(source.loadPreview('run', 'csv', new AbortController().signal))
      .resolves.toEqual({ kind: 'text', content: '名称,金额\n华东,42' });
  });
});

describe('HttpArtifactContentDataSource preview metadata', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setAccessToken(null);
  });

  function unauthorized(): Response {
    return new Response(JSON.stringify({ code: 'UNAUTHENTICATED', info: '未登录' }), {
      status: 401, headers: { 'Content-Type': 'application/json' },
    });
  }

  function refreshSuccess(): Response {
    return new Response(JSON.stringify({
      code: '0000',
      info: '成功',
      data: {
        accessToken: 'access-2', expiresIn: 900,
        account: { userId: 'u-1', loginName: 'alice', nickname: 'Alice', role: 'USER' },
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }

  it('HEAD 预检只发无正文请求并解析 ETag/长度/类型', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, {
      status: 200,
      headers: {
        ETag: '"sha-abc"',
        'Content-Length': '2048',
        'Content-Type': 'application/pdf; charset=binary',
      },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const metadata = await new HttpArtifactContentDataSource()
      .inspectPreview('run / 1', 'artifact?#1', new AbortController().signal);

    expect(metadata).toEqual({ etag: '"sha-abc"', size: 2048, contentType: 'application/pdf' });
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8091/api/v1/artifacts/runs/run%20%2F%201/artifact%3F%231/preview',
      expect.objectContaining({ method: 'HEAD', cache: 'no-store', credentials: 'include' }),
    );
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(new Headers(init.headers).get('Accept')).toContain('application/pdf');
    expect(init.body).toBeUndefined();
  });

  it('HEAD 的非法 Content-Length 不产生 size', async () => {
    for (const value of ['abc', '-1', '']) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, {
        status: 200,
        headers: { 'Content-Length': value, ETag: '"v"' },
      })));
      const metadata = await new HttpArtifactContentDataSource()
        .inspectPreview('run-1', 'artifact-1', new AbortController().signal);
      expect(metadata.size).toBeUndefined();
      expect(metadata.etag).toBe('"v"');
    }
  });

  it.each([
    [403, 'FORBIDDEN'],
    [404, 'NOT_FOUND'],
    [409, 'UNAVAILABLE'],
  ] as const)('HEAD %s 直接映射为 %s，不再发正文请求', async (status, code) => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status }));
    vi.stubGlobal('fetch', fetchMock);

    const failure = await new HttpArtifactContentDataSource()
      .inspectPreview('run-1', 'artifact-1', new AbortController().signal)
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ArtifactContentError);
    expect((failure as ArtifactContentError).code).toBe(code);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('HEAD');
  });

  it.each([405, 501, 500, 503])('HEAD %s 视为不可用并抛 NETWORK_ERROR 供调用方回退', async (status) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status })));

    await expect(new HttpArtifactContentDataSource()
      .inspectPreview('run-1', 'artifact-1', new AbortController().signal))
      .rejects.toMatchObject({ code: 'NETWORK_ERROR', status });
  });

  it('HEAD 网络失败与 abort 语义收敛', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('socket leaked private host')));
    await expect(new HttpArtifactContentDataSource()
      .inspectPreview('run-1', 'artifact-1', new AbortController().signal))
      .rejects.toMatchObject({ code: 'NETWORK_ERROR' });

    const controller = new AbortController();
    const abortError = new DOMException('aborted', 'AbortError');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(abortError));
    controller.abort();
    await expect(new HttpArtifactContentDataSource()
      .inspectPreview('run-1', 'artifact-1', controller.signal)).rejects.toBe(abortError);
  });

  it('条件 GET 透传 If-None-Match，304 先于 !ok 返回 not-modified', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 304 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await new HttpArtifactContentDataSource()
      .loadPreviewConditional('run / 1', 'artifact?#1', new AbortController().signal, { ifNoneMatch: '"v1"' });

    expect(result).toEqual({ status: 'not-modified' });
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8091/api/v1/artifacts/runs/run%20%2F%201/artifact%3F%231/preview',
      expect.objectContaining({ cache: 'no-store', credentials: 'include' }),
    );
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init as { method?: string }).method).toBeUndefined();
    expect(new Headers(init.headers).get('If-None-Match')).toBe('"v1"');
  });

  it('条件 GET 200 返回内容与新 ETag', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('# report', {
      status: 200,
      headers: { 'Content-Type': 'text/markdown; charset=UTF-8', ETag: '"v2"' },
    })));

    await expect(new HttpArtifactContentDataSource()
      .loadPreviewConditional('run-1', 'artifact-1', new AbortController().signal, { ifNoneMatch: '"v1"' }))
      .resolves.toEqual({
        status: 'ok',
        content: { kind: 'text', content: '# report' },
        etag: '"v2"',
      });
  });

  it('条件 GET 失败按受控错误映射，不读取错误正文', async () => {
    const text = vi.fn().mockResolvedValue('private path');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 409, text }));

    await expect(new HttpArtifactContentDataSource()
      .loadPreviewConditional('run-1', 'artifact-1', new AbortController().signal))
      .rejects.toMatchObject({ code: 'UNAVAILABLE', status: 409 });
    expect(text).not.toHaveBeenCalled();
  });

  it('401 单飞刷新后的重放保留 If-None-Match', async () => {
    setAccessToken('access-1');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(refreshSuccess())
      .mockResolvedValueOnce(new Response(null, { status: 304 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await new HttpArtifactContentDataSource()
      .loadPreviewConditional('run-1', 'artifact-1', new AbortController().signal, { ifNoneMatch: '"v1"' });

    expect(result).toEqual({ status: 'not-modified' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const first = fetchMock.mock.calls[0][1] as RequestInit;
    const replay = fetchMock.mock.calls[2][1] as RequestInit;
    expect(new Headers(first.headers).get('If-None-Match')).toBe('"v1"');
    expect(new Headers(replay.headers).get('If-None-Match')).toBe('"v1"');
    expect(new Headers(replay.headers).get('Authorization')).toBe('Bearer access-2');
  });

  it('条件 GET abort 保留取消语义', async () => {
    const controller = new AbortController();
    const abortError = new DOMException('aborted', 'AbortError');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(abortError));
    controller.abort();

    await expect(new HttpArtifactContentDataSource()
      .loadPreviewConditional('run-1', 'artifact-1', controller.signal))
      .rejects.toBe(abortError);
  });
});

/**
 * jsdom 的 Headers 在 append/set 后会无条件删除 `range`（`_removePrivilegedNoCORSHeaders`），
 * 导致无法断言 Range 请求头。这里只在单个用例内用最小 Headers 替身验证请求构造；
 * 生产浏览器 Headers 不受影响。
 */
class RangeFriendlyHeaders {
  private readonly values = new Map<string, string>();

  constructor(init?: HeadersInit | RangeFriendlyHeaders) {
    if (init instanceof RangeFriendlyHeaders) {
      init.values.forEach((value, key) => this.values.set(key, value));
      return;
    }
    if (Array.isArray(init)) {
      init.forEach(([key, value]) => this.values.set(String(key).toLowerCase(), String(value)));
      return;
    }
    if (init) {
      Object.entries(init as Record<string, string>).forEach(([key, value]) => this.values.set(key.toLowerCase(), value));
    }
  }

  has(name: string): boolean { return this.values.has(name.toLowerCase()); }
  set(name: string, value: string): void { this.values.set(name.toLowerCase(), value); }
  get(name: string): string | null { return this.values.get(name.toLowerCase()) ?? null; }
  append(name: string, value: string): void {
    const key = name.toLowerCase();
    const previous = this.values.get(key);
    this.values.set(key, previous ? `${previous}, ${value}` : value);
  }
}

describe('HttpArtifactContentDataSource PDF range (T-139d)', () => {
  afterEach(() => vi.unstubAllGlobals());

  const bodyBuffer = (bytes: Uint8Array): ArrayBuffer =>
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

  it('206 读取 Content-Range 起止与长度，并发送闭区间 Range 头', async () => {
    vi.stubGlobal('Headers', RangeFriendlyHeaders);
    const bytes = new Uint8Array(Array.from({ length: 16 }, (_, index) => index + 10));
    const fetchMock = vi.fn().mockResolvedValue(new Response(bodyBuffer(bytes), {
      status: 206,
      headers: {
        'Content-Range': 'bytes 10-25/100',
        ETag: '"v1"',
      },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await new HttpArtifactContentDataSource()
      .loadPreviewRange('run / 1', 'artifact?#1', new AbortController().signal, { start: 10, endInclusive: 25 });

    expect(result.totalSize).toBe(100);
    expect(result.etag).toBe('"v1"');
    expect(Array.from(result.bytes)).toEqual(Array.from(bytes));
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8091/api/v1/artifacts/runs/run%20%2F%201/artifact%3F%231/preview',
      expect.objectContaining({ cache: 'no-store', credentials: 'include' }),
    );
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    const headers = new Headers(init.headers);
    expect(headers.get('Range')).toBe('bytes=10-25');
    expect(headers.get('Accept')).toContain('application/pdf');
  });

  it('文件尾允许服务端截断到 total-1', async () => {
    const bytes = new Uint8Array(Array.from({ length: 10 }, (_, index) => index + 90));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(bodyBuffer(bytes), {
      status: 206,
      headers: { 'Content-Range': 'bytes 90-99/100' },
    })));

    const result = await new HttpArtifactContentDataSource()
      .loadPreviewRange('run-1', 'artifact-1', new AbortController().signal, { start: 90, endInclusive: 199 });

    expect(result.totalSize).toBe(100);
    expect(result.bytes.byteLength).toBe(10);
  });

  it.each([
    ['起点错位', 'bytes 0-15/100'],
    ['末字节不足', 'bytes 10-20/100'],
    ['格式非法', 'not-a-range'],
    ['total 不大于末字节', 'bytes 10-25/20'],
  ])('206 Content-Range %s → NETWORK_ERROR，不交付错位内容', async (_label, contentRange) => {
    const bytes = new Uint8Array(16);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(bodyBuffer(bytes), {
      status: 206,
      headers: { 'Content-Range': contentRange },
    })));

    await expect(new HttpArtifactContentDataSource()
      .loadPreviewRange('run-1', 'artifact-1', new AbortController().signal, { start: 10, endInclusive: 25 }))
      .rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  });

  it('服务端忽略 Range 返回 200 时本地切片，不把整包当区间', async () => {
    const full = new Uint8Array(Array.from({ length: 100 }, (_, index) => index));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(bodyBuffer(full), { status: 200 })));

    const result = await new HttpArtifactContentDataSource()
      .loadPreviewRange('run-1', 'artifact-1', new AbortController().signal, { start: 10, endInclusive: 25 });

    expect(result.totalSize).toBe(100);
    expect(Array.from(result.bytes)).toEqual(Array.from(full.slice(10, 26)));
  });

  it.each([
    [416, 'UNAVAILABLE'],
    [403, 'FORBIDDEN'],
    [404, 'NOT_FOUND'],
    [409, 'UNAVAILABLE'],
  ] as const)('%s 映射为受控四态且只请求一次', async (status, code) => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(new HttpArtifactContentDataSource()
      .loadPreviewRange('run-1', 'artifact-1', new AbortController().signal, { start: 0, endInclusive: 9 }))
      .rejects.toMatchObject({ code, status });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('非法区间不发起请求', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(new HttpArtifactContentDataSource()
      .loadPreviewRange('run-1', 'artifact-1', new AbortController().signal, { start: 10, endInclusive: 9 }))
      .rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('abort 保留取消语义', async () => {
    const controller = new AbortController();
    const abortError = new DOMException('aborted', 'AbortError');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(abortError));
    controller.abort();

    await expect(new HttpArtifactContentDataSource()
      .loadPreviewRange('run-1', 'artifact-1', controller.signal, { start: 0, endInclusive: 9 }))
      .rejects.toBe(abortError);
  });
});

describe('HttpArtifactContentDataSource version history', () => {
  afterEach(() => vi.unstubAllGlobals());

  const versionListBody = (versions: unknown[]) => new Response(JSON.stringify({
    code: '0000',
    data: {
      artifactId: 'artifact-1',
      currentVersionId: 'ver-cur-abcdef123456',
      versionCount: versions.length,
      versions,
    },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });

  it('GET /versions 按服务端顺序返回，当前版本最后，并丢弃 storageKey', async () => {
    const fetchMock = vi.fn().mockResolvedValue(versionListBody([
      {
        versionId: 'ver-1-0123456789ab', index: 1, createdAt: '2026-12-12T09:00:00Z', size: 100,
        current: false, storageKey: 'secret/key', storageRef: 'ref',
      },
      {
        versionId: 'ver-cur-abcdef123456', index: 2, createdAt: '2026-12-12T10:00:00Z', size: 120,
        current: true, sourceToolName: 'workspace_write', storageKey: 'secret/current',
      },
    ]));
    vi.stubGlobal('fetch', fetchMock);

    const list = await new HttpArtifactContentDataSource().listVersions('run / 1', 'artifact?#1');

    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8091/api/v1/artifacts/runs/run%20%2F%201/artifact%3F%231/versions',
      expect.objectContaining({ cache: 'no-store', credentials: 'include' }),
    );
    expect(list.versionCount).toBe(2);
    expect(list.currentVersionId).toBe('ver-cur-abcdef123456');
    expect(list.versions.map((version) => version.versionId))
      .toEqual(['ver-1-0123456789ab', 'ver-cur-abcdef123456']);
    expect(list.versions[1]).toMatchObject({ index: 2, current: true, sourceToolName: 'workspace_write' });
    expect(JSON.stringify(list)).not.toContain('storageKey');
    expect(JSON.stringify(list)).not.toContain('storageRef');
  });

  it.each([
    ['VERSION_NOT_FOUND', 404],
    ['VERSION_STALE', 409],
    ['VERSION_STORAGE_UNAVAILABLE', 409],
    ['VERSION_CONFLICT', 409],
  ] as const)('将顶层业务码 %s 映射为稳定 versionCode，而不是通用 CONFLICT', async (code, status) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      code,
      info: '版本已变化，请刷新后查看',
      error: {
        code: status === 404 ? 'NOT_FOUND' : 'CONFLICT',
        message: '版本已变化，请刷新后查看', retryable: false, action: 'REFRESH', traceId: 'trace-version',
      },
    }), { status, headers: { 'Content-Type': 'application/json' } })));

    const failure = await new HttpArtifactContentDataSource()
      .listVersions('run-1', 'artifact-1')
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ArtifactVersionError);
    expect(failure).toBeInstanceOf(ArtifactContentError);
    expect(failure).toMatchObject({ versionCode: code, status, traceId: 'trace-version' });
  });

  it('历史版本预览/下载走 versions/{versionId} 路径', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('# old version', {
        status: 200, headers: { 'content-type': 'text/markdown; charset=UTF-8' },
      }))
      .mockResolvedValueOnce(new Response('old-file', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const source = new HttpArtifactContentDataSource();

    await expect(source.loadVersionPreview('run-1', 'artifact-1', 'ver-1-0123456789ab', new AbortController().signal))
      .resolves.toEqual({ kind: 'text', content: '# old version' });
    const oldBlob = await source.downloadVersion('run-1', 'artifact-1', 'ver-1-0123456789ab');
    expect(oldBlob.size).toBe(8);
    expect(oldBlob.type).toContain('text/plain');

    expect(fetchMock.mock.calls[0][0]).toBe(
      'http://127.0.0.1:8091/api/v1/artifacts/runs/run-1/artifact-1/versions/ver-1-0123456789ab/preview',
    );
    expect(fetchMock.mock.calls[1][0]).toBe(
      'http://127.0.0.1:8091/api/v1/artifacts/runs/run-1/artifact-1/versions/ver-1-0123456789ab/download',
    );
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ cache: 'no-store' });
  });

  it('POST restore 只返回版本读模型，不把 storageKey/hash 带进前端状态', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      code: '0000',
      data: {
        artifactId: 'artifact-1', versionCount: 3, currentVersionId: 'ver-cur-fedcba654321',
        versions: [
          { versionId: 'ver-2-aaaaaaaaaaaa', index: 2, createdAt: '2026-12-12T10:00:00Z', size: 20, current: false },
          { versionId: 'ver-cur-fedcba654321', index: 3, createdAt: '2026-12-12T10:05:00Z', size: 30, current: true },
        ],
        storageKey: 'secret/key', downloadUrl: 'https://storage.example/file', path: '/private',
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    const restored = await new HttpArtifactContentDataSource()
      .restoreVersion('run-1', 'artifact-1', 'ver-1-0123456789ab');

    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8091/api/v1/artifacts/runs/run-1/artifact-1/versions/ver-1-0123456789ab/restore',
      expect.objectContaining({ method: 'POST', credentials: 'include' }),
    );
    expect(restored).toMatchObject({ artifactId: 'artifact-1', versionCount: 3, currentVersionId: 'ver-cur-fedcba654321' });
    expect(JSON.stringify(restored)).not.toContain('storageKey');
    expect(JSON.stringify(restored)).not.toContain('downloadUrl');
    expect(JSON.stringify(restored)).not.toContain('/private');
  });

  it('网络失败收敛为带版本的稳定错误', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('socket leaked private host')));
    await expect(new HttpArtifactContentDataSource().listVersions('run-1', 'artifact-1'))
      .rejects.toMatchObject({ versionCode: 'NETWORK_ERROR', code: 'NETWORK_ERROR', message: 'NETWORK_ERROR' });
  });
});
