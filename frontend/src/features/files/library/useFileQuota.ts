import { useCallback, useEffect, useState } from 'react';
import { conversationFileApi, type ConversationFileQuota } from '@/gateways/ConversationFileApi';

export type FileQuotaStatus = 'LOADING' | 'READY' | 'ERROR';

interface UseFileQuotaResult {
  quota?: ConversationFileQuota;
  sessionFileCount: number;
  status: FileQuotaStatus;
  error: string;
  refresh(): void;
}

/**
 * 配额只有“每文件上限 / 每会话文件数上限 / 已用量”，没有总量字段；
 * 因此不画伪造的总容量进度条。会话文件数用受控列表页真实计数（上限 50）。
 */
export function useFileQuota(activeSessionId: string, reloadToken: number): UseFileQuotaResult {
  const [quota, setQuota] = useState<ConversationFileQuota>();
  const [sessionFileCount, setSessionFileCount] = useState(0);
  const [status, setStatus] = useState<FileQuotaStatus>('LOADING');
  const [error, setError] = useState('');
  const [localToken, setLocalToken] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setStatus('LOADING');
    setError('');
    const sessionCount = activeSessionId
      ? conversationFileApi.listLibrary({ sessionId: activeSessionId, limit: 50 }, controller.signal)
      : Promise.resolve({ items: [], nextCursor: null });
    void Promise.all([conversationFileApi.quota(controller.signal), sessionCount]).then(([nextQuota, page]) => {
      if (controller.signal.aborted) return;
      setQuota(nextQuota);
      setSessionFileCount(page.items.length);
      setStatus('READY');
    }).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      setStatus('ERROR');
      setError(cause instanceof Error && cause.message.trim() ? cause.message : '无法读取配额。');
    });
    return () => controller.abort();
  }, [activeSessionId, localToken, reloadToken]);

  const refresh = useCallback(() => setLocalToken((value) => value + 1), []);
  return { quota, sessionFileCount, status, error, refresh };
}
