import {
  ChevronRight, Download, File, Image as ImageIcon, Link2, Lock, RefreshCw, Trash2, X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type Ref } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Badge, Button, Dialog, EmptyState, ErrorState, IconButton, InlineNotice, Input, Select, Skeleton, useToast, type NoticeTone, type ToastInput } from '@/components/ui';
import { LibraryHeader } from '@/components/layout/LibraryHeader';
import { isAppError } from '@/gateways/app-error';
import type { ArtifactViewV1 } from '../view/ArtifactView';
import { HttpArtifactContentDataSource } from '../gateway/HttpArtifactContentDataSource';
import { saveArtifactBlob, type ArtifactContentDataSource } from '../gateway/ArtifactContentDataSource';
import { ArtifactPreviewContent } from '../ArtifactPreviewContent';
import { artifactTypePresentation } from '../artifactTypePresentation';
import { artifactRendererRegistry } from '../renderers/artifactRenderers';
import { useArtifactDownload } from '../useArtifactDownload';
import { artifactLibraryApi } from './ArtifactLibraryApi';
import {
  artifactRunSourceLabel, artifactSourcePath, artifactTypeLabel, formatArtifactSize, formatArtifactTime,
  isWorkbenchArtifact, sessionName, toArtifactReference,
} from './artifactDisplay';
import { useArtifactLibrary } from './useArtifactLibrary';
import { useOnlineStatus } from './useOnlineStatus';
import styles from './artifactLibrary.module.css';

const TYPE_OPTIONS = [
  { value: 'report', label: '报告' },
  { value: 'table', label: '表格' },
  { value: 'image', label: '图片' },
  { value: 'web_page', label: '网页' },
  // PDF/DOCX 在后端登记为 artifact_type=file，由 preview.kind 区分；不添加不存在的 pdf/docx 筛选项。
  { value: 'file', label: '文件（含 PDF/DOCX）' },
  // 账本把纯文本/TXT 登记为 artifact_type=text；“代码”只是显示语义，不是账本类型。
  { value: 'text', label: '代码' },
];

const RANGE_OPTIONS = [
  { value: '', label: '全部时间' },
  { value: '7d', label: '最近7天' },
  { value: '30d', label: '最近30天' },
];
const RANGE_DAYS: Record<string, number> = { '7d': 7, '30d': 30 };
const BATCH_LIMIT = 50;

export interface ArtifactLibraryScreenProps {
  sessionTitles: Record<string, string>;
  sessionOptions: { value: string; label: string }[];
  /** 测试可注入受控内容源；生产沿用受认证的 run 作用域接口。 */
  dataSource?: ArtifactContentDataSource;
}

type DeepLinkState =
  | { status: 'LOADING'; artifactId: string }
  | { status: 'READY'; artifactId: string; item: ArtifactViewV1 }
  | { status: 'NOT_FOUND'; artifactId: string }
  | { status: 'ERROR'; artifactId: string; message: string }
  | { status: 'OFFLINE'; artifactId: string };

/** 与检查器/对话共用展示身份；未知 preview/MIME 由 artifactTypePresentation 回退 text。 */
function TypeIcon({ item }: { item: ArtifactViewV1 }) {
  const { kind, icon: Icon } = artifactTypePresentation({ preview: item.preview, mimeType: item.mimeType });
  return <span data-artifact-kind={kind}><Icon size={18} aria-hidden="true" /></span>;
}

/** 来源标签只保留人话；未知/内部标识由 artifactRunSourceLabel 统一回退“本次运行”。 */
function humanSourceLabel(provenance?: ArtifactViewV1['provenance']): string {
  return artifactRunSourceLabel(provenance);
}

function artifactBadges(item: ArtifactViewV1): string[] {
  const unavailable = item.access.state !== 'AVAILABLE' || !item.capabilities?.preview || !item.preview;
  return [
    item.primary === true ? '主产物' : '',
    isWorkbenchArtifact(item) ? '图片工作台' : '',
    unavailable && !isWorkbenchArtifact(item) ? '不可预览' : '',
  ].filter(Boolean);
}

function ItemBadges({ item }: { item: ArtifactViewV1 }) {
  const badges = artifactBadges(item);
  return <span className={styles.badges}>
    {badges.map((label) => <Badge key={label} tone={label === '不可预览' ? 'warning' : label === '主产物' ? 'info' : 'neutral'} size="sm">{label}</Badge>)}
  </span>;
}

