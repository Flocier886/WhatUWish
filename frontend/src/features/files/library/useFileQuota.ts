import { useCallback, useEffect, useState } from 'react';
import { isAppError } from '@/gateways/app-error';
import { conversationFileApi, type ConversationFileQuota } from '@/gateways/ConversationFileApi';

export type FileQuotaStatus = 'LOADING' | 'READY' | 'ERROR';
/** 当前激活会话作为上传/归档目标的状态；与账户级配额独立。 */
export type FileTargetStatus = 'NONE' | 'LOADING' | 'READY' | 'INVALID' | 'ERROR';

interface UseFileQuotaResult {
  quota?: ConversationFileQuota;
  quotaStatus: FileQuotaStatus;
  quotaError: string;
  sessionFileCount: number;
  targetStatus: FileTargetStatus;
  targetError: string;
  /** 上传/删除成功后同时刷新账户配额与当前会话文件数。 */
  refresh(): void;
  refreshQuota(): void;
  refreshTarget(): void;
}

function errorMessage(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message.trim() ? cause.message : fallback;
}

/** 只有明确“文件会话不存在/不属于当前账号”才收敛为可恢复的失效会话；其它权限错误保留真实原因。 */
function isInvalidFileSession(cause: unknown): boolean {
  return isAppError(cause) && (
    cause.status === 404
    || cause.code === 'FILE_SESSION_FORBIDDEN'
    || cause.code === 'RESOURCE_NOT_FOUND'
    || cause.code === 'NOT_FOUND'
  );
}

/**
 * 账户配额（每文件上限 / 每会话文件数上限 / 已用量）与当前会话目标分开读取：
 * - 配额失败不拖垮已经有效的会话目标；
 * - 旧会话/他人会话失效（FILE_SESSION_FORBIDDEN）不把账户配额标成 ERROR；
 * - 会话文件数通过受控列表页真实计数（上限 50），失效时不伪造为 0 可用。
 */
export function useFileQuota(activeSessionId: string, reloadToken: number): UseFileQuotaResult {
  const [quota, setQuota] = useState<ConversationFileQuota>();
  const [quotaStatus, setQuotaStatus] = useState<FileQuotaStatus>('LOADING');
  const [quotaError, setQuotaError] = useState('');
  const [sessionFileCount, setSessionFileCount] = useState(0);
  const [targetStatus, setTargetStatus] = useState<FileTargetStatus>(activeSessionId ? 'LOADING' : 'NONE');
  const [targetError, setTargetError] = useState('');
  const [quotaToken, setQuotaToken] = useState(0);
  const [targetToken, setTargetToken] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setQuotaStatus('LOADING');
    setQuotaError('');
    void conversationFileApi.quota(controller.signal).then((nextQuota) => {
      if (controller.signal.aborted) return;
      setQuota(nextQuota);
      setQuotaStatus('READY');
    }).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      setQuota(undefined);
      setQuotaStatus('ERROR');
      setQuotaError(errorMessage(cause, '无法读取配额。'));
    });
    return () => controller.abort();
  }, [activeSessionId, quotaToken, reloadToken]);

  useEffect(() => {
    if (!activeSessionId) {
      setSessionFileCount(0);
      setTargetStatus('NONE');
      setTargetError('');
      return;
    }
    const controller = new AbortController();
    setTargetStatus('LOADING');
    setTargetError('');
    setSessionFileCount(0);
    void conversationFileApi.listLibrary({ sessionId: activeSessionId, limit: 50 }, controller.signal).then((page) => {
      if (controller.signal.aborted) return;
      setSessionFileCount(page.items.length);
      setTargetStatus('READY');
    }).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      setSessionFileCount(0);
      if (isInvalidFileSession(cause)) {
        setTargetStatus('INVALID');
        setTargetError(errorMessage(cause, '当前文件会话不存在或已失效。'));
      } else {
        setTargetStatus('ERROR');
        setTargetError(errorMessage(cause, '无法读取当前文件会话。'));
      }
    });
    return () => controller.abort();
  }, [activeSessionId, reloadToken, targetToken]);

  const refresh = useCallback(() => {
    setQuotaToken((value) => value + 1);
    setTargetToken((value) => value + 1);
  }, []);
  const refreshQuota = useCallback(() => setQuotaToken((value) => value + 1), []);
  const refreshTarget = useCallback(() => setTargetToken((value) => value + 1), []);
  return {
    quota, quotaStatus, quotaError, sessionFileCount, targetStatus, targetError,
    refresh, refreshQuota, refreshTarget,
  };
}
