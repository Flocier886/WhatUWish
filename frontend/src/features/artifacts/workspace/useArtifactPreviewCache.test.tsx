import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ArtifactReference } from '@/domain/runtime/types';
import type { ArtifactContentDataSource } from '../gateway/ArtifactContentDataSource';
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
});