interface PreviewPanelProps {
  item: ArtifactViewV1;
  sessionTitles: Record<string, string>;
  dataSource: ArtifactContentDataSource;
  online: boolean;
  onClose(): void;
  onDelete(item: ArtifactViewV1): void;
  onNotify(state: ToastInput): void;
  panelRef?: Ref<HTMLElement>;
}

function ArtifactPreviewPanel({ item, sessionTitles, dataSource, online, onClose, onDelete, onNotify, panelRef }: PreviewPanelProps) {
  const workbench = isWorkbenchArtifact(item);
  const reference = useMemo(() => toArtifactReference(item), [item]);
  const sourcePath = artifactSourcePath(item);
  const Renderer = artifactRendererRegistry.resolve(item.preview ?? undefined);
  const available = item.access.state === 'AVAILABLE';
  const previewReady = available && Boolean(item.capabilities?.preview) && Boolean(item.preview) && Boolean(Renderer);
  const canDownload = online && !workbench && available && Boolean(item.capabilities?.download) && Boolean(item.runId);
  const { state: downloadState, download } = useArtifactDownload(dataSource, reference);
  const typeLabel = artifactTypeLabel(item.artifactType, item.preview?.kind);
  const size = formatArtifactSize(item.size);
  const time = formatArtifactTime(item.createdAt);
  const session = sessionName(item.sessionId, sessionTitles);
  const sourceLabel = humanSourceLabel(item.provenance);

  const copyName = async () => {
    if (typeof navigator === 'undefined' || !navigator.clipboard) {
      onNotify({ tone: 'error', title: '复制失败，请手动选择名称' });
      return;
    }
    try {
      await navigator.clipboard.writeText(item.name);
      onNotify({ tone: 'success', title: '已复制名称' });
    } catch {
      onNotify({ tone: 'error', title: '复制失败，请手动选择名称' });
    }
  };

  return <section ref={panelRef} className={styles.preview} aria-label="产物预览" data-testid="artifact-preview-panel">
    <header className={styles.previewHeader}>
      <span className={styles.previewIcon}><TypeIcon item={item} /></span>
      <div className={styles.previewIdentity}>
        <h2 title={item.name}>{item.name}</h2>
        <p>{[typeLabel, size, time].filter(Boolean).join(' · ')}</p>
        <p title={session}>{session}</p>
        <p data-artifact-provenance>来源：{sourceLabel}</p>
      </div>
      <div className={styles.previewHeaderActions}>
        <IconButton label="复制名称" size="sm" onClick={() => { void copyName(); }}><Link2 size={16} aria-hidden="true" /></IconButton>
        <IconButton label="关闭预览" size="sm" onClick={onClose}><X size={17} aria-hidden="true" /></IconButton>
      </div>
    </header>

    <div className={styles.previewBody}>
      {!online && <p className={styles.offlineHint} role="status">网络不可用，恢复后可预览和下载。</p>}

      {workbench && <div className={styles.previewFallback}>
        <ImageIcon size={24} aria-hidden="true" />
        <h3>在图片生成中打开</h3>
        <p>这是图片工作台产物，不能在本页内联预览。</p>
        <Link className={styles.primaryLink} to="/images">在图片生成中打开</Link>
      </div>}

      {!workbench && !available && <div className={styles.previewFallback} role="status">
        <Lock size={24} aria-hidden="true" />
        <h3>这个文件暂时无法预览</h3>
        <p>{item.access.missingMessage || (item.access.missingReason === 'DELETED' ? '产物已被删除。' : '服务端未返回原因。')}</p>
        <div className={styles.fallbackActions}>
          {canDownload && <Button size="sm" variant="secondary" leadingIcon={<Download size={15} />}
            loading={downloadState === 'LOADING'} onClick={() => { void download(); }}>下载副本</Button>}
          {sourcePath && <Link className={styles.secondaryLink} to={sourcePath}>查看来源</Link>}
        </div>
      </div>}

      {!workbench && available && !previewReady && <div className={styles.previewFallback} role="status">
        <File size={24} aria-hidden="true" />
        <h3>这个文件暂时无法预览</h3>
        <p>{item.preview ? '当前客户端不支持这种格式，需要下载后打开。' : '这个格式暂不支持在线预览，需要下载后打开。'}</p>
        <div className={styles.fallbackActions}>
          {canDownload && <Button size="sm" variant="secondary" leadingIcon={<Download size={15} />}
            loading={downloadState === 'LOADING'} onClick={() => { void download(); }}>下载副本</Button>}
        </div>
      </div>}

      {!workbench && previewReady && online && <ArtifactPreviewContent artifact={reference} dataSource={dataSource} className={styles.previewContent} scrollRegionLabel="产物预览内容" />}

      {!workbench && previewReady && !online && <div className={styles.previewFallback} role="status">
        <Lock size={24} aria-hidden="true" />
        <h3>网络不可用，暂不能预览</h3>
        <p>已加载的产物信息仍可查看；恢复网络后再打开预览或下载。</p>
      </div>}

      {downloadState === 'ERROR' && <p className={styles.downloadError} role="alert">下载失败，请重试。</p>}
    </div>

    <footer className={styles.previewFooter}>
      {canDownload && <Button size="sm" variant="secondary" leadingIcon={<Download size={15} />}
        loading={downloadState === 'LOADING'} onClick={() => { void download(); }}>下载副本</Button>}
      {!workbench && sourcePath && <Link className={styles.footerLink} to={sourcePath}>查看来源</Link>}
      <span className={styles.footerSpacer} />
      <Button size="sm" variant="ghost" className={styles.dangerAction} leadingIcon={<Trash2 size={15} />}
        disabled={!online} title={!online ? '网络不可用，恢复后再删除。' : undefined}
        aria-label={`删除产物 ${item.name}`} onClick={() => onDelete(item)}>删除</Button>
    </footer>
  </section>;
}

