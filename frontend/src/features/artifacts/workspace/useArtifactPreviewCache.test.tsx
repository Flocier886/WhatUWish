import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ArtifactReference } from '@/domain/runtime/types';
import {
  ArtifactContentError, type ArtifactContentDataSource,
} from '../gateway/ArtifactContentDataSource';
import {
  createArtifactPreviewCache, releaseAllCachedPreviews, releaseCachedPreview, useArtifactPreviewCacheEntry,
} from './useArtifactPreviewCache';

const artifact: ArtifactReference = {
  artifactId: 'artifact-a', runId: 'run-a', reference: 'artifact:artifact-a', name: 'a.md',
  artifactType: 'file', visibility: 'VISIBLE', accessState: 'AVAILABLE',
};

function options(cache: ReturnType<typeof createArtifactPreviewCache>, dataSource: ArtifactContentDataSource) {
  return {
    cacheKey: 'run-a::artifact-a', artifact, open: true, supported: true, oversize: false,
    dataSource, cache, refreshToken: 0,
  };
}

const videoArtifact: ArtifactReference = {
  ...artifact,
  name: 'v.mp4',
  preview: { kind: 'video', schemaVersion: 'v1' },
};

function source(overrides: Partial<ArtifactContentDataSource> = {}): ArtifactContentDataSource {
  return {
    loadPreview: vi.fn(),
    download: vi.fn(),
    ...overrides,
  } as unknown as ArtifactContentDataSource;
}

