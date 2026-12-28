import {
  Archive, FileText, FolderOpen, Image as ImageIcon, MessageSquare, MessageSquarePlus,
  PanelLeftClose, PanelLeftOpen,
} from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, EmptyState, ErrorState, IconButton, InlineNotice, Input, Skeleton } from '@/components/ui';
import { parseSessionFilters, writeSessionFilters } from '@/app/query/sessionFilters';
import { requestHomeFocusAfterDelete } from '@/features/home/resumeFocus';
import { useRuntimeContext, type SessionDeletionImpact } from '@/app/RuntimeProvider';
import { useComposerContext } from '@/app/providers/ComposerProvider';
import type { SessionSummary } from '@/domain/runtime/types';
import { DeleteSessionDialog } from './DeleteSessionDialog';
import { SessionRow } from './SessionRow';
import styles from './SessionSidebar.module.css';

interface SessionSidebarProps {
  /** 可选外部 id，供分隔线 aria-controls 指向会话导航区域。 */
  id?: string;
  sessions: SessionSummary[];
  activeSessionId: string;
  collapsed: boolean;
  /** 桌面侧栏默认展开并允许收起为窄轨道；移动端抽屉不提供折叠。 */
  collapsible?: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  searchQuery?: string;
  onSearchQueryChange?: (query: string) => void;
  searchInputRef?: RefObject<HTMLInputElement | null>;
  footer?: ReactNode;
  mobile?: boolean;
  onToggle(): void;
  onCreate(): void;
  onSelect(sessionId: string): void;
  onLoadMore?(): void;
}

