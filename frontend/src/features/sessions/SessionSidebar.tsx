import { History, MessageSquarePlus, PanelLeftClose, PanelLeftOpen, Search, X } from 'lucide-react';
import type { ReactNode, RefObject } from 'react';
import type { SessionSummary } from '@/domain/runtime/types';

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
  const filteredSessions = searchQuery.trim()
    ? sessions.filter((session) => (session.title || '新对话').toLocaleLowerCase().includes(searchQuery.trim().toLocaleLowerCase()))
    : sessions;
  const collapsedRail = collapsed && !mobile;

  if (collapsedRail) {
    return <aside className="wb-rail wb-rail-collapsed" aria-label="会话导航">
      <button className="wb-icon-button" aria-label="展开会话导航" onClick={onToggle}><PanelLeftOpen size={18} /></button>
    </aside>;
  }

  return <aside className={`wb-rail ${mobile ? 'wb-rail-inline' : ''}`} aria-label="会话导航">
    <div className="wb-rail-head">
      <div className="wb-brand">
        <img src="/whatuwish-logo.png" alt="" />
        <span><strong>WhatUWish</strong><small>Agent 工作台</small></span>
      </div>
      {!mobile && <button className="wb-icon-button" aria-label="收起会话导航" onClick={onToggle}><PanelLeftClose size={17} /></button>}
    </div>
    <div className="wb-search">
      <Search size={16} aria-hidden="true" />
      <input ref={searchInputRef} type="search" aria-label="按标题搜索会话" placeholder="搜索会话" value={searchQuery} onChange={(event) => onSearchQueryChange?.(event.target.value)} />
      {searchQuery
        ? <button type="button" aria-label="清除会话搜索" onClick={() => { onSearchQueryChange?.(''); searchInputRef?.current?.focus(); }}><X size={14} /></button>
        : <kbd>Ctrl K</kbd>}
    </div>
    <button className="wb-new" onClick={onCreate}><MessageSquarePlus size={16} />新建对话</button>
    <div className="wb-rail-label"><span><History size={13} aria-hidden="true" /> 最近</span><small>{sessions.length}{hasMore ? '+' : ''}</small></div>
    <nav className="wb-session-list" aria-label="会话列表" onScroll={(event) => {
      const list = event.currentTarget;
      if (!hasMore || loadingMore) return;
      if (list.scrollHeight - list.scrollTop - list.clientHeight < 80) onLoadMore?.();
    }}>
      {filteredSessions.length === 0 && <p className="wb-rail-empty">{searchQuery.trim() ? '未找到匹配的会话' : '暂无会话'}</p>}
      {filteredSessions.map((session) => {
        const active = session.sessionId === activeSessionId;
        return <button className={`wb-session ${active ? 'wb-session-active' : ''}`} key={session.sessionId} onClick={() => onSelect(session.sessionId)} aria-current={active ? 'page' : undefined}>
          <span>{session.title || '新对话'}</span>
          <small>{session.updatedAt ? new Date(session.updatedAt).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' }) : '刚刚'} · {session.runCount} 次运行</small>
        </button>;
      })}
      {loadingMore && <p className="wb-rail-loading" role="status">正在加载更早会话…</p>}
    </nav>
    {footer && <div className="wb-rail-foot">{footer}</div>}
  </aside>;
}
