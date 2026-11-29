import { History, MessageSquarePlus, PanelLeftClose, PanelLeftOpen, Search, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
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
    sessionList, sessionListActive, sessionsSearching, sessionArchivedView, sessionLifecycleEnabled,
    searchSessions, setSessionArchivedView, updateSession, deleteSession, loadSessionDeletionImpact,
  } = useRuntimeContext();
  const [actionError, setActionError] = useState<string>();
  const [deleteTarget, setDeleteTarget] = useState<SessionSummary>();
  const [deleteImpact, setDeleteImpact] = useState<SessionDeletionImpact>();
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<unknown>();
  // 路由容器每次挂载时从 URL 恢复搜索词，避免刷新后搜索丢失。
  const initialUrlQuery = useRef((searchParams.get('q') ?? '').trim());
  const searchSynced = useRef(false);
  const lastSearchRequest = useRef<string | null>(null);
  const collapsedRail = collapsed && !mobile;

  useEffect(() => {
    if (mobile || !sessionLifecycleEnabled) return;
    if (!searchSynced.current) {
      searchSynced.current = true;
      const urlQuery = initialUrlQuery.current;
      if (urlQuery && urlQuery !== searchQuery) {
        lastSearchRequest.current = urlQuery;
        onSearchQueryChange?.(urlQuery);
        void searchSessions(urlQuery);
      }
      return;
    }
    const trimmed = searchQuery.trim();
    if (lastSearchRequest.current === trimmed) return;
    const apply = () => {
      lastSearchRequest.current = trimmed;
      void searchSessions(trimmed);
      setSearchParams((current) => {
        const next = new URLSearchParams(current);
        if (trimmed) next.set('q', trimmed);
        else next.delete('q');
        return next;
      }, { replace: true });
    };
    // 清空立即恢复默认列表；输入有值时才做 300ms 防抖。
    if (!trimmed) { apply(); return; }
    const timer = window.setTimeout(apply, 300);
    return () => window.clearTimeout(timer);
  }, [mobile, sessionLifecycleEnabled, searchQuery, onSearchQueryChange, searchSessions, setSearchParams]);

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
      onClick={() => { void setSessionArchivedView(!sessionArchivedView); }}>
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
      {displayedSessions.length === 0 && <p className="wb-rail-empty">{sessionArchivedView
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
      {sessionsSearching && <p className="wb-rail-loading" role="status">正在搜索会话…</p>}
      {loadingMore && <p className="wb-rail-loading" role="status">正在加载更早会话…</p>}
    </nav>
    {footer && <div className="wb-rail-foot">{footer}</div>}
    {deleteTarget && <DeleteSessionDialog session={deleteTarget} impact={deleteImpact} deleting={deleting} error={deleteError}
      onConfirm={() => { void confirmDelete(); }} onCancel={() => { if (!deleting) { setDeleteTarget(undefined); setDeleteImpact(undefined); setDeleteError(undefined); } }} />}
  </aside>;
}
