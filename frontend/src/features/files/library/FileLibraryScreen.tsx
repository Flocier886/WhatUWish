import {
  Download, Eye, File as FileIcon, MoreHorizontal, RefreshCw, Trash2, UploadCloud, X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { CreateSessionResult } from '@/app/providers/types';
import { Badge, Button, Dialog, EmptyState, ErrorState, IconButton, InlineNotice, Input, Select, Skeleton, useToast } from '@/components/ui';
import { LibraryHeader } from '@/components/layout/LibraryHeader';
import { FileKindIcon } from '@/domain/files/filePresentation';
import { conversationFileApi, type ConversationFile } from '@/gateways/ConversationFileApi';
import { isAppError } from '@/gateways/app-error';
import { ConversationFilePreviewDialog } from '@/features/agents/ConversationFilePreviewDialog';
import {
  fileDownloadErrorMessage, fileMatchesLibraryFilters, filePreviewLabel, fileSessionName, formatFileSize, formatFileTime,
  groupFilesBySession, saveFileBlob,
} from './fileLibraryDisplay';
import { useFileLibrary } from './useFileLibrary';
import { useFileLibraryUploads, type FileUploadEntry } from './useFileLibraryUploads';
import { useFileQuota } from './useFileQuota';
import { useOnlineStatus } from './useOnlineStatus';
import styles from './fileLibrary.module.css';

export interface FileLibraryScreenProps {
  sessionTitles: Record<string, string>;
  sessionOptions: { value: string; label: string }[];
  activeSessionId: string;
  /** 签发独立文件会话（POST /conversation-files/sessions），用于旧会话失效/首次进入时恢复上传。 */
  onCreateSession?: () => Promise<CreateSessionResult>;
}

/** V-05：390 只保留拖拽区一个选择入口；窄屏不渲染工具栏重复上传按钮。 */
function useNarrowViewport(): boolean {
  const query = '(max-width: 560px)';
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && Boolean(window.matchMedia?.(query).matches));
  useEffect(() => {
    const media = typeof window === 'undefined' ? undefined : window.matchMedia?.(query);
    if (!media) return;
    const update = () => setNarrow(media.matches);
    update();
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, []);
  return narrow;
}

function statusPresentation(file: ConversationFile): { label: string; tone: 'success' | 'neutral' | 'warning' | 'danger' } {
  if (file.status === 'REMOVED') return { label: '已移除', tone: 'danger' };
  if (file.status === 'UNAVAILABLE') return { label: '不可预览 · 可下载副本', tone: 'warning' };
  if (file.preview) return { label: '可预览', tone: 'success' };
  return { label: '仅可下载', tone: 'neutral' };
}

interface FileActionsProps {
  file: ConversationFile;
  online: boolean;
  onPreview(file: ConversationFile): void;
  onDownload(file: ConversationFile): void;
  onDelete(file: ConversationFile): void;
}

function FileActionMenu({ file, online, onPreview, onDownload, onDelete }: FileActionsProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const firstItemRef = useRef<HTMLButtonElement>(null);
  const canPreview = file.status === 'READY' && Boolean(file.preview) && online;
  const offlineReason = !online ? '网络不可用，恢复后再操作。' : undefined;
  const previewTitle = !online ? offlineReason
    : file.status === 'REMOVED' ? '文件已被移除'
      : !file.preview ? '这个文件仅支持下载，暂不支持在线预览。' : undefined;

  useEffect(() => {
    if (!open) return;
    firstItemRef.current?.focus();
    const onPointerDown = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const choose = (action: () => void) => {
    // C5：菜单项卸载前先把焦点交还触发按钮，下载失败等异步路径不再把焦点落到 BODY。
    triggerRef.current?.focus({ preventScroll: true });
    setOpen(false);
    action();
  };

  return <div ref={wrapRef} className={styles.moreWrap}>
    <IconButton ref={triggerRef} label={`更多操作 ${file.name}`} aria-haspopup="menu" aria-expanded={open}
      onClick={() => setOpen((value) => !value)}><MoreHorizontal size={17} aria-hidden="true" /></IconButton>
    {open && <div role="menu" aria-label={`文件操作 ${file.name}`} className={styles.moreMenu}>
      <button ref={firstItemRef} type="button" role="menuitem" disabled={!canPreview} title={previewTitle}
        onClick={() => choose(() => onPreview(file))}><Eye size={15} aria-hidden="true" />预览</button>
      <button type="button" role="menuitem" disabled={!file.downloadSupported || !online} title={!online ? offlineReason : undefined}
        onClick={() => choose(() => onDownload(file))}><Download size={15} aria-hidden="true" />下载</button>
      <button type="button" role="menuitem" className={styles.menuDanger} disabled={!online} title={offlineReason}
        onClick={() => choose(() => onDelete(file))}><Trash2 size={15} aria-hidden="true" />删除</button>
    </div>}
  </div>;
}

interface FileRowProps extends FileActionsProps {
  file: ConversationFile;
  selected?: boolean;
  detail?: ReactNode;
  buttonRef?(node: HTMLButtonElement | null): void;
}

function FileRow({ file, online, onPreview, onDownload, onDelete, selected, detail, buttonRef }: FileRowProps) {
  const status = statusPresentation(file);
  const canPreview = file.status === 'READY' && Boolean(file.preview) && online;
  const offlineReason = !online ? '网络不可用，恢复后再操作。' : undefined;
  const previewReason = !online ? offlineReason
    : file.status === 'REMOVED' ? '文件已被移除'
      : !file.preview ? '这个文件仅支持下载，暂不支持在线预览。' : undefined;
  const meta = [filePreviewLabel(file), formatFileSize(file.size), formatFileTime(file.createdAt)].filter(Boolean).join(' · ');
  // 可访问名称包含可见名称、类型/大小/日期与状态，避免 label-content-name-mismatch。
  return <li className={styles.fileRow} data-selected={selected ? 'true' : undefined}>
    <span className={styles.fileIcon}><FileKindIcon file={file} size={18} /></span>
    <button ref={buttonRef} type="button" className={styles.fileCopy}
      aria-label={[`打开文件 ${file.name}`, meta, status.label].filter(Boolean).join('，')}
      disabled={!online} title={offlineReason} onClick={() => onPreview(file)}>
      <strong title={file.name}>{file.name}</strong>{' '}
      <small>{meta}</small>
    </button>
    <Badge tone={status.tone} size="sm" className={styles.statusBadge}>{status.label}</Badge>
    <span className={styles.desktopActions}>
      <IconButton label={`预览文件 ${file.name}`} size="sm" disabled={!canPreview} title={previewReason}
        onClick={() => onPreview(file)}><Eye size={16} aria-hidden="true" /></IconButton>
      <IconButton label={`下载文件 ${file.name}`} size="sm" disabled={!file.downloadSupported || !online}
        title={offlineReason} onClick={() => onDownload(file)}><Download size={16} aria-hidden="true" /></IconButton>
      <IconButton label={`删除文件 ${file.name}`} size="sm" disabled={!online} title={offlineReason}
        onClick={() => onDelete(file)}><Trash2 size={16} aria-hidden="true" /></IconButton>
    </span>
    <span className={styles.mobileActions}>
      <FileActionMenu file={file} online={online} onPreview={onPreview} onDownload={onDownload} onDelete={onDelete} />
    </span>
    {detail}
  </li>;
}

function FileInlineDetail({ file, online, sessionName, onPreview, onDownload, onDelete, onClose }: {
  file: ConversationFile;
  online: boolean;
  sessionName: string;
  onPreview(file: ConversationFile): void;
  onDownload(file: ConversationFile): void;
  onDelete(file: ConversationFile): void;
  onClose(): void;
}) {
  const status = statusPresentation(file);
  const offlineReason = !online ? '网络不可用，恢复后再操作。' : undefined;
  const previewable = file.status === 'READY' && Boolean(file.preview);
  const previewTitle = previewable ? undefined
    : file.status === 'REMOVED' ? '文件已被移除' : '这个文件仅支持下载，暂不支持在线预览。';
  return <section className={styles.inlineDetail} aria-label={`文件详情 ${file.name}`}>
    <div className={styles.detailHead}>
      <strong title={file.name}>{file.name}</strong>
      <Badge tone={status.tone} size="sm">{status.label}</Badge>
      <Button size="sm" variant="ghost" onClick={onClose} aria-label={`关闭文件详情 ${file.name}`}>关闭</Button>
    </div>
    <dl className={styles.detailFacts}>
      <div><dt>类型</dt><dd>{filePreviewLabel(file)}</dd></div>
      <div><dt>大小</dt><dd>{formatFileSize(file.size)}</dd></div>
      <div><dt>时间</dt><dd>{formatFileTime(file.createdAt) || '时间未知'}</dd></div>
      <div><dt>来源</dt><dd>{sessionName}</dd></div>
    </dl>
    {!previewable && <p className={styles.detailFallback} role="status">
      {file.status === 'REMOVED' ? '该文件已被移除，不能预览。' : '这个文件仅支持下载，暂不支持在线预览。'}
    </p>}
    <div className={styles.detailActions}>
      <Button size="sm" variant="secondary" disabled={!previewable || !online}
        title={!online ? offlineReason : previewTitle} onClick={() => onPreview(file)}>打开预览</Button>
      <Button size="sm" variant="secondary" disabled={!file.downloadSupported || !online}
        title={!online ? offlineReason : undefined} onClick={() => onDownload(file)}>下载副本</Button>
      <Button size="sm" variant="ghost" disabled={!online} title={offlineReason}
        onClick={() => onDelete(file)} aria-label={`删除详情中的文件 ${file.name}`}>删除</Button>
    </div>
  </section>;
}

function UploadQueue({ queue, retryDisabledReason, onCancel, onRetry, onRemove }: {
  queue: FileUploadEntry[];
  retryDisabledReason: string;
  onCancel(id: string): void;
  onRetry(id: string): void;
  onRemove(id: string): void;
}) {
  if (queue.length === 0) return null;
  return <section className={styles.queue} aria-label="上传队列">
    {queue.map((entry) => <div key={entry.id} className={styles.queueRow} data-status={entry.status}>
      <span className={styles.queueIcon}><FileIcon size={16} aria-hidden="true" /></span>
      <div className={styles.queueCopy}>
        <strong title={entry.file.name}>{entry.file.name}</strong>
        <small>{formatFileSize(entry.file.size)} · {entry.status === 'uploading' ? `正在上传 ${entry.progress}%` : '上传失败'}</small>
        {entry.status === 'uploading'
          ? <progress max={100} value={entry.progress} aria-label={`上传进度 ${entry.file.name}`} />
          : <span className={styles.queueError} role="alert">上传失败：{entry.error || '网络中断，上传未完成'}</span>}
      </div>
      {entry.status === 'uploading'
        ? <Button size="sm" variant="ghost" onClick={() => onCancel(entry.id)} aria-label={`取消上传 ${entry.file.name}`}>取消</Button>
        : <span className={styles.queueActions}>
          <Button size="sm" variant="secondary" disabled={Boolean(retryDisabledReason)}
            title={retryDisabledReason || undefined} onClick={() => onRetry(entry.id)}
            aria-label={`重试上传 ${entry.file.name}`}>重试</Button>
          <IconButton label={`移除上传项 ${entry.file.name}`} size="sm" onClick={() => onRemove(entry.id)}><X size={16} aria-hidden="true" /></IconButton>
        </span>}
    </div>)}
  </section>;
}

/** 文件库：按会话分组、真实上传进度/取消/重试、删除确认与配额；不读存储定位。 */
export function FileLibraryScreen({ sessionTitles, sessionOptions, activeSessionId, onCreateSession }: FileLibraryScreenProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const sessionId = (searchParams.get('session') ?? '').trim();
  const q = (searchParams.get('q') ?? '').trim();
  const [searchDraft, setSearchDraft] = useState(q);
  const [reloadToken, setReloadToken] = useState(0);
  const [previewFile, setPreviewFile] = useState<ConversationFile>();
  const [selectedFileId, setSelectedFileId] = useState<string>();
  const [deleteTarget, setDeleteTarget] = useState<ConversationFile>();
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [archiving, setArchiving] = useState(false);
  const { notify: showToast } = useToast();
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const keepButtonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  const online = useOnlineStatus();
  const narrow = useNarrowViewport();
  const filters = useMemo(() => ({ sessionId, q }), [q, sessionId]);
  const filtersRef = useRef(filters);
  const library = useFileLibrary(filters, reloadToken);
  const quota = useFileQuota(activeSessionId, reloadToken);
  const isFiltered = Boolean(sessionId || q);
  const groups = useMemo(() => groupFilesBySession(library.items), [library.items]);
  const emptyLibrary = library.status === 'READY' && !isFiltered && library.items.length === 0;
  const targetReady = quota.targetStatus === 'READY' && Boolean(activeSessionId);
  const targetTitle = activeSessionId ? sessionTitles[activeSessionId]?.trim() : '';
  // 没有标题时用明确的未命名文案，不再显示“上传到当前会话：会话”这类泛化标签。
  const targetSessionName = targetReady ? (targetTitle || '未命名文件会话') : '';
  const sessionFull = Boolean(targetReady && quota.quota && quota.sessionFileCount >= quota.quota.maxFilesPerSession);
  const quotaReady = quota.quotaStatus === 'READY' && Boolean(quota.quota);
  const retryDisabledReason = !online
    ? '网络不可用，恢复后再重试上传。'
    : quota.targetStatus === 'INVALID' ? '当前文件会话不可用，暂时不能重试上传。'
      : quota.targetStatus === 'ERROR' ? '暂时无法确认文件会话，不能重试上传。'
        : quota.targetStatus === 'LOADING' ? '正在确认文件会话，暂不能重试上传。'
          : quota.targetStatus === 'NONE' ? '先新建文件会话，再重试上传。'
            : !quotaReady ? '文件配额不可用，暂时不能重试上传。' : '';
  const [creatingSession, setCreatingSession] = useState(false);
  const [createSessionError, setCreateSessionError] = useState('');

  useEffect(() => { filtersRef.current = filters; }, [filters]);
  useEffect(() => { setCreateSessionError(''); }, [activeSessionId]);

  const notify = useCallback((tone: 'success' | 'error' | 'info', title: string) => {
    showToast({ tone, title });
  }, [showToast]);
  const uploads = useFileLibraryUploads({
    targetSessionId: activeSessionId,
    targetStatus: quota.targetStatus,
    quota: quota.quota,
    sessionFileCount: quota.sessionFileCount,
    online,
    onUploaded: (file) => {
      // 上传完成时按“当前”筛选判断；筛选外的文件只提示成功并刷新配额，不混入列表。
      if (fileMatchesLibraryFilters(file, filtersRef.current)) library.addItem(file);
      quota.refresh();
    },
    onNotice: notify,
  });

  const createSession = async () => {
    if (!onCreateSession || creatingSession) return;
    setCreatingSession(true);
    setCreateSessionError('');
    try {
      const result = await onCreateSession();
      if (!result.ok) setCreateSessionError(result.message || '新建文件会话失败，请稍后重试。');
    } catch (cause) {
      setCreateSessionError(cause instanceof Error && cause.message.trim()
        ? cause.message : '新建文件会话失败，请稍后重试。');
    } finally {
      setCreatingSession(false);
    }
  };
  const createSessionAction = (variant: 'primary' | 'secondary' = 'secondary') => {
    if (!onCreateSession) return <Link className="wb-route-button" to="/">去对话新建会话</Link>;
    return <Button variant={variant} size="sm" loading={creatingSession} loadingLabel="正在新建…"
      onClick={() => { void createSession(); }}>新建文件会话</Button>;
  };

  useEffect(() => {
    setSearchDraft(q);
  }, [q]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const nextQ = searchDraft.trim();
      if (nextQ === q) return;
      const next = new URLSearchParams(searchParams);
      if (nextQ) next.set('q', nextQ);
      else next.delete('q');
      setSearchParams(next, { replace: true });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [q, searchDraft, searchParams, setSearchParams]);

  const applySession = (value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set('session', value);
    else next.delete('session');
    setSearchParams(next);
  };

  const clearFilters = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('session');
    next.delete('q');
    setSearchParams(next);
    setSearchDraft('');
  };

  // 点击行只做选中并原位展开详情；真正打开预览/下载仍由详情里的动作触发。
  const openFile = (file: ConversationFile) => {
    if (!online) {
      notify('error', '网络不可用，恢复后再预览文件。');
      return;
    }
    setSelectedFileId((current) => current === file.fileId ? undefined : file.fileId);
  };

  const openPreview = (file: ConversationFile) => {
    if (!online) {
      notify('error', '网络不可用，恢复后再预览文件。');
      return;
    }
    if (file.status === 'READY' && file.preview) setPreviewFile(file);
    else notify('error', '这个文件不可预览；仅在允许下载时提供副本。');
  };

  const downloadFile = async (file: ConversationFile) => {
    if (!online) {
      notify('error', '网络不可用，恢复后再下载文件。');
      return;
    }
    if (!file.downloadSupported) return;
    try {
      saveFileBlob(await conversationFileApi.content(file.sessionId, file.fileId, 'download'), file.name);
    } catch (cause) {
      notify('error', fileDownloadErrorMessage(cause));
    }
  };

  /** T-118：当前会话全部下载；空会话、离线和下载中禁用，防止重复请求。 */
  const archiveDisabledReason = !activeSessionId ? '先新建文件会话'
    : !online ? '离线时无法下载'
      : quota.targetStatus === 'LOADING' ? '正在读取会话文件…'
        : quota.targetStatus !== 'READY' ? '当前文件会话不可用'
          : quota.quotaStatus === 'LOADING' ? '正在读取会话文件…'
            : quota.quotaStatus === 'READY' && quota.sessionFileCount === 0 ? '暂无可下载文件'
              : undefined;
  const downloadAll = async () => {
    if (archiving || archiveDisabledReason || !activeSessionId) return;
    setArchiving(true);
    try {
      const archive = await conversationFileApi.archive(activeSessionId);
      if (!archive) {
        notify('info', '这个会话还没有可下载的文件');
        return;
      }
      saveFileBlob(archive.blob, archive.filename);
      notify('success', '已开始下载全部文件。');
    } catch (cause) {
      if (isAppError(cause) && cause.status === 413) {
        if (cause.code === 'FILE_ARCHIVE_FILE_TOO_LARGE') {
          notify('error', '有单个文件超过打包上限，请先单独下载该文件');
        } else if (cause.code === 'FILE_ARCHIVE_TOO_LARGE') {
          notify('error', '文件总量超过下载上限，请先单独下载');
        } else {
          notify('error', '文件超过下载上限，请先单独下载');
        }
      } else if (isAppError(cause) && cause.status === 404) {
        notify('error', '会话不存在或已被删除');
      } else if (isAppError(cause) && (cause.status === 0 || cause.code === 'NETWORK_ERROR')) {
        notify('error', '网络不可用，下载失败，请重试。');
      } else {
        notify('error', fileDownloadErrorMessage(cause));
      }
    } finally {
      setArchiving(false);
    }
  };

  const closeDelete = () => {
    if (deleting) return;
    setDeleteTarget(undefined);
    setDeleteError('');
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const visibleFiles = groups.flatMap((group) => group.files);
    const removedIndex = visibleFiles.findIndex((file) => file.fileId === deleteTarget.fileId);
    const remaining = visibleFiles.filter((file) => file.fileId !== deleteTarget.fileId);
    const focusTarget = removedIndex >= 0 ? remaining[Math.min(removedIndex, remaining.length - 1)] : undefined;
    setDeleting(true);
    setDeleteError('');
    try {
      await conversationFileApi.remove(deleteTarget.sessionId, deleteTarget.fileId);
      library.removeItem(deleteTarget.fileId);
      if (previewFile?.fileId === deleteTarget.fileId) setPreviewFile(undefined);
      if (selectedFileId === deleteTarget.fileId) setSelectedFileId(undefined);
      setDeleteTarget(undefined);
      quota.refresh();
      notify('success', '已删除 1 个文件。来源会话中不再显示。');
      window.setTimeout(() => {
        if (focusTarget) rowRefs.current.get(focusTarget.fileId)?.focus();
        else listRef.current?.focus();
      }, 0);
    } catch {
      setDeleteError('删除失败，请重试。');
    } finally {
      setDeleting(false);
    }
  };

  const sessionSelectOptions = useMemo(() => {
    const options = [{ value: '', label: '全部会话' }, ...sessionOptions];
    if (sessionId && !options.some((option) => option.value === sessionId)) options.push({ value: sessionId, label: '未命名会话' });
    return options;
  }, [sessionId, sessionOptions]);

  const countLabel = library.status === 'READY'
    ? `已加载 ${library.items.length} 个文件${library.items.length > 0 && !library.nextCursor ? '，没有更多了' : ''}`
    : '';
  const quotaLabel = quota.quota
    ? `已用 ${formatFileSize(quota.quota.usedBytes)} · ${quota.quota.usedFiles} 个文件`
    : quota.quotaStatus === 'LOADING' ? '正在读取配额…' : '配额不可用';
  const uploadReason = uploads.uploadDisabledReason;
  const unusedLibrary = emptyLibrary && online && quota.quotaStatus === 'READY'
    && quota.quota?.usedFiles === 0 && quota.quota.usedBytes === 0;
  const showArchive = targetReady && !emptyLibrary
    && !(online && quota.quotaStatus === 'READY' && quota.sessionFileCount === 0);
  const targetNoticeVisible = !emptyLibrary && (quota.targetStatus === 'INVALID' || quota.targetStatus === 'ERROR');

  return <div className={styles.stage}>
    <LibraryHeader title="文件库" description="管理上传给 Agent 的文件；上传后可以在对话里引用。" active="files"
      actions={showArchive && <Button variant="secondary" size="sm" leadingIcon={<Download size={16} aria-hidden="true" />}
        disabled={Boolean(archiveDisabledReason)}
        loading={archiving} loadingLabel="正在打包…"
        title={archiving ? '正在打包下载…' : archiveDisabledReason}
        aria-busy={archiving || undefined}
        onClick={() => { void downloadAll(); }}>全部下载</Button>} />
    <div className={styles.toolbar}>
      <div className={styles.filters} data-empty={unusedLibrary && !searchDraft || undefined}>
        <Input variant="search" aria-label="搜索文件" hideLabel label="搜索文件" placeholder="搜索文件名"
          value={searchDraft} onChange={(event) => setSearchDraft(event.target.value)}
          clearable onClear={() => setSearchDraft('')} inputSize="sm" containerClassName={styles.searchField} />
        <Select label="会话" hideLabel options={sessionSelectOptions} value={sessionId} onChange={applySession}
          placeholder="全部会话" className={styles.filterSelect} />
        {isFiltered && <Button variant="ghost" size="sm" onClick={clearFilters}>清除筛选</Button>}
      </div>
      <div className={styles.quota}>
        {!unusedLibrary && <><span>空间用量</span><strong>{quotaLabel}</strong></>}
        {quota.quota && <small>单个文件上限 {formatFileSize(quota.quota.maxFileBytes)} · 每会话最多 {quota.quota.maxFilesPerSession} 个</small>}
        {sessionFull && <Badge tone="warning" size="sm">会话配额已满</Badge>}
      </div>
      {!narrow && !emptyLibrary && <Button variant="primary" size="sm" leadingIcon={<UploadCloud size={16} />} disabled={!uploads.canUpload}
        title={uploadReason || undefined} onClick={() => fileInputRef.current?.click()}>上传文件</Button>}
      {!emptyLibrary && <span className={styles.resultCount} role="status" aria-live="polite">{countLabel}</span>}
    </div>

    {!online && <div className={styles.noticeWrap}>
      <InlineNotice tone="warning" title="网络不可用">上传、预览和下载暂停；恢复后可以手动重试。</InlineNotice>
    </div>}
    {quota.quotaStatus === 'ERROR' && <div className={styles.noticeWrap}>
      <InlineNotice tone="error" title="无法加载文件配额" actions={
        <Button size="sm" variant="secondary" disabled={!online}
          title={!online ? '网络不可用，恢复后再重试。' : undefined} onClick={quota.refreshQuota}>重试</Button>
      }>{quota.quotaError || '上传前需要读取配额，请重试。'}</InlineNotice>
    </div>}
    {targetNoticeVisible && <div className={styles.noticeWrap}>
      <InlineNotice tone="error"
        title={quota.targetStatus === 'INVALID' ? '当前文件会话不可用' : '无法确认当前文件会话'}
        actions={quota.targetStatus === 'INVALID' ? createSessionAction()
          : <Button size="sm" variant="secondary" disabled={!online}
            title={!online ? '网络不可用，恢复后再重试。' : undefined} onClick={quota.refreshTarget}>重试</Button>}>
        {quota.targetStatus === 'INVALID'
          ? (createSessionError ? `新建文件会话失败：${createSessionError}` : '这个文件会话不存在或不属于当前账号；新建文件会话后即可上传。')
          : (quota.targetError || '无法读取当前文件会话，请重试。')}
      </InlineNotice>
    </div>}

    <section className={styles.uploadZone} data-drag={dragActive ? 'true' : undefined} aria-label="上传文件区"
      onDragOver={(event) => { event.preventDefault(); if (uploads.canUpload) setDragActive(true); }}
      onDragLeave={() => setDragActive(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragActive(false);
        uploads.add(Array.from(event.dataTransfer.files));
      }}>
      <UploadCloud size={22} aria-hidden="true" />
      <div className={styles.uploadCopy}>
        {!narrow && <strong>拖拽文件到这里</strong>}
        {/* 无有效目标时：空库由下方空态给出唯一入口；非空库在本区给出唯一入口，不显示泛化“会话”标签。 */}
        {targetReady
          ? <details className={styles.uploadTarget}>
            <summary title={targetSessionName}><span>上传到当前会话：{targetSessionName}</span></summary>
            <p>{targetSessionName}</p>
          </details>
          : !emptyLibrary && quota.targetStatus === 'NONE'
            ? <div className={styles.uploadTarget}>
              <p>还没有可用的文件会话。先新建文件会话，再上传文件。</p>
              {createSessionAction()}
            </div>
            : !emptyLibrary && quota.targetStatus === 'LOADING'
              ? <p>正在确认文件会话…</p>
              : null}
        {(targetReady || quota.targetStatus === 'LOADING') && uploadReason && <small>{uploadReason}</small>}
      </div>
      {narrow && !emptyLibrary && quota.targetStatus === 'NONE' && onCreateSession
        ? createSessionAction('primary')
        : narrow && !emptyLibrary
          ? <Button variant="primary" size="sm" disabled={!uploads.canUpload} title={uploadReason || undefined}
              onClick={() => fileInputRef.current?.click()}>选择文件</Button>
          : null}
      <input ref={fileInputRef} type="file" multiple className={styles.fileInput} aria-label="选择文件上传"
        onChange={(event) => {
          uploads.add(Array.from(event.target.files ?? []));
          event.target.value = '';
        }} />
    </section>

    <UploadQueue queue={uploads.queue} retryDisabledReason={retryDisabledReason}
      onCancel={uploads.cancel} onRetry={uploads.retry} onRemove={uploads.remove} />

    <div ref={listRef} tabIndex={-1} role="region" aria-label="文件列表"
      className={styles.content} aria-busy={library.status === 'LOADING'}>
      {library.status === 'LOADING' && <div className={styles.loading}><Skeleton variant="list" lines={5} label="正在加载文件…" /></div>}

      {library.status === 'FORBIDDEN' && <ErrorState variant="page" title="无权访问这些文件"
        description="登录状态或空间权限不允许读取这些文件。"
        actions={<Link className="wb-route-button" to="/">返回对话</Link>} />}

      {library.status === 'ERROR' && <ErrorState variant="page" title="无法加载文件"
        description={library.error || '请求没有返回结果，请重试。'}
        actions={<>
          <Button variant="secondary" size="sm" disabled={!online} leadingIcon={<RefreshCw size={15} />}
            title={!online ? '网络不可用，恢复后再重试。' : undefined}
            onClick={() => setReloadToken((value) => value + 1)}>重试</Button>
          <Link className="wb-route-button" to="/">返回对话</Link>
        </>} />}

      {library.status === 'READY' && library.items.length === 0 && (isFiltered
        ? <EmptyState heading="h2" title="没有匹配的文件" description="没有找到符合当前筛选的文件。清除筛选，或换一个会话试试。"
          action={<Button variant="secondary" size="sm" onClick={clearFilters}>清除筛选</Button>} />
        : <EmptyState heading="h2" title="文件库还是空的"
          description={targetReady
            ? '上传后，可以在当前对话里引用这个文件。'
            : quota.targetStatus === 'INVALID'
              ? (createSessionError ? `新建文件会话失败：${createSessionError}` : '当前文件会话已失效，新建文件会话后即可上传。')
              : quota.targetStatus === 'ERROR'
                ? (quota.targetError || '无法读取当前文件会话，请重试。')
                : quota.targetStatus === 'LOADING'
                  ? '正在确认文件会话…'
                  : '新建文件会话后即可上传第一个文件。'}
          action={targetReady
            ? <Button variant="primary" size="sm" disabled={!uploads.canUpload} title={uploadReason || undefined}
              onClick={() => fileInputRef.current?.click()}>上传第一个文件</Button>
            : quota.targetStatus === 'ERROR'
              ? <Button variant="secondary" size="sm" disabled={!online} leadingIcon={<RefreshCw size={15} />}
                title={!online ? '网络不可用，恢复后再重试。' : undefined}
                onClick={quota.refreshTarget}>重试</Button>
              : quota.targetStatus === 'LOADING'
                ? <Button variant="primary" size="sm" disabled title={uploadReason || undefined}>上传第一个文件</Button>
                : createSessionAction('primary')} />)}

      {library.status === 'READY' && library.items.length > 0 && <div className={styles.groups}>
        {groups.map((group) => <section key={group.sessionId} className={styles.group} aria-label={`${fileSessionName(group.sessionId, sessionTitles)} 的文件`}>
          <header className={styles.groupHeader}>
            <h2 title={fileSessionName(group.sessionId, sessionTitles)}>{fileSessionName(group.sessionId, sessionTitles)}</h2>
            <span>{group.files.length} 个文件</span>
            {formatFileTime(group.latestAt) && <small>最近 {formatFileTime(group.latestAt)}</small>}
            <Link to={`/c/${encodeURIComponent(group.sessionId)}`}>查看会话</Link>
          </header>
          <ul className={styles.fileList}>
            {group.files.map((file) => <FileRow key={file.fileId} file={file} online={online}
              selected={selectedFileId === file.fileId}
              buttonRef={(node) => {
                if (node) rowRefs.current.set(file.fileId, node);
                else rowRefs.current.delete(file.fileId);
              }}
              onPreview={openFile} onDownload={(target) => { void downloadFile(target); }} onDelete={setDeleteTarget}
              detail={selectedFileId === file.fileId ? <FileInlineDetail file={file} online={online}
                sessionName={fileSessionName(file.sessionId, sessionTitles)}
                onPreview={openPreview} onDownload={(target) => { void downloadFile(target); }}
                onDelete={setDeleteTarget} onClose={() => setSelectedFileId(undefined)} /> : undefined} />)}
          </ul>
        </section>)}
        {(library.pageError || library.nextCursor) && <div className={styles.pagination}>
          {library.pageError && <p className={styles.pageError} role="alert">{library.pageError}</p>}
          {library.nextCursor && <Button variant="secondary" size="sm" disabled={!online} loading={library.loadingMore}
            title={!online ? '网络不可用，恢复后再加载更多。' : undefined}
            loadingLabel="正在加载…" onClick={library.loadMore}>加载更多</Button>}
        </div>}
      </div>}
    </div>

    <ConversationFilePreviewDialog file={previewFile} onClose={() => setPreviewFile(undefined)} />

    <Dialog open={Boolean(deleteTarget)} onClose={closeDelete} title="删除这个文件？"
      description="从文件库和来源会话中移除；已生成的产物不受影响。" initialFocusRef={keepButtonRef}
      dismissible={!deleting}
      footer={<>
        <Button ref={keepButtonRef} variant="secondary" onClick={closeDelete} disabled={deleting}>保留文件</Button>
        <Button variant="danger" loading={deleting} loadingLabel="正在删除…" onClick={() => { void confirmDelete(); }}>删除文件</Button>
      </>}>
      {deleteTarget && <div className={styles.deleteBody}>
        <p>{deleteTarget.name}</p>
        <p>来源：{fileSessionName(deleteTarget.sessionId, sessionTitles)} · 删除后不能恢复。</p>
        {deleteError && <p className={styles.pageError} role="alert">{deleteError}</p>}
      </div>}
    </Dialog>
  </div>;
}