describe('artifact preview cache', () => {
  afterEach(() => vi.restoreAllMocks());

  it('切回同一产物复用 READY，不重复请求', async () => {
    const cache = createArtifactPreviewCache();
    const loadPreview = vi.fn().mockResolvedValue({ kind: 'text', content: '# report' });
    const dataSource = { loadPreview } as unknown as ArtifactContentDataSource;

    const first = renderHook(() => useArtifactPreviewCacheEntry(options(cache, dataSource)));
    await waitFor(() => expect(first.result.current.status).toBe('READY'));
    first.unmount();

    const second = renderHook(() => useArtifactPreviewCacheEntry(options(cache, dataSource)));
    await waitFor(() => expect(second.result.current.status).toBe('READY'));
    expect(second.result.current.value).toEqual({ kind: 'text', content: '# report' });
    expect(loadPreview).toHaveBeenCalledTimes(1);
  });

  it('释放缓存时 revoke 二进制 object URL', () => {
    const cache = createArtifactPreviewCache();
    cache.entries.set('run-a::artifact-a', {
      status: 'READY', value: { kind: 'binary', objectUrl: 'blob:artifact-a' },
    });
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    releaseCachedPreview(cache, 'run-a::artifact-a');
    expect(revoke).toHaveBeenCalledWith('blob:artifact-a');
    expect(cache.entries.size).toBe(0);

    cache.entries.set('run-a::artifact-b', {
      status: 'READY', value: { kind: 'binary', objectUrl: 'blob:artifact-b' },
    });
    releaseAllCachedPreviews(cache);
    expect(revoke).toHaveBeenCalledWith('blob:artifact-b');
    expect(cache.entries.size).toBe(0);
  });

  it('显式刷新收到 304 时保持 READY，不重建也不释放 object URL', async () => {
    const cache = createArtifactPreviewCache();
    const conditional = vi.fn()
      .mockResolvedValueOnce({ status: 'ok', content: { kind: 'binary', blob: new Blob(['a']) }, etag: '"v1"' })
      .mockResolvedValueOnce({ status: 'not-modified' });
    const dataSource = source({ loadPreviewConditional: conditional });
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:v1');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    const { result, rerender } = renderHook(
      ({ token }) => useArtifactPreviewCacheEntry({ ...options(cache, dataSource), artifact: videoArtifact, refreshToken: token }),
      { initialProps: { token: 0 } },
    );
    await waitFor(() => expect(result.current).toMatchObject({
      status: 'READY', value: { kind: 'binary', objectUrl: 'blob:v1' },
    }));

    rerender({ token: 1 });
    await waitFor(() => expect(conditional).toHaveBeenCalledTimes(2));

    expect(conditional.mock.calls[1][3]).toEqual({ ifNoneMatch: '"v1"' });
    expect(result.current).toMatchObject({ status: 'READY', value: { kind: 'binary', objectUrl: 'blob:v1' } });
    expect(createObjectUrl).toHaveBeenCalledTimes(1);
    expect(revoke).not.toHaveBeenCalled();
  });

  it('显式刷新收到 200 时替换内容并释放旧 object URL', async () => {
    const cache = createArtifactPreviewCache();
    const conditional = vi.fn()
      .mockResolvedValueOnce({ status: 'ok', content: { kind: 'binary', blob: new Blob(['a']) }, etag: '"v1"' })
      .mockResolvedValueOnce({ status: 'ok', content: { kind: 'binary', blob: new Blob(['b']) }, etag: '"v2"' });
    const dataSource = source({ loadPreviewConditional: conditional });
    vi.spyOn(URL, 'createObjectURL').mockReturnValueOnce('blob:a').mockReturnValueOnce('blob:b');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    const { result, rerender } = renderHook(
      ({ token }) => useArtifactPreviewCacheEntry({ ...options(cache, dataSource), artifact: videoArtifact, refreshToken: token }),
      { initialProps: { token: 0 } },
    );
    await waitFor(() => expect(result.current).toMatchObject({
      status: 'READY', value: { kind: 'binary', objectUrl: 'blob:a' },
    }));

    rerender({ token: 1 });
    await waitFor(() => expect(result.current).toMatchObject({
      status: 'READY', value: { kind: 'binary', objectUrl: 'blob:b' },
    }));

    await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:a'));
    expect(cache.entries.get('run-a::artifact-a')?.etag).toBe('"v2"');
    expect(revoke).not.toHaveBeenCalledWith('blob:b');
  });

  it('显式刷新失败保留旧内容，不把 READY 打成错误态', async () => {
    const cache = createArtifactPreviewCache();
    const conditional = vi.fn()
      .mockResolvedValueOnce({ status: 'ok', content: { kind: 'text', content: '# old' }, etag: '"v1"' })
      .mockRejectedValueOnce(new ArtifactContentError('NETWORK_ERROR'));
    const dataSource = source({ loadPreviewConditional: conditional });

    const { result, rerender } = renderHook(
      ({ token }) => useArtifactPreviewCacheEntry({ ...options(cache, dataSource), refreshToken: token }),
      { initialProps: { token: 0 } },
    );
    await waitFor(() => expect(result.current).toMatchObject({ status: 'READY', value: { kind: 'text', content: '# old' } }));

    rerender({ token: 1 });
    await waitFor(() => expect(conditional).toHaveBeenCalledTimes(2));
    await act(async () => { await Promise.resolve(); });

    expect(result.current).toMatchObject({ status: 'READY', value: { kind: 'text', content: '# old' } });
  });

  it('二进制且 size 缺失时先 HEAD；超限直接 OVERSIZE 且不发正文 GET', async () => {
    const cache = createArtifactPreviewCache();
    const inspectPreview = vi.fn().mockResolvedValue({ size: 65 * 1024 * 1024 });
    const loadPreview = vi.fn().mockResolvedValue({ kind: 'binary', blob: new Blob(['x']) });
    const dataSource = source({ inspectPreview, loadPreview });

    const { result } = renderHook(() => useArtifactPreviewCacheEntry({
      ...options(cache, dataSource), artifact: videoArtifact,
    }));

    await waitFor(() => expect(result.current.status).toBe('OVERSIZE'));
    expect(result.current.size).toBe(65 * 1024 * 1024);
    expect(inspectPreview).toHaveBeenCalledWith('run-a', 'artifact-a', expect.any(AbortSignal));
    expect(loadPreview).not.toHaveBeenCalled();
    expect(cache.entries.get('run-a::artifact-a')).toEqual({ status: 'OVERSIZE', size: 65 * 1024 * 1024 });
  });

  it('HEAD 大小合法时继续正文 GET', async () => {
    const cache = createArtifactPreviewCache();
    const inspectPreview = vi.fn().mockResolvedValue({ size: 1024 });
    const loadPreview = vi.fn().mockResolvedValue({ kind: 'text', content: '# body' });
    const dataSource = source({ inspectPreview, loadPreview });

    const { result } = renderHook(() => useArtifactPreviewCacheEntry({
      ...options(cache, dataSource), artifact: videoArtifact,
    }));

    await waitFor(() => expect(result.current).toMatchObject({ status: 'READY', value: { kind: 'text', content: '# body' } }));
    expect(inspectPreview).toHaveBeenCalledTimes(1);
    expect(loadPreview).toHaveBeenCalledTimes(1);
  });

  it('HEAD 硬拒绝直接进入对应错误态且不继续正文 GET', async () => {
    const cache = createArtifactPreviewCache();
    const inspectPreview = vi.fn().mockRejectedValue(new ArtifactContentError('FORBIDDEN'));
    const loadPreview = vi.fn().mockResolvedValue({ kind: 'text', content: '# body' });
    const dataSource = source({ inspectPreview, loadPreview });

    const { result } = renderHook(() => useArtifactPreviewCacheEntry({
      ...options(cache, dataSource), artifact: videoArtifact,
    }));

    await waitFor(() => expect(result.current.status).toBe('FORBIDDEN'));
    expect(loadPreview).not.toHaveBeenCalled();
  });

  it('HEAD 不可用（405/5xx/网络）时回退正文 GET', async () => {
    const cache = createArtifactPreviewCache();
    const inspectPreview = vi.fn().mockRejectedValue(new ArtifactContentError('NETWORK_ERROR'));
    const loadPreview = vi.fn().mockResolvedValue({ kind: 'text', content: '# body' });
    const dataSource = source({ inspectPreview, loadPreview });

    const { result } = renderHook(() => useArtifactPreviewCacheEntry({
      ...options(cache, dataSource), artifact: videoArtifact,
    }));

    await waitFor(() => expect(result.current).toMatchObject({ status: 'READY', value: { kind: 'text', content: '# body' } }));
    expect(inspectPreview).toHaveBeenCalledTimes(1);
    expect(loadPreview).toHaveBeenCalledTimes(1);
  });

  it('size 已知或文本 kind 时不做 HEAD', async () => {
    const cache = createArtifactPreviewCache();
    const inspectPreview = vi.fn().mockResolvedValue({ size: 1 });
    const loadPreview = vi.fn().mockResolvedValue({ kind: 'text', content: '# body' });
    const dataSource = source({ inspectPreview, loadPreview });

    const knownVideo: ArtifactReference = { ...videoArtifact, size: 2048 };
    const first = renderHook(() => useArtifactPreviewCacheEntry({
      ...options(cache, dataSource), artifact: knownVideo, cacheKey: 'run-a::known',
    }));
    await waitFor(() => expect(first.result.current.status).toBe('READY'));

    const second = renderHook(() => useArtifactPreviewCacheEntry({
      ...options(cache, dataSource), artifact: { ...artifact, preview: { kind: 'markdown', schemaVersion: 'v1' } },
      cacheKey: 'run-a::text',
    }));
    await waitFor(() => expect(second.result.current.status).toBe('READY'));

    expect(inspectPreview).not.toHaveBeenCalled();
  });

  it('旧数据源无新可选方法时完全回退现有 loadPreview 行为', async () => {
    const cache = createArtifactPreviewCache();
    const loadPreview = vi.fn().mockResolvedValue({ kind: 'text', content: '# old' });
    const dataSource = source({ loadPreview });

    const { result, rerender } = renderHook(
      ({ token }) => useArtifactPreviewCacheEntry({ ...options(cache, dataSource), refreshToken: token }),
      { initialProps: { token: 0 } },
    );
    await waitFor(() => expect(result.current).toMatchObject({ status: 'READY', value: { kind: 'text', content: '# old' } }));

    // 旧工作区刷新会先释放缓存：hook 重新走 LOADING → loadPreview，与改造前一致。
    releaseCachedPreview(cache, 'run-a::artifact-a');
    rerender({ token: 1 });
    await waitFor(() => expect(loadPreview).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.status).toBe('READY'));
  });

  it('刷新竞态：被新 token 取代的旧响应不覆盖当前内容', async () => {
    const cache = createArtifactPreviewCache();
    interface Deferred { resolve(value: unknown): void; reject(error: unknown): void }
    const deferreds: Deferred[] = [];
    const conditional = vi.fn().mockImplementation(() => new Promise((resolve, reject) => {
      deferreds.push({ resolve, reject });
    }));
    const dataSource = source({ loadPreviewConditional: conditional });

    const { result, rerender } = renderHook(
      ({ token }) => useArtifactPreviewCacheEntry({ ...options(cache, dataSource), refreshToken: token }),
      { initialProps: { token: 0 } },
    );

    await act(async () => {
      deferreds[0].resolve({ status: 'ok', content: { kind: 'text', content: '# v1' }, etag: '"v1"' });
    });
    await waitFor(() => expect(result.current).toMatchObject({ status: 'READY', value: { content: '# v1' } }));

    rerender({ token: 1 });
    rerender({ token: 2 });
    const supersededSignal = conditional.mock.calls[1][2] as AbortSignal;
    expect(supersededSignal.aborted).toBe(true);

    await act(async () => {
      deferreds[1].resolve({ status: 'ok', content: { kind: 'text', content: '# stale' }, etag: '"stale"' });
    });
    await act(async () => {
      deferreds[2].resolve({ status: 'not-modified' });
    });

    expect(result.current).toMatchObject({ status: 'READY', value: { content: '# v1' } });
    expect(conditional).toHaveBeenCalledTimes(3);
  });
});
