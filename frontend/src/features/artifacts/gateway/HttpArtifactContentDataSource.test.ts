import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/gateways/app-error';
import { ArtifactContentError } from './ArtifactContentDataSource';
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
    expect(new Headers(previewInit.headers).get('Accept')).toBe('text/markdown, text/plain;q=0.9, text/csv, image/png, image/jpeg, image/webp, image/gif, image/bmp, application/pdf, application/vnd.openxmlformats-officedocument.wordprocessingml.document, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/vnd.openxmlformats-officedocument.presentationml.presentation, application/msword');
    expect(previewInit.credentials).toBe('include');

    const downloadMock = vi.fn().mockResolvedValue(new Response(new Blob(['file']), { status: 200 }));
    vi.stubGlobal('fetch', downloadMock);
    const blob = await source.download('run / 1', 'artifact?#1');
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.size).toBeGreaterThan(0);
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