export function SessionSidebar({ id, sessions, activeSessionId, collapsed, collapsible = true, hasMore = false, loadingMore = false, searchQuery = '', onSearchQueryChange, searchInputRef, footer, mobile = false, onToggle, onCreate, onSelect, onLoadMore }: SessionSidebarProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    sessionList, sessionListActive, sessionsLoading, sessionsError, sessionLifecycleEnabled,
    searchSessions, updateSession, deleteSession, loadSessionDeletionImpact, refreshSessions,
  } = useRuntimeContext();
  const { forgetSessionDraft } = useComposerContext();
  const [actionError, setActionError] = useState<string>();
  const [deleteTarget, setDeleteTarget] = useState<SessionSummary>();
  const [deleteImpact, setDeleteImpact] = useState<SessionDeletionImpact>();
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<unknown>();
  const urlFilters = useMemo(() => parseSessionFilters(searchParams), [searchParams]);
  // lastAppliedUrl 同时标记“已写回 URL 的筛选”，避免写回后被同步 effect 再请求一次。
  const lastAppliedUrl = useRef<{ q: string; archived: boolean } | null>(null);
  const newSessionRef = useRef<HTMLButtonElement>(null);
  const collapseToggleRef = useRef<HTMLButtonElement>(null);
  const collapseToggleFocusPending = useRef(false);
  const generatedSidebarId = useId();
  const sidebarId = id ?? generatedSidebarId;
  const lastInputQuery = useRef<string | null>(null);
  // D182：删除影响统计的请求序号；只接受当前打开的删除确认对应的最新结果。
  const deleteImpactSeq = useRef(0);
  // URL 已发起、但受控输入还未同步到的值；用于避免输入 effect 把“迟到的 URL 值”当成用户清空。
  const pendingUrlQuery = useRef<string | null>(null);
  const collapsedRail = collapsed && !mobile;

  /** 收起/展开会替换触发按钮本身；状态切换后把键盘焦点交还新的触发按钮。 */
  useEffect(() => {
    if (!collapseToggleFocusPending.current) return;
    collapseToggleFocusPending.current = false;
    collapseToggleRef.current?.focus({ preventScroll: true });
  }, [collapsedRail]);

  const handleCollapseToggle = () => {
    if (!collapsible || mobile) return;
    collapseToggleFocusPending.current = true;
    onToggle();
  };
  // 归档工作区有自己的 URL 与数据源；侧栏只负责最近会话，避免两个状态互相覆盖。
  const onArchivePage = location.pathname === '/archive';
  // 产物库/文件库也用 ?q= 表达本页搜索；侧栏只应在会话页同步 URL，避免两个搜索互相污染。
  const onSessionSurface = location.pathname === '/' || location.pathname.startsWith('/c/');

  /** URL → Provider：刷新、前进/后退恢复 q；归档与库页由各自页面管理。 */
  useEffect(() => {
    if (mobile || !sessionLifecycleEnabled || onArchivePage || !onSessionSurface) return;
    const applied = lastAppliedUrl.current;
    if (applied && applied.q === urlFilters.q) return;
    lastAppliedUrl.current = { q: urlFilters.q, archived: false };
    lastInputQuery.current = urlFilters.q;
    if (urlFilters.q !== searchQuery) {
      pendingUrlQuery.current = urlFilters.q;
      onSearchQueryChange?.(urlFilters.q);
    } else {
      pendingUrlQuery.current = null;
    }
    void searchSessions(urlFilters.q);
  }, [mobile, onArchivePage, onSearchQueryChange, onSessionSurface, searchQuery, searchSessions, sessionLifecycleEnabled, urlFilters]);

  /** 输入 → Provider + URL：250ms 防抖；清空立即恢复，检查器参数原样保留。 */
  useEffect(() => {
    if (mobile || !sessionLifecycleEnabled || onArchivePage) return;
    if (pendingUrlQuery.current !== null) {
      if (searchQuery.trim() === pendingUrlQuery.current) pendingUrlQuery.current = null;
      return;
    }
    const trimmed = searchQuery.trim();
    if (lastInputQuery.current === trimmed) return;
    lastInputQuery.current = trimmed;
    const apply = () => {
      void searchSessions(trimmed);
      lastAppliedUrl.current = { q: trimmed, archived: false };
      // 库页的 ?q= 属于产物/文件搜索，侧栏只过滤会话，不写回 URL。
      if (onSessionSurface) {
        setSearchParams((current) => writeSessionFilters(current, { q: trimmed, archived: false }), { replace: true });
      }
    };
    if (!trimmed) { apply(); return; }
    const timer = window.setTimeout(apply, 250);
    return () => window.clearTimeout(timer);
  }, [mobile, onArchivePage, onSessionSurface, searchQuery, searchSessions, sessionLifecycleEnabled, setSearchParams]);

  const requestDelete = (session: SessionSummary) => {
    const seq = deleteImpactSeq.current + 1;
    deleteImpactSeq.current = seq;
    setDeleteTarget(session);
    setDeleteImpact(undefined);
    setDeleteError(undefined);
    void loadSessionDeletionImpact(session.sessionId)
      .then((impact) => { if (deleteImpactSeq.current === seq) setDeleteImpact(impact); })
      .catch(() => { if (deleteImpactSeq.current === seq) setDeleteImpact(undefined); });
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(undefined);
    const outcome = await deleteSession(deleteTarget.sessionId);
    setDeleting(false);
    if (!outcome.ok) {
      setDeleteError(outcome.error);
      return;
    }
    const wasActive = deleteTarget.sessionId === activeSessionId;
    // C2：删除非活动会话时 ChatPage 不会卸载，必须在这里清理该会话的 sessionStorage 草稿键。
    forgetSessionDraft(deleteTarget.sessionId);
    deleteImpactSeq.current += 1;
    setDeleteTarget(undefined);
    setDeleteImpact(undefined);
    if (wasActive) {
      // 从会话/库页跳回首页时整个 WorkbenchLayout 会卸载；首屏已挂载在 `/` 时沿用原回焦。
      if (location.pathname !== '/') requestHomeFocusAfterDelete();
      navigate('/');
    }
  };

  if (collapsedRail) {
    return <aside id={sidebarId} className="wb-rail wb-rail-collapsed" aria-label="会话导航">
      <IconButton ref={collapseToggleRef} label="展开会话导航" title="展开会话导航" size="sm"
        aria-expanded={false} aria-controls={sidebarId} onClick={handleCollapseToggle}>
        <PanelLeftOpen size={18} aria-hidden="true" />
      </IconButton>
    </aside>;
  }

  // 搜索/归档视图使用 Provider 独立分页；默认视图沿用路由容器传入的列表。
  const displayedSessions = sessionListActive || sessionList.length > 0 ? sessionList : sessions;

  return <aside id={sidebarId} className={`wb-rail ${mobile ? 'wb-rail-inline' : ''}`} aria-label="会话导航">
    <div className="wb-rail-head">
      <div className="wb-brand">
        <img src="/whatuwish-logo.png" alt="" />
        <span><strong>WhatUWish</strong></span>
      </div>
      {!mobile && collapsible && <IconButton ref={collapseToggleRef} label="收起会话导航" title="收起会话导航" size="sm"
        aria-expanded={true} aria-controls={sidebarId} onClick={handleCollapseToggle}>
        <PanelLeftClose size={17} aria-hidden="true" />
      </IconButton>}
    </div>
    <Button ref={newSessionRef} variant="secondary" block className={styles.newSession} leadingIcon={<MessageSquarePlus size={16} aria-hidden="true" />} onClick={onCreate}>新建对话</Button>
    <nav className="wb-primary-nav" aria-label="主要能力">
      <Link className="wb-nav-item" to="/" aria-current={location.pathname === '/' || location.pathname.startsWith('/c/') ? 'page' : undefined}>
        <MessageSquare size={17} aria-hidden="true" /><span>对话</span>
      </Link>
      <Link className="wb-nav-item" to="/artifacts" aria-current={location.pathname === '/artifacts' ? 'page' : undefined}>
        <FileText size={17} aria-hidden="true" /><span>产物库</span>
      </Link>
      <Link className="wb-nav-item" to="/files" aria-current={location.pathname === '/files' ? 'page' : undefined}>
        <FolderOpen size={17} aria-hidden="true" /><span>文件库</span>
      </Link>
      <Link className="wb-nav-item" to="/images" aria-current={location.pathname === '/images' ? 'page' : undefined}>
        <ImageIcon size={17} aria-hidden="true" /><span>图片生成</span>
      </Link>
    </nav>
    {sessionLifecycleEnabled && <Input ref={searchInputRef} label="按标题搜索会话" hideLabel variant="search"
      clearable clearLabel="清除会话搜索" inputSize="sm" placeholder="搜索会话" value={searchQuery}
      onChange={(event) => onSearchQueryChange?.(event.target.value)}
      onClear={() => { onSearchQueryChange?.(''); searchInputRef?.current?.focus(); }} />}
    <div className="wb-rail-label">
      <span>最近</span>
      <Link className="wb-rail-archive-link" to="/archive?state=archive">
        <Archive size={13} aria-hidden="true" />归档
      </Link>
    </div>
    {actionError && <InlineNotice tone="error" dismissLabel="关闭错误提示"
      onDismiss={() => setActionError(undefined)}>{actionError}</InlineNotice>}
    <nav className="wb-session-list" aria-label="会话列表" onScroll={(event) => {
      const list = event.currentTarget;
      if (!hasMore || loadingMore) return;
      if (list.scrollHeight - list.scrollTop - list.clientHeight < 80) onLoadMore?.();
    }}>
      {sessionsError && displayedSessions.length === 0 && <ErrorState title="无法加载会话列表，请稍后重试。"
        actions={<Button size="sm" onClick={() => { void refreshSessions(); }}>重试</Button>} />}
      {displayedSessions.length === 0 && !sessionsLoading && !sessionsError && <EmptyState compact
        title={sessionListActive ? '未找到匹配的会话' : '暂无会话'}
        description={sessionListActive ? undefined : '发出第一条消息后，它会出现在这里。'} />}
      {displayedSessions.map((session) => {
        const active = session.sessionId === activeSessionId;
        return <SessionRow key={session.sessionId} session={session} active={active} lifecycleEnabled={sessionLifecycleEnabled}
          onSelect={onSelect}
          onUpdate={updateSession}
          onRequestDelete={requestDelete}
          onActionError={setActionError} />;
      })}
      {sessionsLoading && displayedSessions.length === 0 && <Skeleton variant="list" lines={2}
        label={sessionListActive ? '正在搜索会话…' : '正在加载会话…'} />}
      {loadingMore && <p className="wb-rail-loading" role="status">正在加载更早会话…</p>}
    </nav>
    {footer && <div className="wb-rail-foot">{footer}</div>}
    {deleteTarget && <DeleteSessionDialog session={deleteTarget} impact={deleteImpact} deleting={deleting} error={deleteError}
      fallbackFocusRef={newSessionRef}
      onConfirm={() => { void confirmDelete(); }} onCancel={() => { if (!deleting) { deleteImpactSeq.current += 1; setDeleteTarget(undefined); setDeleteImpact(undefined); setDeleteError(undefined); } }} />}
  </aside>;
}
