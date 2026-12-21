import { useCallback, useEffect, useRef, useState } from 'react';
import { conversationFileApi, type ConversationFile, type ConversationFileQuota } from '@/gateways/ConversationFileApi';
import { formatFileSize } from './fileLibraryDisplay';
import type { FileTargetStatus } from './useFileQuota';

export interface FileUploadEntry {
  id: string;
  file: File;
  /** 入队时的目标会话；重试必须沿用，不随 activeSessionId 漂移。 */
  sessionId: string;
  status: 'uploading' | 'error';
  progress: number;
  error?: string;
}

interface UseFileLibraryUploadsOptions {
  targetSessionId: string;
  targetStatus: FileTargetStatus;
  quota?: ConversationFileQuota;
  sessionFileCount: number;
  online: boolean;
  onUploaded(file: ConversationFile): void;
  onNotice(tone: 'success' | 'error' | 'info', title: string): void;
}

interface UseFileLibraryUploadsResult {
  queue: FileUploadEntry[];
  canUpload: boolean;
  uploadDisabledReason: string;
  add(files: File[]): void;
  cancel(id: string): void;
  retry(id: string): void;
  remove(id: string): void;
}

/**
 * 文件库上传队列：使用真实 XHR 进度与 AbortSignal；只有后端返回文件视图才成功。
 * 新上传绑定入队时的激活会话；队列项记录该会话，重试不随 activeSessionId 漂移。
 */
export function useFileLibraryUploads({
  targetSessionId, targetStatus, quota, sessionFileCount, online, onUploaded, onNotice,
}: UseFileLibraryUploadsOptions): UseFileLibraryUploadsResult {
  const [queue, setQueue] = useState<FileUploadEntry[]>([]);
  const queueRef = useRef(queue);
  const controllers = useRef(new Map<string, AbortController>());
  useEffect(() => { queueRef.current = queue; }, [queue]);
  useEffect(() => () => {
    controllers.current.forEach((controller) => controller.abort());
    controllers.current.clear();
  }, []);

  const sessionFull = Boolean(targetStatus === 'READY' && quota && sessionFileCount >= quota.maxFilesPerSession);
  const uploadDisabledReason = !online ? '网络不可用，恢复后再上传。'
    : !targetSessionId || targetStatus === 'NONE' ? '先新建文件会话，再上传文件。'
      : targetStatus === 'LOADING' ? '正在确认文件会话，请稍后。'
        : targetStatus === 'INVALID' ? '当前文件会话已失效，新建文件会话后可上传。'
          : targetStatus === 'ERROR' ? '暂时无法确认文件会话，请重试。'
            : !quota ? '文件配额尚未就绪，请稍后重试。'
              : sessionFull ? `当前会话最多 ${quota.maxFilesPerSession} 个文件，删除文件后再上传。`
                : '';
  const canUpload = uploadDisabledReason === '';

  const updateEntry = useCallback((id: string, update: (entry: FileUploadEntry) => FileUploadEntry) => {
    setQueue((current) => current.map((entry) => entry.id === id ? update(entry) : entry));
  }, []);

  const start = useCallback((entry: FileUploadEntry) => {
    if (!entry.sessionId) return;
    const controller = new AbortController();
    controllers.current.set(entry.id, controller);
    void conversationFileApi.upload(entry.sessionId, entry.file, (percent) => {
      if (controller.signal.aborted) return;
      setQueue((current) => current.map((item) => item.id === entry.id && item.status === 'uploading'
        ? { ...item, progress: percent } : item));
    }, controller.signal).then((uploaded) => {
      controllers.current.delete(entry.id);
      if (controller.signal.aborted) return;
      setQueue((current) => current.filter((item) => item.id !== entry.id));
      onUploaded(uploaded);
      onNotice('success', `已上传 ${entry.file.name}`);
    }).catch((cause: unknown) => {
      controllers.current.delete(entry.id);
      if (controller.signal.aborted) return;
      updateEntry(entry.id, (current) => ({
        ...current,
        status: 'error',
        progress: 0,
        error: cause instanceof Error && cause.message.trim() ? cause.message : '上传失败，请重试。',
      }));
    });
  }, [onNotice, onUploaded, updateEntry]);

  const add = useCallback((files: File[]) => {
    if (!canUpload || !quota) {
      if (uploadDisabledReason) onNotice('error', uploadDisabledReason);
      return;
    }
    const activeCount = queueRef.current.filter((entry) => entry.status === 'uploading').length;
    let slots = Math.max(0, quota.maxFilesPerSession - sessionFileCount - activeCount);
    let tooLarge = 0;
    let overLimit = 0;
    const accepted: FileUploadEntry[] = [];
    files.forEach((file) => {
      if (file.size > quota.maxFileBytes) { tooLarge += 1; return; }
      if (slots <= 0) { overLimit += 1; return; }
      slots -= 1;
      accepted.push({
        id: crypto.randomUUID(),
        file,
        sessionId: targetSessionId,
        status: 'uploading',
        progress: 0,
      });
    });
    if (tooLarge > 0) onNotice('error', `单个文件不超过 ${formatFileSize(quota.maxFileBytes)}。`);
    if (overLimit > 0) onNotice('error', `当前会话最多 ${quota.maxFilesPerSession} 个文件，超出的文件没有上传。`);
    if (accepted.length === 0) return;
    setQueue((current) => [...accepted, ...current]);
    accepted.forEach(start);
  }, [canUpload, onNotice, quota, sessionFileCount, start, targetSessionId, uploadDisabledReason]);

  const cancel = useCallback((id: string) => {
    const entry = queueRef.current.find((item) => item.id === id);
    controllers.current.get(id)?.abort();
    controllers.current.delete(id);
    setQueue((current) => current.filter((item) => item.id !== id));
    if (entry) onNotice('info', `已取消上传 ${entry.file.name}`);
  }, [onNotice]);

  const retry = useCallback((id: string) => {
    const entry = queueRef.current.find((item) => item.id === id);
    if (!entry || entry.status !== 'error' || !quota || !online || !entry.sessionId) return;
    const next = { ...entry, status: 'uploading' as const, progress: 0, error: undefined };
    updateEntry(id, () => next);
    start(next);
  }, [online, quota, start, updateEntry]);

  const remove = useCallback((id: string) => {
    controllers.current.get(id)?.abort();
    controllers.current.delete(id);
    setQueue((current) => current.filter((item) => item.id !== id));
  }, []);

  return { queue, canUpload, uploadDisabledReason, add, cancel, retry, remove };
}
