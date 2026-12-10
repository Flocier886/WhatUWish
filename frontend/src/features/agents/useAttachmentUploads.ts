import { useCallback, useEffect, useRef, useState } from 'react';
import { conversationFileApi, type ConversationFile } from '@/gateways/ConversationFileApi';
import { markUploadError, markUploadProgress, markUploadSuccess, markUploadUploading, type UploadAttachmentState } from './uploadQueue';

/** 与 `ConversationFileService` 的 `conversation.files.max-file-bytes` 默认值保持一致（32 MB）。 */
export const MAX_ATTACHMENT_BYTES = 32 * 1024 * 1024;
export const ATTACHMENT_TOO_LARGE_ERROR = '文件超过 32 MB';
export const ATTACHMENT_EMPTY_ERROR = '不能上传空文件';

/** 客户端先挡；服务端仍按同一上限兜底，错误文案由队列项携带。 */
export function validateAttachmentFile(file: File): string | undefined {
  if (file.size > MAX_ATTACHMENT_BYTES) return ATTACHMENT_TOO_LARGE_ERROR;
  if (file.size === 0) return ATTACHMENT_EMPTY_ERROR;
  return undefined;
}

/** 校验类错误不是上传失败，重试没有意义；用户应移除或换文件。 */
export function isAttachmentValidationError(message?: string) {
  return message === ATTACHMENT_TOO_LARGE_ERROR || message === ATTACHMENT_EMPTY_ERROR;
}

/**
 * 管理当前会话的本地上传队列；队列项是临时 UI 状态，成功后才取得服务端 fileId。
 * 空会话（首页）没有上传凭据：附件先进入 `staged`，首次发送时由 uploadPending 用新会话上传。
 */
export function useAttachmentUploads(sessionId: string) {
  const [queue, setQueue] = useState<Record<string, UploadAttachmentState>>({});
  const [order, setOrder] = useState<string[]>([]);
  const current = useRef(queue);
  // 会话切换会递增 epoch；旧上传即便稍后完成，也不能写入新会话的队列。
  const epoch = useRef(0);
  useEffect(() => { current.current = queue; }, [queue]);
  useEffect(() => {
    epoch.current++;
    setQueue({});
    setOrder([]);
  }, [sessionId]);

  /** 上传单个附件并返回服务端元数据；失败时只标记队列项，不抛出。 */
  const performUpload = useCallback(async (id: string, file: File, targetSessionId: string): Promise<ConversationFile | undefined> => {
    const startedAt = epoch.current;
    setQueue((prev) => markUploadUploading(prev, id));
    try {
      const uploaded = await conversationFileApi.upload(targetSessionId, file, (percent) => {
        if (startedAt === epoch.current) setQueue((prev) => markUploadProgress(prev, id, percent));
      });
      if (startedAt === epoch.current) setQueue((prev) => markUploadSuccess(prev, id, uploaded));
      return uploaded;
    } catch (error) {
      if (startedAt === epoch.current) setQueue((prev) => markUploadError(prev, id,
        error instanceof Error ? error.message : '上传失败，请重试。'));
      return undefined;
    }
  }, []);

  const add = useCallback((files: File[]) => {
    const entries = files.map((file) => ({ id: crypto.randomUUID(), file, validationError: validateAttachmentFile(file) }));
    // 空会话没有 upload 凭据：只登记为待发送，任何人都不应因此创建空会话。
    const staged = !sessionId;
    setQueue((prev) => Object.fromEntries([...Object.entries(prev),
      ...entries.map(({ id, file, validationError }) => [id, validationError
        ? { id, file, status: 'error' as const, progress: 0, error: validationError }
        : { id, file, status: staged ? 'staged' as const : 'pending' as const, progress: 0 }]) ]));
    setOrder((prev) => [...prev, ...entries.map((entry) => entry.id)]);
    if (!staged) entries.forEach(({ id, file, validationError }) => {
      if (!validationError) void performUpload(id, file, sessionId);
    });
  }, [performUpload, sessionId]);

  /** 重试沿用原 File 对象；空会话首次发送失败后需传入已创建的会话。校验失败项不会重新上传。 */
  const retry = useCallback((id: string, targetSessionId?: string) => {
    const entry = current.current[id];
    const target = targetSessionId || sessionId;
    if (entry?.status !== 'error' || !target || validateAttachmentFile(entry.file)) return;
    void performUpload(id, entry.file, target);
  }, [performUpload, sessionId]);

  /**
   * 首次发送：把待发送附件上传到目标会话，全部成功才返回 fileIds。
   * 只上传 `staged` 项；失败项由用户点重试，避免重复上传。
   */
  const uploadPending = useCallback(async (targetSessionId: string): Promise<{ ok: boolean; fileIds: string[] }> => {
    const entries = order.map((id) => current.current[id]).filter((entry): entry is UploadAttachmentState => Boolean(entry));
    const readyIds = entries.filter((entry) => entry.status === 'success' && entry.uploadedFile?.status === 'READY')
      .map((entry) => entry.uploadedFile!.fileId);
    const staged = entries.filter((entry) => entry.status === 'staged');
    if (staged.length === 0) return { ok: true, fileIds: readyIds };
    const uploaded = await Promise.all(staged.map((entry) => performUpload(entry.id, entry.file, targetSessionId)));
    if (uploaded.some((item) => !item)) return { ok: false, fileIds: [] };
    const allIds = [...readyIds, ...uploaded.map((item) => item!.fileId)];
    return { ok: true, fileIds: Array.from(new Set(allIds)) };
  }, [order, performUpload]);

  const remove = useCallback((id: string) => {
    setQueue((prev) => { const next = { ...prev }; delete next[id]; return next; });
    setOrder((prev) => prev.filter((item) => item !== id));
  }, []);

  const clearSucceeded = useCallback(() => {
    setQueue((prev) => Object.fromEntries(Object.entries(prev).filter(([, entry]) => entry.status !== 'success')));
    setOrder((prev) => prev.filter((id) => current.current[id]?.status !== 'success'));
  }, []);

  return { queue, order, add, retry, remove, clearSucceeded, uploadPending };
}
