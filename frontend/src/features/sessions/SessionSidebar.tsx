import { History, MessageSquarePlus, PanelLeftClose, PanelLeftOpen, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { parseSessionFilters, writeSessionFilters } from '@/app/query/sessionFilters';
import { useRuntimeContext, type SessionDeletionImpact } from '@/app/RuntimeProvider';
import type { SessionSummary } from '@/domain/runtime/types';
import { DeleteSessionDialog } from './DeleteSessionDialog';
import { SessionRow } from './SessionRow';
import styles from './SessionSidebar.module.css';

interface SessionSidebarProps {
  sessions: SessionSummary[];
  activeSessionId: string;
  collapsed: boolean;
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

export function SessionSidebar({ sessions, activeSessionId, collapsed, hasMore = false, loadingMore = false, searchQuery = '', onSearchQueryChange, searchInputRef, footer, mobile = false, onToggle, onCreate, onSelect, onLoadMore }: SessionSidebarProps) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    sessionList, sessionListActive, sessionsLoading, sessionsError, sessionArchivedView, sessionLifecycleEnabled,
    searchSessions, setSessionArchivedView, updateSession, deleteSession, loadSessionDeletionImpact, refreshSessions,
  } = useRuntimeContext();
  const [actionError, setActionError] = useState<string>();
  const [deleteTarget, setDeleteTarget] = useState<SessionSummary>();
  const [deleteImpact, setDeleteImpact] = useState<SessionDeletionImpact>();
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<unknown>();
  const urlFilters = useMemo(() => parseSessionFilters(searchParams), [searchParams]);
  // lastAppliedUrl 同时标记“已写回 URL 的筛选”，避免写回后被同步 effect 再请求一次。
  const lastAppliedUrl = useRef<{ q: string; archived: boolean } | null>(null);
  const lastInputQuery = useRef<string | null>(null);
  // URL 已发起、但受控输入还未同步到的值；用于避免输入 effect 把“迟到的 URL 值”当成用户清空。
  const pendingUrlQuery = useRef<string | null>(null);
  const archivedViewRef = useRef(sessionArchivedView);
  archivedViewRef.current = sessionArchivedView;
  const collapsedRail = collapsed && !mobile;

  /** URL → Provider：刷新、前进/后退恢复 q 与 archived；只改这两个参数。 */
  useEffect(() => {
    if (mobile || !sessionLifecycleEnabled) return;
    const applied = lastAppliedUrl.current;
    if (applied && applied.q === urlFilters.q && applied.archived === urlFilters.archived) return;
    lastAppliedUrl.current = urlFilters;
    lastInputQuery.current = urlFilters.q;
    if (urlFilters.q !== searchQuery) {
      pendingUrlQuery.current = urlFilters.q;
      onSearchQueryChange?.(urlFilters.q);
    } else {
      pendingUrlQuery.current = null;
    }
    void searchSessions(urlFilters.q);
    void setSessionArchivedView(urlFilters.archived);
  }, [mobile, onSearchQueryChange, searchQuery, searchSessions, sessionLifecycleEnabled, setSessionArchivedView, urlFilters]);

  /** 输入 → Provider + URL：250ms 防抖；清空立即恢复，检查器参数原样保留。 */
  useEffect(() => {
    if (mobile || !sessionLifecycleEnabled) return;
    if (pendingUrlQuery.current !== null) {
      if (searchQuery.trim() === pendingUrlQuery.current) pendingUrlQuery.current = null;
      return;
    }
    const trimmed = searchQuery.trim();
    if (lastInputQuery.current === trimmed) return;
    lastInputQuery.current = trimmed;
    const apply = () => {
      void searchSessions(trimmed);
      const filters = { q: trimmed, archived: archivedViewRef.current };
      lastAppliedUrl.current = filters;
      setSearchParams((current) => writeSessionFilters(current, filters), { replace: true });
    };
    if (!trimmed) { apply(); return; }
    const timer = window.setTimeout(apply, 250);
    return () => window.clearTimeout(timer);
  }, [mobile, searchQuery, searchSessions, sessionLifecycleEnabled, setSearchParams]);

  const toggleArchivedView = () => {
    const next = !sessionArchivedView;
    void setSessionArchivedView(next);
    const filters = { q: searchQuery.trim(), archived: next };
    lastAppliedUrl.current = filters;
    setSearchParams((current) => writeSessionFilters(current, filters), { replace: true });
  };

  const requestDelete = (session: SessionSummary) => {
    setDeleteTarget(session);
    setDeleteImpact(undefined);
    setDeleteError(undefined);
    void loadSessionDeletionImpact(session.sessionId)
      .then((impact) => setDeleteImpact(impact))
      .catch(() => setDeleteImpact(undefined));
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
    setDeleteTarget(undefined);
    setDeleteImpact(undefined);
    if (wasActive) navigate('/');
  };

  if (collapsedRail) {
    return <aside className="wb-rail wb-rail-collapsed" aria-label="会话导航">
      <button className="wb-icon-button" aria-label="展开会话导航" onClick={onToggle}><PanelLeftOpen size={18} /></button>
    </aside>;
  }

  // 搜索/归档视图使用 Provider 独立分页；默认视图沿用路由容器传入的列表。
  const displayedSessions = sessionListActive || sessionList.length > 0 ? sessionList : sessions;

  return <aside className={`wb-rail ${mobile ? 'wb-rail-inline' : ''}`} aria-label="会话导航">
    <div className="wb-rail-head">
      <div className="wb-brand">
        <img src="/whatuwish-logo.png" alt="" />
        <span><strong>WhatUWish</strong><small>Agent 工作台</small></span>
      </div>
      {!mobile && <button className="wb-icon-button" aria-label="收起会话导航" onClick={onToggle}><PanelLeftClose size={17} /></button>}
    </div>
    {sessionLifecycleEnabled && <div className="wb-search">
      <Search size={16} aria-hidden="true" />
      <input ref={searchInputRef} type="search" aria-label="按标题搜索会话" placeholder="搜索会话" value={searchQuery} onChange={(event) => onSearchQueryChange?.(event.target.value)} />
      {searchQuery
        ? <button type="button" aria-label="清除会话搜索" onClick={() => { onSearchQueryChange?.(''); searchInputRef?.current?.focus(); }}><X size={14} /></button>
        : <kbd>Ctrl K</kbd>}
    </div>}
    <button className="wb-new" onClick={onCreate}><MessageSquarePlus size={16} />新建对话</button>
    {sessionLifecycleEnabled && <button type="button" className={styles.archiveToggle} aria-pressed={sessionArchivedView}
      onClick={toggleArchivedView}>
      {sessionArchivedView ? '显示最近会话' : '显示归档会话'}
    </button>}
    <div className="wb-rail-label">
      <span><History size={13} aria-hidden="true" /> {sessionArchivedView ? '归档' : '最近'}</span>
      <small>{displayedSessions.length}{hasMore ? '+' : ''}</small>
    </div>
    {actionError && <p className={styles.actionError} role="alert">{actionError}
      <button type="button" aria-label="关闭错误提示" onClick={() => setActionError(undefined)}><X size={12} /></button>
    </p>}
    <nav className="wb-session-list" aria-label="会话列表" onScroll={(event) => {
      const list = event.currentTarget;
      if (!hasMore || loadingMore) return;
      if (list.scrollHeight - list.scrollTop - list.clientHeight < 80) onLoadMore?.();
    }}>
      {sessionsError && displayedSessions.length === 0 && <p className={styles.actionError} role="alert">无法加载会话列表，请稍后重试。
        <button type="button" onClick={() => { void refreshSessions(); }}>重试</button>
      </p>}
      {displayedSessions.length === 0 && !sessionsLoading && !sessionsError && <p className="wb-rail-empty">{sessionArchivedView
        ? '暂无归档会话'
        : sessionListActive ? '未找到匹配的会话' : '暂无会话'}</p>}
      {displayedSessions.map((session) => {
        const active = session.sessionId === activeSessionId;
        return <SessionRow key={session.sessionId} session={session} active={active} lifecycleEnabled={sessionLifecycleEnabled}
          onSelect={onSelect}
          onUpdate={updateSession}
          onRequestDelete={requestDelete}
          onActionError={setActionError} />;
      })}
      {sessionsLoading && displayedSessions.length === 0 && <p className="wb-rail-loading" role="status">{sessionListActive
        ? '正在搜索会话…' : '正在加载会话…'}</p>}
      {loadingMore && <p className="wb-rail-loading" role="status">正在加载更早会话…</p>}
    </nav>
    {footer && <div className="wb-rail-foot">{footer}</div>}
    {deleteTarget && <DeleteSessionDialog session={deleteTarget} impact={deleteImpact} deleting={deleting} error={deleteError}
      onConfirm={() => { void confirmDelete(); }} onCancel={() => { if (!deleting) { setDeleteTarget(undefined); setDeleteImpact(undefined); setDeleteError(undefined); } }} />}
  </aside>;
}
