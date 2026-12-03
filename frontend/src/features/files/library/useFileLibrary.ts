import { useCallback, useEffect, useRef, useState } from 'react';
import { isAppError } from '@/gateways/app-error';
import { conversationFileApi, type ConversationFile } from '@/gateways/ConversationFileApi';

export type FileLibraryStatus = 'LOADING' | 'READY' | 'ERROR' | 'FORBIDDEN';

export interface FileLibraryFilters {
  sessionId: string;
  q: string;
}

interface UseFileLibraryResult {
  items: ConversationFile[];
  status: FileLibraryStatus;
  error: string;
  nextCursor: string;
  loadingMore: boolean;
  pageError: string;
  loadMore(): void;
  removeItem(fileId: string): void;
  addItem(file: ConversationFile): void;
}

const PAGE_LIMIT = 24;

function errorMessage(cause: unknown): string {
  return cause instanceof Error && cause.message.trim() ? cause.message : '请求失败，请稍后重试。';
}

function isForbidden(cause: unknown): boolean {
  return isAppError(cause) && (cause.status === 401 || cause.status === 403);
}

function appendUnique(current: ConversationFile[], page: ConversationFile[]): ConversationFile[] {
  const seen = new Set(current.map((file) => file.fileId));
  return [...current, ...page.filter((file) => !seen.has(file.fileId))];
}

/** 文件库筛选与游标；筛选变化丢弃旧页，分页失败保留已加载文件。 */
export function useFileLibrary(filters: FileLibraryFilters, reloadToken: number): UseFileLibraryResult {
  const [items, setItems] = useState<ConversationFile[]>([]);
  const [status, setStatus] = useState<FileLibraryStatus>('LOADING');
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
    void conversationFileApi.listLibrary({
      limit: PAGE_LIMIT,
      sessionId: filters.sessionId || undefined,
      q: filters.q || undefined,
    }, controller.signal).then((page) => {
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
  }, [filters.q, filters.sessionId, reloadToken]);

  const loadMore = useCallback(() => {
    if (!nextCursor || loadingMore) return;
    const seq = requestSeq.current;
    setLoadingMore(true);
    setPageError('');
    void conversationFileApi.listLibrary({
      cursor: nextCursor,
      limit: PAGE_LIMIT,
      sessionId: filters.sessionId || undefined,
      q: filters.q || undefined,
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
  }, [filters.q, filters.sessionId, loadingMore, nextCursor]);

  const removeItem = useCallback((fileId: string) => {
    setItems((current) => current.filter((file) => file.fileId !== fileId));
  }, []);

  const addItem = useCallback((file: ConversationFile) => {
    setItems((current) => {
      if (current.some((item) => item.fileId === file.fileId)) return current;
      return [file, ...current];
    });
  }, []);

  return { items, status, error, nextCursor, loadingMore, pageError, loadMore, removeItem, addItem };
}
