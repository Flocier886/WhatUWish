import { useCallback, useEffect, useRef, useState } from 'react';
import { isAppError } from '@/gateways/app-error';
import { artifactLibraryApi, type ArtifactLibraryPage } from './ArtifactLibraryApi';
import type { ArtifactViewV1 } from '../view/ArtifactView';

export type ArtifactLibraryStatus = 'LOADING' | 'READY' | 'ERROR' | 'FORBIDDEN';

export interface ArtifactLibraryFilters {
  type: string;
  sessionId: string;
  q: string;
  createdAfter?: string;
}

interface UseArtifactLibraryResult {
  items: ArtifactViewV1[];
  status: ArtifactLibraryStatus;
  error: string;
  nextCursor: string;
  loadingMore: boolean;
  pageError: string;
  loadMore(): void;
  removeItem(artifactId: string): void;
  removeItems(artifactIds: string[]): void;
}

const PAGE_LIMIT = 24;

function errorMessage(cause: unknown): string {
  return cause instanceof Error && cause.message.trim()
    ? cause.message
    : '请求失败，请稍后重试。';
}

function isForbidden(cause: unknown): boolean {
  return isAppError(cause) && (cause.status === 401 || cause.status === 403);
}

function appendUnique(current: ArtifactViewV1[], page: ArtifactViewV1[]): ArtifactViewV1[] {
  const seen = new Set(current.map((item) => item.artifactId));
  return [...current, ...page.filter((item) => !seen.has(item.artifactId))];
}

/**
 * 筛选条件变化一律丢弃旧游标与旧响应，避免“报告”页的下一页混入新筛选结果。
 * 新请求失败时保留已加载行；分页失败单独记 pageError，不清空列表。
 */
export function useArtifactLibrary(filters: ArtifactLibraryFilters, reloadToken: number): UseArtifactLibraryResult {
  const [items, setItems] = useState<ArtifactViewV1[]>([]);
  const [status, setStatus] = useState<ArtifactLibraryStatus>('LOADING');
  const [error, setError] = useState('');
  const [nextCursor, setNextCursor] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [pageError, setPageError] = useState('');
  const requestSeq = useRef(0);

  useEffect(() => {
    const seq = ++requestSeq.current;
    const controller = new AbortController();
    setStatus('LOADING');
    setError('');
    setNextCursor('');
    setPageError('');
    setLoadingMore(false);
    void artifactLibraryApi.list({
      limit: PAGE_LIMIT,
      type: filters.type || undefined,
      sessionId: filters.sessionId || undefined,
      q: filters.q || undefined,
      createdAfter: filters.createdAfter || undefined,
    }, controller.signal).then((page: ArtifactLibraryPage) => {
      if (controller.signal.aborted || seq !== requestSeq.current) return;
      setItems(page.items);
      setNextCursor(page.nextCursor ?? '');
      setStatus('READY');
    }).catch((cause: unknown) => {
      if (controller.signal.aborted || seq !== requestSeq.current) return;
      setItems([]);
      setNextCursor('');
      setStatus(isForbidden(cause) ? 'FORBIDDEN' : 'ERROR');
      setError(errorMessage(cause));
    });
    return () => controller.abort();
  }, [filters.createdAfter, filters.q, filters.sessionId, filters.type, reloadToken]);

  const loadMore = useCallback(() => {
    if (!nextCursor || loadingMore) return;
    const seq = requestSeq.current;
    setLoadingMore(true);
    setPageError('');
    void artifactLibraryApi.list({
      cursor: nextCursor,
      limit: PAGE_LIMIT,
      type: filters.type || undefined,
      sessionId: filters.sessionId || undefined,
      q: filters.q || undefined,
      createdAfter: filters.createdAfter || undefined,
    }).then((page) => {
      if (seq !== requestSeq.current) return;
      setItems((current) => appendUnique(current, page.items));
      setNextCursor(page.nextCursor ?? '');
    }).catch((cause: unknown) => {
      if (seq !== requestSeq.current) return;
      setPageError(errorMessage(cause));
    }).finally(() => {
      if (seq === requestSeq.current) setLoadingMore(false);
    });
  }, [filters.createdAfter, filters.q, filters.sessionId, filters.type, loadingMore, nextCursor]);

  const removeItem = useCallback((artifactId: string) => {
    setItems((current) => current.filter((item) => item.artifactId !== artifactId));
  }, []);

  const removeItems = useCallback((artifactIds: string[]) => {
    const removed = new Set(artifactIds);
    setItems((current) => current.filter((item) => !removed.has(item.artifactId)));
  }, []);

  return { items, status, error, nextCursor, loadingMore, pageError, loadMore, removeItem, removeItems };
}
