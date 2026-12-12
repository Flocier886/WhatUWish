import { useEffect, useRef, useState } from 'react';
import type { ArtifactReference } from '@/domain/runtime/types';
import {
  ArtifactContentError, type ArtifactContentDataSource, type ArtifactContentErrorCode,
} from '../gateway/ArtifactContentDataSource';
import type { ArtifactPreviewValue } from '../useArtifactPreview';

export type CachedPreviewStatus = 'IDLE' | 'LOADING' | 'READY' | ArtifactContentErrorCode | 'OVERSIZE' | 'UNSUPPORTED';

export interface CachedPreviewEntry {
  status: CachedPreviewStatus;
  value?: ArtifactPreviewValue;
}

/**
 * T-134：会话内产物预览缓存。
 *
 * - 只缓存已经打开过的产物；切换产物不重复下载，非当前产物不预加载。
 * - 离开产物工作区（组件卸载）时统一 revoke 所有 object URL。
 */
export interface ArtifactPreviewCache {
  entries: Map<string, CachedPreviewEntry>;
}

export function artifactPreviewCacheKey(runId: string | undefined, artifactId: string): string {
  return `${runId ?? ''}::${artifactId}`;
}

export function createArtifactPreviewCache(): ArtifactPreviewCache {
  return { entries: new Map() };
}

export function releaseCachedPreview(cache: ArtifactPreviewCache, key: string): void {
  const entry = cache.entries.get(key);
  if (entry?.value?.kind === 'binary') URL.revokeObjectURL(entry.value.objectUrl);
  cache.entries.delete(key);
}

export function releaseAllCachedPreviews(cache: ArtifactPreviewCache): void {
  [...cache.entries.keys()].forEach((key) => releaseCachedPreview(cache, key));
}

interface UseArtifactPreviewCacheOptions {
  cacheKey: string;
  artifact?: ArtifactReference;
  open: boolean;
  supported: boolean;
  oversize: boolean;
  dataSource: ArtifactContentDataSource;
  cache: ArtifactPreviewCache;
  /** 每次显式刷新递增；工作区同时删除缓存项。 */
  refreshToken: number;
}

function errorCode(error: unknown): ArtifactContentErrorCode {
  return error instanceof ArtifactContentError ? error.code : 'NETWORK_ERROR';
}

export function useArtifactPreviewCacheEntry({
  cacheKey, artifact, open, supported, oversize, dataSource, cache, refreshToken,
}: UseArtifactPreviewCacheOptions): CachedPreviewEntry {
  const [state, setState] = useState<CachedPreviewEntry>(() => cache.entries.get(cacheKey) ?? { status: 'IDLE' });
  const attemptRef = useRef(0);

  useEffect(() => {
    if (!open) {
      setState({ status: 'IDLE' });
      return;
    }
    if (oversize) {
      const entry: CachedPreviewEntry = { status: 'OVERSIZE' };
      cache.entries.set(cacheKey, entry);
      setState(entry);
      return;
    }
    if (!supported) {
      const entry: CachedPreviewEntry = { status: 'UNSUPPORTED' };
      cache.entries.set(cacheKey, entry);
      setState(entry);
      return;
    }
    if (!artifact?.runId) {
      const entry: CachedPreviewEntry = { status: 'UNAVAILABLE' };
      cache.entries.set(cacheKey, entry);
      setState(entry);
      return;
    }
    const cached = cache.entries.get(cacheKey);
    if (cached?.status === 'READY') {
      setState(cached);
      return;
    }

    const attempt = ++attemptRef.current;
    const controller = new AbortController();
    const loading: CachedPreviewEntry = { status: 'LOADING' };
    cache.entries.set(cacheKey, loading);
    setState(loading);

    void dataSource.loadPreview(artifact.runId, artifact.artifactId, controller.signal).then((content) => {
      if (controller.signal.aborted || attemptRef.current !== attempt) return;
      const value: ArtifactPreviewValue = content.kind === 'text'
        ? content
        : { kind: 'binary', objectUrl: URL.createObjectURL(content.blob) };
      const ready: CachedPreviewEntry = { status: 'READY', value };
      cache.entries.set(cacheKey, ready);
      setState(ready);
    }).catch((error: unknown) => {
      if (controller.signal.aborted || attemptRef.current !== attempt) return;
      const failed: CachedPreviewEntry = { status: errorCode(error) };
      cache.entries.set(cacheKey, failed);
      setState(failed);
    });

    return () => {
      controller.abort();
      attemptRef.current += 1;
      if (cache.entries.get(cacheKey)?.status === 'LOADING') cache.entries.delete(cacheKey);
    };
  }, [artifact?.artifactId, artifact?.runId, cache, cacheKey, dataSource, open, oversize, refreshToken, supported]);

  return state;
}
