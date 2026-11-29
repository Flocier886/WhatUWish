import { AlertCircle, Eye, FileText, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ConversationFilePreviewDialog } from '@/features/agents/ConversationFilePreviewDialog';
import { conversationFileApi, type ConversationFile } from '@/gateways/ConversationFileApi';
import type { ReplayLoadState } from './RunOverviewPanel';
import styles from './FilesWorkspaceContent.module.css';

export interface FilesWorkspaceContentProps {
  sessionId: string;
  /** 受控数据；不传时组件只读调用 conversationFileApi.list。 */
  files?: ConversationFile[];
  state?: ReplayLoadState;
  error?: string;
  /** W1 可从会话/文件令牌状态注入；false 时显示历史会话说明。 */
  hasFileAccess?: boolean;
  onRetry?(): void;
  fileApi?: { list(sessionId: string): Promise<ConversationFile[]> };
}

const statusLabels: Record<ConversationFile['status'], string> = {
  READY: '可读取',
  UNAVAILABLE: '暂不可用',
  REMOVED: '已移除',
};

function formatSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function isCredentialError(message?: string): boolean {
  if (!message) return false;
  return /凭据|令牌|登录|401|403/.test(message);
}

/** 文件区只读会话输入文件；上传、删除由 Composer 负责。 */
export function FilesWorkspaceContent({
  sessionId, files, state, error, hasFileAccess, onRetry, fileApi = conversationFileApi,
}: FilesWorkspaceContentProps) {
  const [loaded, setLoaded] = useState<ConversationFile[]>([]);
  const [loadState, setLoadState] = useState<ReplayLoadState>(files ? 'READY' : 'LOADING');
  const [loadError, setLoadError] = useState<string>();
  const [credentialMissing, setCredentialMissing] = useState(false);
  const [selectedFile, setSelectedFile] = useState<ConversationFile>();
  const [attempt, setAttempt] = useState(0);

  const reload = useCallback(() => {
    if (files) return;
    let active = true;
    setLoadState('LOADING');
    setLoadError(undefined);
    void fileApi.list(sessionId).then((items) => {
      if (!active) return;
      setLoaded(items);
      setLoadState('READY');
      setCredentialMissing(false);
    }).catch((cause: unknown) => {
      if (!active) return;
      const message = cause instanceof Error ? cause.message : '无法加载会话文件';
      setLoadError(message);
      setCredentialMissing(isCredentialError(message));
      setLoadState('ERROR');
    });
    return () => { active = false; };
  }, [fileApi, files, sessionId]);

  useEffect(() => reload(), [reload, attempt]);

  const items = useMemo(() => files ?? loaded, [files, loaded]);
  const resolvedState: ReplayLoadState = files ? state ?? 'READY' : loadState;
  const resolvedError = files ? error : loadError;
  const accessMissing = hasFileAccess === false || credentialMissing;

  if (accessMissing) {
    return <div className={styles.empty} role="status">
      <FileText size={22} />
      <strong>此历史会话没有文件访问凭据</strong>
      <p>文件仍保留在会话记录中，重新上传后可再次预览。</p>
    </div>;
  }

  if (resolvedState === 'LOADING') {
    return <div className={styles.workspace} aria-busy="true">
      <p className={styles.loadingText} role="status">正在加载会话文件…</p>
      <div className={styles.skeleton}><i /><i /><i /></div>
    </div>;
  }

  if (resolvedState === 'ERROR') {
    return <div className={styles.workspace}>
      <div className={styles.errorBlock} role="alert">
        <AlertCircle size={18} />
        <div><strong>无法加载会话文件</strong><p>{resolvedError || '文件列表没有返回，可重试。'}</p></div>
      </div>
      <button type="button" className={styles.retry} onClick={() => { onRetry?.(); setAttempt((value) => value + 1); }}>
        <RefreshCw size={15} />重试
      </button>
    </div>;
  }

  if (items.length === 0) {
    return <div className={styles.empty} role="status">
      <FileText size={22} />
      <strong>这个会话还没有文件</strong>
      <p>在输入框附件中上传。</p>
    </div>;
  }

  return <div className={styles.workspace}>
    <div className={styles.summary}><strong>会话文件</strong><span>{items.length} 个</span></div>
    <ul className={styles.list} aria-label="会话文件">
      {items.map((file) => <li key={file.fileId}>
        <span className={styles.icon}><FileText size={15} /></span>
        <span className={styles.copy}>
          <strong>{file.name}</strong>
          <small>{file.mimeType} · {formatSize(file.size)}</small>
        </span>
        <span className={`${styles.status} ${styles[file.status.toLowerCase()]}`}>{statusLabels[file.status]}</span>
        {file.status === 'READY' && file.preview && <button type="button" aria-label={`预览文件 ${file.name}`} title="预览文件" onClick={() => setSelectedFile(file)}>
          <Eye size={15} />
        </button>}
      </li>)}
    </ul>
    <ConversationFilePreviewDialog file={selectedFile} onClose={() => setSelectedFile(undefined)} />
  </div>;
}