/** 产物库内容屏：URL 即筛选真相；列表与右侧常驻预览各自滚动。 */
export function ArtifactLibraryScreen({ sessionTitles, sessionOptions, dataSource }: ArtifactLibraryScreenProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const type = (searchParams.get('type') ?? '').trim();
  const sessionId = (searchParams.get('session') ?? '').trim();
  const q = (searchParams.get('q') ?? '').trim();
  const rawRange = (searchParams.get('range') ?? '').trim();
  const range = rawRange in RANGE_DAYS ? rawRange : '';
  const artifactParam = (searchParams.get('artifact') ?? '').trim();
  const createdAfter = useMemo(() => {
    const days = RANGE_DAYS[range];
    return days ? new Date(Date.now() - days * 86400000).toISOString() : undefined;
  }, [range]);
  const [searchDraft, setSearchDraft] = useState(q);
  const [selectedId, setSelectedId] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [reloadToken, setReloadToken] = useState(0);
  const [deleteTarget, setDeleteTarget] = useState<ArtifactViewV1>();
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [batchDownloading, setBatchDownloading] = useState(false);
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [batchDeleteError, setBatchDeleteError] = useState('');
  const [batchFeedback, setBatchFeedback] = useState<{ tone: NoticeTone; text: string }>();
  const [deepLink, setDeepLink] = useState<DeepLinkState>();
  const [detailToken, setDetailToken] = useState(0);
  const online = useOnlineStatus();
  const { notify } = useToast();
  const searchRef = useRef<HTMLInputElement>(null);
  const keepButtonRef = useRef<HTMLButtonElement>(null);
  const batchCancelRef = useRef<HTMLButtonElement>(null);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const listPaneRef = useRef<HTMLElement>(null);
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  const deepLinkRef = useRef<DeepLinkState | undefined>(undefined);
  const detailRequestRef = useRef<{ artifactId: string; controller: AbortController } | null>(null);
  const previewPanelRef = useRef<HTMLElement>(null);
  const contentSource = useMemo(() => dataSource ?? new HttpArtifactContentDataSource(), [dataSource]);
  const filters = useMemo(() => ({ type, sessionId, q, createdAfter }), [createdAfter, q, sessionId, type]);
  const library = useArtifactLibrary(filters, reloadToken);
  const deepLinkItem = deepLink?.status === 'READY' && deepLink.artifactId === artifactParam ? deepLink.item : undefined;
  const selected = library.items.find((item) => item.artifactId === selectedId) ?? deepLinkItem;
  const selectedInList = Boolean(selected && library.items.some((item) => item.artifactId === selected.artifactId));
  const selectedItems = useMemo(
    () => library.items.filter((item) => selectedIds.has(item.artifactId)),
    [library.items, selectedIds],
  );
  const selectedCount = selectedItems.length;
  const allPageSelected = library.items.length > 0 && selectedCount === library.items.length;
  const someSelected = selectedCount > 0 && !allPageSelected;
  const overBatchLimit = selectedCount > BATCH_LIMIT;
  const isFiltered = Boolean(type || sessionId || q || range);

  // 库页在 390 下选中行后详情可能落在首屏外；把内联详情滚入视口，键盘/触屏用户都能直接看到。
  useEffect(() => {
    if (!selectedId) return;
    const panel = previewPanelRef.current;
    if (typeof panel?.scrollIntoView === 'function') {
      panel.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [selectedId]);

  const updateDeepLink = useCallback((next: DeepLinkState | undefined) => {
    deepLinkRef.current = next;
    setDeepLink(next);
  }, []);

  useEffect(() => {
    setSearchDraft(q);
  }, [q]);

  // 筛选、重载或分页游标变化时清空勾选，避免批量操作落在已不可见的旧页行上。
  useEffect(() => {
    setSelectedIds(new Set());
    setBatchFeedback(undefined);
  }, [createdAfter, q, sessionId, type, reloadToken, library.nextCursor]);

  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someSelected;
  }, [someSelected]);

  // 搜索防抖只更新 URL；URL 变化再统一重置游标与列表。
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const nextQ = searchDraft.trim();
      if (nextQ === q) return;
      const next = new URLSearchParams(searchParams);
      if (nextQ) next.set('q', nextQ);
      else next.delete('q');
      next.delete('artifact');
      setSearchParams(next, { replace: true });
      setSelectedId('');
    }, 180);
    return () => window.clearTimeout(timer);
  }, [q, searchDraft, searchParams, setSearchParams]);

  // 卸载时中止当前详情请求；StrictMode 的重放会由下方 effect 重新发起（不依赖 LOADING 文案）。
  useEffect(() => () => {
    detailRequestRef.current?.controller.abort();
    detailRequestRef.current = null;
  }, []);

  // 深链详情只随 URL/重试/在线状态变化；列表分页或重载不得 abort 详情请求。
  useEffect(() => {
    const active = detailRequestRef.current;
    const abortActive = () => {
      active?.controller.abort();
      if (detailRequestRef.current === active) detailRequestRef.current = null;
    };

    if (!artifactParam) {
      abortActive();
      updateDeepLink(undefined);
      return;
    }
    const current = deepLinkRef.current;
    if (!online) {
      abortActive();
      if (current?.artifactId === artifactParam && current.status === 'READY') return;
      updateDeepLink({ status: 'OFFLINE', artifactId: artifactParam });
      return;
    }
    if (active?.artifactId === artifactParam) return;
    abortActive();
    if (current?.artifactId === artifactParam && current.status !== 'OFFLINE' && current.status !== 'LOADING') return;

    const controller = new AbortController();
    detailRequestRef.current = { artifactId: artifactParam, controller };
    const settle = () => {
      if (detailRequestRef.current?.controller === controller) detailRequestRef.current = null;
    };
    updateDeepLink({ status: 'LOADING', artifactId: artifactParam });
    void artifactLibraryApi.detail(artifactParam, controller.signal).then((item) => {
      if (controller.signal.aborted) return;
      settle();
      updateDeepLink({ status: 'READY', artifactId: artifactParam, item });
    }).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      settle();
      if (isAppError(cause) && cause.status === 404) {
        updateDeepLink({ status: 'NOT_FOUND', artifactId: artifactParam });
        return;
      }
      updateDeepLink({
        status: 'ERROR',
        artifactId: artifactParam,
        message: cause instanceof Error && cause.message.trim() ? cause.message : '无法加载这个产物。',
      });
    });
  }, [artifactParam, detailToken, online, updateDeepLink]);

  // 列表命中只负责选中；与详情请求解耦，列表刷新不会中止详情。
  useEffect(() => {
    if (!artifactParam) return;
    if (library.items.some((item) => item.artifactId === artifactParam)) {
      setSelectedId(artifactParam);
      return;
    }
    setSelectedId('');
  }, [artifactParam, library.items]);

  const applyFilter = (key: 'type' | 'session' | 'range', value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete('artifact');
    setSearchParams(next);
    setSelectedId('');
    setSelectedIds(new Set());
  };

  const clearFilters = () => {
    const next = new URLSearchParams(searchParams);
    ['type', 'session', 'q', 'range', 'artifact'].forEach((key) => next.delete(key));
    setSearchParams(next);
    setSearchDraft('');
    setSelectedId('');
    setSelectedIds(new Set());
    window.requestAnimationFrame(() => searchRef.current?.focus());
  };

  const toggleItemSelection = (artifactId: string) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(artifactId)) next.delete(artifactId);
      else next.add(artifactId);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (allPageSelected) {
      setSelectedIds(new Set());
      return;
    }
    setSelectedIds(new Set(library.items.map((item) => item.artifactId)));
  };

  const runBatchDownload = async () => {
    if (selectedCount === 0 || overBatchLimit || !online || batchDownloading) return;
    const ids = selectedItems.map((item) => item.artifactId);
    setBatchDownloading(true);
    setBatchFeedback(undefined);
    try {
      const blob = await artifactLibraryApi.batchDownload(ids);
      saveArtifactBlob(blob, 'artifacts.zip');
      setBatchFeedback({ tone: 'success', text: `已下载 ${ids.length} 个产物。` });
    } catch (cause) {
      const message = cause instanceof Error && cause.message.trim() ? cause.message : '批量下载失败，请重试。';
      setBatchFeedback({ tone: 'error', text: `批量下载失败：${message}` });
    } finally {
      setBatchDownloading(false);
    }
  };

  const openBatchDelete = () => {
    if (selectedCount === 0 || overBatchLimit || !online || batchDeleting) return;
    setBatchDeleteError('');
    setBatchDeleteOpen(true);
  };

  const closeBatchDelete = () => {
    if (batchDeleting) return;
    setBatchDeleteOpen(false);
    setBatchDeleteError('');
  };

  const confirmBatchDelete = async () => {
    if (selectedCount === 0 || batchDeleting) return;
    const ids = selectedItems.map((item) => item.artifactId);
    setBatchDeleting(true);
    setBatchDeleteError('');
    try {
      const result = await artifactLibraryApi.batchDelete(ids);
      library.removeItems(ids);
      setSelectedIds(new Set());
      if (selectedId && ids.includes(selectedId)) setSelectedId('');
      if (deepLinkRef.current && ids.includes(deepLinkRef.current.artifactId)) updateDeepLink(undefined);
      if (artifactParam && ids.includes(artifactParam)) {
        const next = new URLSearchParams(searchParams);
        next.delete('artifact');
        setSearchParams(next, { replace: true });
      }
      setBatchDeleteOpen(false);
      if (result.notFound > 0) {
        setBatchFeedback({ tone: 'warning', text: `已删除 ${result.deleted} 个产物，${result.notFound} 个不存在或已删除。` });
      } else {
        setBatchFeedback({ tone: 'success', text: `已删除 ${result.deleted} 个产物。历史回放会显示为已删除。` });
      }
      window.setTimeout(() => listPaneRef.current?.focus(), 0);
    } catch (cause) {
      const message = cause instanceof Error && cause.message.trim() ? cause.message : '批量删除失败，请重试。';
      setBatchDeleteError(`批量删除失败：${message}`);
    } finally {
      setBatchDeleting(false);
    }
  };

  const closeDelete = () => {
    if (deleting) return;
    setDeleteTarget(undefined);
    setDeleteError('');
  };

  const clearArtifactParam = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('artifact');
    setSearchParams(next, { replace: true });
    setSelectedId('');
    updateDeepLink(undefined);
  };

  const retryDeepLink = () => {
    updateDeepLink(undefined);
    setDetailToken((value) => value + 1);
  };

  const selectRow = (artifactId: string) => {
    setSelectedId(artifactId);
    if (!artifactParam) return;
    const next = new URLSearchParams(searchParams);
    next.delete('artifact');
    setSearchParams(next, { replace: true });
    updateDeepLink(undefined);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const removedId = deleteTarget.artifactId;
    const removedIndex = library.items.findIndex((item) => item.artifactId === removedId);
    const remaining = library.items.filter((item) => item.artifactId !== removedId);
    const focusTarget = removedIndex >= 0 ? remaining[Math.min(removedIndex, remaining.length - 1)] : undefined;
    setDeleting(true);
    setDeleteError('');
    try {
      await artifactLibraryApi.remove(removedId);
      library.removeItem(removedId);
      setSelectedIds((current) => {
        if (!current.has(removedId)) return current;
        const next = new Set(current);
        next.delete(removedId);
        return next;
      });
      if (selectedId === removedId) setSelectedId('');
      if (deepLinkRef.current?.artifactId === removedId) updateDeepLink(undefined);
      if (artifactParam === removedId) {
        const next = new URLSearchParams(searchParams);
        next.delete('artifact');
        setSearchParams(next, { replace: true });
      }
      setDeleteTarget(undefined);
      notify({ tone: 'success', title: '已删除 1 个产物。历史回放会显示为已删除。' });
      window.setTimeout(() => {
        if (focusTarget) rowRefs.current.get(focusTarget.artifactId)?.focus();
        else listPaneRef.current?.focus();
      }, 0);
    } catch {
      setDeleteError('删除失败，请重试。');
    } finally {
      setDeleting(false);
    }
  };

  const typeOptions = useMemo(() => {
    const options = [{ value: '', label: '全部类型' }, ...TYPE_OPTIONS];
    if (type && !options.some((option) => option.value === type)) options.push({ value: type, label: artifactTypeLabel(type) });
    return options;
  }, [type]);
  const sessionSelectOptions = useMemo(() => {
    const options = [{ value: '', label: '全部会话' }, ...sessionOptions];
    if (sessionId && !options.some((option) => option.value === sessionId)) options.push({ value: sessionId, label: '会话' });
    return options;
  }, [sessionId, sessionOptions]);

  const countLabel = library.status === 'READY'
    ? `已加载 ${library.items.length} 个产物${library.items.length > 0 && !library.nextCursor ? '，没有更多了' : ''}`
    : '';

  return <div className={styles.stage}>
    <LibraryHeader title="产物库" description="找回任务生成的报告、表格和图片；不用回翻对话。" active="artifacts" />
    <div className={styles.toolbar}>
      <div className={styles.filters}>
        <Input ref={searchRef} variant="search" aria-label="搜索产物" hideLabel label="搜索产物"
          placeholder="搜索名称或摘要" value={searchDraft} onChange={(event) => setSearchDraft(event.target.value)}
          clearable onClear={() => setSearchDraft('')} inputSize="sm" containerClassName={styles.searchField} />
        <Select label="类型" hideLabel options={typeOptions} value={type} onChange={(value) => applyFilter('type', value)}
          placeholder="全部类型" className={styles.filterSelect} />
        <Select label="会话" hideLabel options={sessionSelectOptions} value={sessionId}
          onChange={(value) => applyFilter('session', value)} placeholder="全部会话" className={styles.filterSelect} />
        <Select label="时间范围" hideLabel options={RANGE_OPTIONS} value={range}
          onChange={(value) => applyFilter('range', value)} placeholder="全部时间" className={styles.filterSelect} />
        {isFiltered && <Button variant="ghost" size="sm" onClick={clearFilters}>清除筛选</Button>}
      </div>
      <span className={styles.resultCount} role="status" aria-live="polite">{countLabel}</span>
    </div>

    {!online && <div className={styles.noticeWrap}>
      <InlineNotice tone="warning" title="网络不可用">已加载的产物仍可查看；预览、下载与加载更多恢复后可用。</InlineNotice>
    </div>}

    <div className={styles.body}>
      <section ref={listPaneRef} tabIndex={-1} className={styles.listPane} aria-label="产物列表" aria-busy={library.status === 'LOADING'}>
        {library.status === 'LOADING' && <div className={styles.loading}><Skeleton variant="list" lines={6} label="正在加载产物…" /></div>}

        {library.status === 'FORBIDDEN' && <ErrorState variant="page" title="无权访问这些产物"
          description="登录状态或空间权限不允许读取这些文件。"
          actions={<Link className="wb-route-button" to="/">返回对话</Link>} />}

        {library.status === 'ERROR' && <ErrorState variant="page" title="无法加载产物"
          description={library.error || '请求没有返回结果，请重试。'}
          actions={<>
            <Button variant="secondary" size="sm" disabled={!online} leadingIcon={<RefreshCw size={15} />}
              title={!online ? '网络不可用，恢复后再重试。' : undefined}
              onClick={() => setReloadToken((value) => value + 1)}>重试</Button>
            <Link className="wb-route-button" to="/">返回对话</Link>
          </>} />}

        {library.status === 'READY' && library.items.length === 0 && (isFiltered
          ? <EmptyState heading="h2" title="没有匹配的产物" description="没有找到符合当前筛选的产物。清除筛选，或换一个类型试试。"
            action={<Button variant="secondary" size="sm" onClick={clearFilters}>清除筛选</Button>} />
          : <EmptyState heading="h2" title="产物库还是空的" description="发起一个任务，报告、表格和图片会在这里按时间出现。"
            action={<Link className="wb-route-button wb-route-button-primary" to="/">去发起任务</Link>} />)}

        {!selectedInList && artifactParam && deepLink && deepLink.artifactId === artifactParam && <div className={styles.deepLinkWrap}>
          {deepLink.status === 'READY' && <ArtifactPreviewPanel item={deepLink.item} sessionTitles={sessionTitles}
            dataSource={contentSource} online={online} onClose={clearArtifactParam} onDelete={setDeleteTarget} onNotify={notify}
            panelRef={previewPanelRef} />}
          {deepLink.status === 'LOADING' && <div className={styles.loading}>
            <Skeleton variant="list" lines={4} label="正在加载产物…" />
          </div>}
          {deepLink.status === 'NOT_FOUND' && <EmptyState heading="h2" compact tone="warning"
            title="这个产物不存在或已删除"
            description="链接可能来自已删除的产物，或它不属于当前账号。列表仍可继续使用。"
            action={<Button variant="secondary" size="sm" onClick={clearArtifactParam}>查看列表</Button>} />}
          {deepLink.status === 'ERROR' && <ErrorState variant="inline" title="无法加载这个产物"
            description={deepLink.message}
            actions={<Button variant="secondary" size="sm" disabled={!online}
              title={!online ? '网络不可用，恢复后再重试。' : undefined}
              onClick={retryDeepLink}>重试</Button>} />}
          {deepLink.status === 'OFFLINE' && <EmptyState heading="h2" compact tone="warning"
            title="网络不可用"
            description="这个产物的链接已保留；恢复网络后可继续加载预览。"
            action={<Button variant="secondary" size="sm" disabled onClick={retryDeepLink}>重试</Button>} />}
        </div>}

        {library.status === 'READY' && library.items.length > 0 && <div className={styles.selectionBar} role="group" aria-label="批量操作">
          <label className={styles.selectAll}>
            <input ref={selectAllRef} type="checkbox" checked={allPageSelected}
              onChange={toggleSelectAll} disabled={!online || batchDeleting} />
            <span>全选当前页</span>
          </label>
          <span className={styles.selectionCount} role="status" aria-live="polite">
            {selectedCount > 0 ? `已选 ${selectedCount} 个` : `共 ${library.items.length} 个，勾选后可批量下载或删除`}
          </span>
          {selectedCount > 0 && <div className={styles.batchActions}>
            <Button size="sm" variant="secondary" leadingIcon={<Download size={15} />}
              disabled={selectedCount === 0 || overBatchLimit || !online || batchDownloading || batchDeleting}
              loading={batchDownloading} loadingLabel="正在打包…"
              title={!online ? '网络不可用，恢复后再下载。' : overBatchLimit ? `一次最多批量下载 ${BATCH_LIMIT} 个产物。` : undefined}
              onClick={() => { void runBatchDownload(); }}>批量下载</Button>
            <Button size="sm" variant="ghost" className={styles.dangerAction} leadingIcon={<Trash2 size={15} />}
              disabled={selectedCount === 0 || overBatchLimit || !online || batchDeleting || batchDownloading}
              title={!online ? '网络不可用，恢复后再删除。' : overBatchLimit ? `一次最多批量删除 ${BATCH_LIMIT} 个产物。` : undefined}
              onClick={openBatchDelete}>批量删除</Button>
          </div>}
        </div>}
        {overBatchLimit && <p className={styles.batchHint} role="alert">一次最多批量操作 {BATCH_LIMIT} 个产物，请减少选择后再试。</p>}
        {batchFeedback && <div className={styles.batchFeedback}>
          <InlineNotice tone={batchFeedback.tone} title={batchFeedback.text} onDismiss={() => setBatchFeedback(undefined)} />
        </div>}

        {library.status === 'READY' && library.items.length > 0 && <ul className={styles.rows} aria-label="产物行">
          {library.items.map((item) => {
            const selectedRow = item.artifactId === selectedId;
            const checked = selectedIds.has(item.artifactId);
            const typeLabel = artifactTypeLabel(item.artifactType, item.preview?.kind);
            const size = formatArtifactSize(item.size);
            const time = formatArtifactTime(item.createdAt);
            const sourceLabel = humanSourceLabel(item.provenance);
            const meta = [typeLabel, size].filter(Boolean).join(' · ');
            // A：列表是文件行；完整摘要/provenance 在预览面板，不在行内铺开。
            // 不再手写 aria-label：按钮自身的可见文本就是 accessible name，
            // 避免字段顺序与 DOM 顺序不一致触发 label-content-name-mismatch。
            return <li key={item.artifactId}>
              <div className={styles.rowLine} data-checked={checked ? 'true' : undefined}>
                <label className={styles.rowCheck}>
                  <input type="checkbox" checked={checked} disabled={!online || batchDeleting}
                    aria-label={`选择 ${item.name}`} onChange={() => toggleItemSelection(item.artifactId)} />
                </label>
                <button ref={(node) => {
                  if (node) rowRefs.current.set(item.artifactId, node);
                  else rowRefs.current.delete(item.artifactId);
                }} type="button" className={styles.row} data-selected={selectedRow ? 'true' : undefined}
                  aria-current={selectedRow ? 'true' : undefined}
                  onClick={() => selectRow(item.artifactId)}>
                  <span className={styles.rowIcon}><TypeIcon item={item} /></span>
                  <span className={styles.rowCopy}>
                    <span className={styles.rowName} title={item.name}>{item.name}</span>
                    {sourceLabel && <span className={styles.rowSource} title={sourceLabel}>来源：{sourceLabel}</span>}
                  </span>
                  <span className={styles.rowMeta}>{meta || time || '类型未知'}</span>
                  <span className={styles.rowStatus}><ItemBadges item={item} /></span>
                  <ChevronRight className={styles.rowChevron} size={16} aria-hidden="true" />
                </button>
              </div>
              {selectedRow && selected && <ArtifactPreviewPanel item={selected} sessionTitles={sessionTitles}
                dataSource={contentSource} online={online} onClose={clearArtifactParam} onDelete={setDeleteTarget} onNotify={notify}
                panelRef={previewPanelRef} />}
            </li>;
          })}
        </ul>}

        {library.status === 'READY' && library.items.length > 0 && (library.pageError || library.nextCursor) && <div className={styles.pagination}>
          {library.pageError && <p className={styles.pageError} role="alert">{library.pageError}</p>}
          {library.nextCursor && <Button variant="secondary" size="sm" disabled={!online} loading={library.loadingMore}
            title={!online ? '网络不可用，恢复后再加载更多。' : undefined}
            loadingLabel="正在加载…" onClick={library.loadMore}>加载更多</Button>}
        </div>}
      </section>
    </div>

    <Dialog open={Boolean(deleteTarget)} onClose={closeDelete} title="删除这个产物？"
      description="从产物库和来源运行中隐藏；历史回放会显示为已删除。" initialFocusRef={keepButtonRef}
      dismissible={!deleting}
      footer={<>
        <Button ref={keepButtonRef} variant="secondary" onClick={closeDelete} disabled={deleting}>保留产物</Button>
        <Button variant="danger" loading={deleting} loadingLabel="正在删除…" onClick={() => { void confirmDelete(); }}>删除产物</Button>
      </>}>
      {deleteTarget && <div className={styles.deleteBody}>
        <p>来源：{sessionName(deleteTarget.sessionId, sessionTitles)} · 删除后不能恢复。</p>
        {deleteError && <p className={styles.pageError} role="alert">{deleteError}</p>}
      </div>}
    </Dialog>

    <Dialog open={batchDeleteOpen} onClose={closeBatchDelete} title="删除选中的产物？"
      description={`将删除已选的 ${selectedCount} 个产物；历史回放会显示为已删除，删除后不能恢复。`}
      initialFocusRef={batchCancelRef} dismissible={!batchDeleting}
      footer={<>
        <Button ref={batchCancelRef} variant="secondary" onClick={closeBatchDelete} disabled={batchDeleting}>保留产物</Button>
        <Button variant="danger" loading={batchDeleting} loadingLabel="正在删除…"
          onClick={() => { void confirmBatchDelete(); }}>删除选中产物</Button>
      </>}>
      {selectedItems.length > 0 && <div className={styles.deleteBody}>
        <p>{selectedItems.slice(0, 3).map((item) => item.name).join('、')}
          {selectedItems.length > 3 ? ` 等 ${selectedItems.length} 个产物` : ''}</p>
        {batchDeleteError && <p className={styles.pageError} role="alert">{batchDeleteError}</p>}
      </div>}
    </Dialog>
  </div>;
}
