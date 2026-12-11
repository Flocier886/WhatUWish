import { Archive, ArchiveRestore, MoreHorizontal, Pencil, Pin, PinOff, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { SessionSummary } from '@/domain/runtime/types';
import type { SessionMutationOutcome } from '@/app/RuntimeProvider';
import type { SessionUpdatePatch } from '@/gateways/RuntimeDataSource';
import styles from './SessionSidebar.module.css';

interface SessionRowProps {
  session: SessionSummary;
  active: boolean;
  lifecycleEnabled: boolean;
  onSelect(sessionId: string): void;
  onUpdate(sessionId: string, patch: SessionUpdatePatch): Promise<SessionMutationOutcome>;
  onRequestDelete(session: SessionSummary): void;
  onActionError(message: string): void;
}

function outcomeMessage(outcome: SessionMutationOutcome, fallback: string): string {
  const error = outcome.error as { message?: unknown } | undefined;
  return error && typeof error.message === 'string' && error.message ? error.message : fallback;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function formatWhen(updatedAt: string, now: Date): string {
  if (!updatedAt) return '刚刚';
  const date = new Date(updatedAt);
  if (Number.isNaN(date.getTime())) return '刚刚';
  const time = date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  const utcDay = (value: Date) => Date.UTC(value.getFullYear(), value.getMonth(), value.getDate());
  const dayDiff = Math.round((utcDay(now) - utcDay(date)) / DAY_MS);
  if (dayDiff === 0) return `今天 ${time}`;
  if (dayDiff === 1) return `昨天 ${time}`;
  // 跨日只显示日期，避免 264px 侧栏把日期/时间一起截断。
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

/**
 * V-09 侧栏/最近会话第二行：运行状态 + 运行次数 + 日期。
 * 同前缀会话即使标题被截断，也能靠这一行区分；置顶/归档状态继续保留。
 */
export function formatSessionMeta(session: SessionSummary, now: Date = new Date()): string {
  const state = session.status === 'RUNNING'
    ? '运行中'
    : session.runCount > 0 ? `${session.runCount} 次运行` : '新会话';
  return [
    session.pinned ? '已置顶' : '',
    state,
    formatWhen(session.updatedAt, now),
    session.archived ? '已归档' : '',
  ].filter(Boolean).join(' · ');
}

/** 单个会话行：选中、更多菜单、行内重命名与乐观置顶/归档。 */
export function SessionRow({ session, active, lifecycleEnabled, onSelect, onUpdate, onRequestDelete, onActionError }: SessionRowProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPosition, setMenuPosition] = useState<{ top: number; left: number }>();
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [renameError, setRenameError] = useState<string>();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const closeMenu = (restoreFocus = false) => {
    setMenuOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  };

  const openMenu = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) setMenuPosition({ top: rect.bottom + 4, left: Math.max(8, rect.right - 178) });
    setMenuOpen(true);
  };

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node) && !triggerRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); closeMenu(true); return; }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
      if (items.length === 0) return;
      const index = items.indexOf(document.activeElement as HTMLElement);
      const next = event.key === 'ArrowDown' ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
      items[next].focus();
    };
    const onScroll = () => setMenuOpen(false);
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    const first = menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]');
    first?.focus();
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!renaming) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [renaming]);

  const runMutation = async (patch: SessionUpdatePatch) => {
    closeMenu();
    const outcome = await onUpdate(session.sessionId, patch);
    if (!outcome.ok) onActionError(outcomeMessage(outcome, '保存失败，请重试'));
  };

  const beginRename = () => {
    closeMenu();
    setDraft(session.title || '新对话');
    setRenameError(undefined);
    setRenaming(true);
  };

  const commitRename = async () => {
    const title = draft.trim();
    if (!title || title.length > 80) {
      setRenameError('标题需为 1–80 个字符');
      return;
    }
    if (title === (session.title || '新对话')) {
      setRenaming(false);
      return;
    }
    setSaving(true);
    const outcome = await onUpdate(session.sessionId, { title });
    setSaving(false);
    if (outcome.ok) {
      setRenaming(false);
      setRenameError(undefined);
    } else {
      setRenameError(outcomeMessage(outcome, '保存失败，请重试'));
    }
  };

  if (renaming) {
    return <div className={styles.renameWrap}>
      <input
        ref={inputRef}
        className={styles.renameInput}
        aria-label="重命名会话"
        value={draft}
        maxLength={80}
        disabled={saving}
        onChange={(event) => { setDraft(event.target.value); setRenameError(undefined); }}
        onBlur={() => { if (!saving) { setRenaming(false); setRenameError(undefined); } }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') { event.preventDefault(); void commitRename(); }
          if (event.key === 'Escape') { event.preventDefault(); setRenaming(false); setRenameError(undefined); }
        }}
      />
      {renameError && <p className={styles.rowError} role="alert">{renameError}</p>}
    </div>;
  }

  // V-09：状态/运行次数 + 日期放在第二行，让同前缀标题在侧栏也能区分。
  const meta = formatSessionMeta(session);
  // 未落账的壳会话没有可改写的实体，隐藏生命周期菜单，避免误导性的 404。
  const canManage = lifecycleEnabled && session.localOnly !== true;

  return <div className={`${styles.row} ${canManage ? styles.rowLifecycle : ''}`}>
    <button className={`wb-session ${active ? 'wb-session-active' : ''}`} onClick={() => onSelect(session.sessionId)}
      aria-current={active ? 'page' : undefined}>
      <span>{session.title || '新对话'}</span>
      <small>{meta}</small>
    </button>
    {canManage && <button ref={triggerRef} type="button" className={styles.menuTrigger} aria-label="会话操作"
      title="会话操作" aria-haspopup="menu" aria-expanded={menuOpen}
      onClick={(event) => { event.stopPropagation(); if (menuOpen) closeMenu(); else openMenu(); }}>
      <MoreHorizontal size={15} />
    </button>}
    {canManage && menuOpen && <div ref={menuRef} className={styles.menu} role="menu" aria-label={`${session.title || '新对话'} 的会话操作`}
      style={menuPosition ? { top: menuPosition.top, left: menuPosition.left } : undefined}>
      <button type="button" role="menuitem" onClick={beginRename}><Pencil size={14} />重命名</button>
      <button type="button" role="menuitem" onClick={() => { void runMutation({ pinned: session.pinned !== true }); }}>
        {session.pinned ? <PinOff size={14} /> : <Pin size={14} />}{session.pinned ? '取消置顶' : '置顶'}
      </button>
      <button type="button" role="menuitem" onClick={() => { void runMutation({ archived: session.archived !== true }); }}>
        {session.archived ? <ArchiveRestore size={14} /> : <Archive size={14} />}{session.archived ? '取消归档' : '归档'}
      </button>
      <button type="button" role="menuitem" className={styles.dangerItem} onClick={() => { closeMenu(); onRequestDelete(session); }}>
        <Trash2 size={14} />删除会话
      </button>
    </div>}
  </div>;
}
