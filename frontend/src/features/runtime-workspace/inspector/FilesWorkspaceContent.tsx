import { AlertCircle, Eye, FileText, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Input, Select, type BadgeTone } from '@/components/ui';
import { ConversationFilePreviewDialog } from '@/features/agents/ConversationFilePreviewDialog';
import { conversationFilePresentation, FileKindIcon } from '@/domain/files/filePresentation';
import { conversationFileApi, type ConversationFile } from '@/gateways/ConversationFileApi';
import type { ReplayLoadState } from '../runtime-workspace-target';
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

type FileSort = 'recent' | 'name' | 'size';

const statusLabels: Record<ConversationFile['status'], string> = {
  READY: '可读取',
  UNAVAILABLE: '暂不可用',
  REMOVED: '已移除',
};

const statusTones: Record<ConversationFile['status'], BadgeTone> = {
  READY: 'success',
  UNAVAILABLE: 'warning',
  REMOVED: 'danger',
};

const sortOptions = [
  { value: 'recent', label: '最近上传' },
  { value: 'name', label: '名称' },
  { value: 'size', label: '大小' },
];

function formatSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function isCredentialError(message?: string): boolean {
  if (!message) return false;
  return /凭据|令牌|登录|401|403/.test(message);
}

function createdAtValue(value: string): number {
  const time = Date.parse(value);
  return Number.isNaN(time) ? 0 : time;
}

/** 排序只在客户端进行；同值时用名称/fileId 兜底，保证顺序稳定。 */
function compareFiles(left: ConversationFile, right: ConversationFile, sort: FileSort): number {
  if (sort === 'name') {
    return left.name.localeCompare(right.name, 'zh-CN') || left.fileId.localeCompare(right.fileId);
  }
  if (sort === 'size') {
    return right.size - left.size
      || left.name.localeCompare(right.name, 'zh-CN')
      || left.fileId.localeCompare(right.fileId);
  }
  return createdAtValue(right.createdAt) - createdAtValue(left.createdAt)
    || right.fileId.localeCompare(left.fileId);
}

function toFileSort(value: string): FileSort {
  return value === 'name' || value === 'size' ? value : 'recent';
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
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<FileSort>('recent');

  const reload = useCallback(() => {
    // D176：无文件访问凭据时直接跳过列表请求，不先发一次再显示空态。
    if (files || hasFileAccess === false) return;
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
  }, [fileApi, files, hasFileAccess, sessionId]);

  useEffect(() => reload(), [reload, attempt]);

  const items = useMemo(() => files ?? loaded, [files, loaded]);
  const normalizedQuery = query.trim().toLowerCase();
  const visibleItems = useMemo(() => {
    const filtered = normalizedQuery
      ? items.filter((file) => file.name.toLowerCase().includes(normalizedQuery))
      : items;
    return [...filtered].sort((left, right) => compareFiles(left, right, sort));
  }, [items, normalizedQuery, sort]);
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

  const summary = normalizedQuery
    ? `${visibleItems.length} / ${items.length} 个文件`
    : `${items.length} 个文件`;

  const controls = <div className={styles.toolbar}>
    <Input variant="search" inputSize="sm" hideLabel label="搜索文件" aria-label="搜索文件"
      placeholder="搜索文件名" value={query} onChange={(event) => setQuery(event.target.value)}
      clearable onClear={() => setQuery('')} containerClassName={styles.searchField} />
    <Select label="排序" hideLabel options={sortOptions} value={sort}
      onChange={(value) => setSort(toFileSort(value))} className={styles.sortField} />
  </div>;

  if (visibleItems.length === 0) {
    return <div className={styles.workspace}>
      {controls}
      <div className={styles.summary} role="status" aria-live="polite"><span>{summary}</span></div>
      <div className={styles.empty}>
        <FileText size={22} />
        <strong>没有匹配的文件</strong>
        <p>换个关键词，或清除搜索查看全部文件。</p>
        <button type="button" className={styles.clearSearch} onClick={() => setQuery('')}>清除搜索</button>
      </div>
    </div>;
  }

  return <div className={styles.workspace}>
    {controls}
    <div className={styles.summary} role="status" aria-live="polite"><span>{summary}</span></div>
    <ul className={styles.list} aria-label="会话文件">
      {visibleItems.map((file) => {
        const presentation = conversationFilePresentation(file);
        return <li key={file.fileId}>
          <span className={styles.icon} data-file-kind={presentation.kind} data-tone={presentation.tone}>
            <FileKindIcon file={file} size={15} />
          </span>
          <span className={styles.copy}>
            <strong>{file.name}</strong>
            <small>{presentation.label} · {formatSize(file.size)}</small>
          </span>
          <Badge tone={statusTones[file.status]} size="sm">{statusLabels[file.status]}</Badge>
          {file.status === 'READY' && file.preview && <button type="button" aria-label={`预览文件 ${file.name}`} title="预览文件" onClick={() => setSelectedFile(file)}>
            <Eye size={15} />
          </button>}
        </li>;
      })}
    </ul>
    <ConversationFilePreviewDialog file={selectedFile} onClose={() => setSelectedFile(undefined)} />
  </div>;
}
