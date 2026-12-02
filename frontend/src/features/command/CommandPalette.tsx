import * as Dialog from '@radix-ui/react-dialog';
import { Search } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { SessionSummary } from '@/domain/runtime/types';
import { implementedTargets, type CommandTarget } from './command-targets';

interface CommandPaletteProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  sessions: SessionSummary[];
  sessionsLoading?: boolean;
  sessionsError?: boolean;
  /** 关闭后把焦点还给触发元素。 */
  onReturnFocus?(): void;
}

type CommandRow =
  | { kind: 'target'; target: CommandTarget }
  | { kind: 'session'; session: SessionSummary };

function sessionMeta(session: SessionSummary) {
  if (session.archived) return '已归档';
  if (!session.updatedAt) return '刚刚';
  const date = new Date(session.updatedAt);
  return Number.isNaN(date.getTime())
    ? '刚刚'
    : date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
}

/** ⌘K/Ctrl+K 命令面板：只导航到已实现路由或既有会话，不新建 Run 与第二套会话状态。 */
export function CommandPalette({
  open, onOpenChange, sessions, sessionsLoading = false, sessionsError = false, onReturnFocus,
}: CommandPaletteProps) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const optionId = (key: string) => `${listId}-option-${key}`;

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    window.requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  const normalized = query.trim().toLowerCase();
  const targets = useMemo(() => implementedTargets.filter((target) => !normalized
    || target.label.toLowerCase().includes(normalized)
    || target.path.toLowerCase().includes(normalized)
    || target.keywords.some((keyword) => keyword.includes(normalized))), [normalized]);
  const recentSessions = useMemo(() => sessions
    .filter((session) => !normalized
      || session.title.toLowerCase().includes(normalized)
      || sessionMeta(session).toLowerCase().includes(normalized))
    .slice(0, 5), [normalized, sessions]);
  const rows = useMemo<CommandRow[]>(() => [
    ...targets.map((target) => ({ kind: 'target' as const, target })),
    ...recentSessions.map((session) => ({ kind: 'session' as const, session })),
  ], [recentSessions, targets]);
  const activeIndex = rows.length ? Math.min(active, rows.length - 1) : -1;
  const activeRow = activeIndex >= 0 ? rows[activeIndex] : undefined;

  const close = () => onOpenChange(false);

  const activate = (row: CommandRow | undefined) => {
    if (!row) return;
    close();
    navigate(row.kind === 'target' ? row.target.path : `/c/${row.session.sessionId}`);
  };

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!rows.length) return;
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) => (current + delta + rows.length) % rows.length);
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      if (!rows.length) return;
      setActive(event.key === 'Home' ? 0 : rows.length - 1);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      activate(activeRow);
    }
  };

  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Portal>
      <Dialog.Overlay className="wb-command-scrim" data-testid="command-scrim" onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }} />
      <Dialog.Content className="wb-command-panel" aria-describedby={undefined} aria-modal="true"
        onOpenAutoFocus={(event) => { event.preventDefault(); inputRef.current?.focus(); }}
        onCloseAutoFocus={(event) => { event.preventDefault(); onReturnFocus?.(); }}>
        <Dialog.Title className="wb-command-sr-title">搜索或命令</Dialog.Title>
        <div className="wb-command-row">
          <Search size={18} aria-hidden="true" />
          <input ref={inputRef} className="wb-command-input" type="text" role="combobox"
            aria-label="搜索会话、库或命令" aria-autocomplete="list" aria-expanded="true"
            aria-controls={listId} aria-activedescendant={activeRow ? optionId(rowKey(activeRow)) : undefined}
            placeholder="搜索会话、产物或输入命令…" autoComplete="off" spellCheck={false}
            value={query} onChange={(event) => { setQuery(event.target.value); setActive(0); }}
            onKeyDown={onInputKeyDown} />
          <kbd>Esc</kbd>
        </div>
        <div className="wb-command-body" role="listbox" id={listId} aria-label="命令结果">
          {targets.length > 0 && <div className="wb-command-group">
            <div className="wb-command-label">库与能力 · 已实现路由</div>
            {targets.map((target) => {
              const index = rows.findIndex((row) => row.kind === 'target' && row.target.id === target.id);
              const Icon = target.icon;
              return <button key={target.id} type="button" role="option" id={optionId(`target-${target.id}`)}
                tabIndex={-1} aria-selected={index === activeIndex} className="wb-command-item"
                onMouseEnter={() => setActive(index)} onClick={() => activate({ kind: 'target', target })}>
                <Icon size={16} aria-hidden="true" />
                <span>{target.label}</span>
                <small>{target.path}</small>
              </button>;
            })}
          </div>}
          {recentSessions.length > 0 && <div className="wb-command-group">
            <div className="wb-command-label">最近会话</div>
            {recentSessions.map((session) => {
              const index = rows.findIndex((row) => row.kind === 'session' && row.session.sessionId === session.sessionId);
              return <button key={session.sessionId} type="button" role="option" id={optionId(`session-${session.sessionId}`)}
                tabIndex={-1} aria-selected={index === activeIndex} className="wb-command-item"
                onMouseEnter={() => setActive(index)} onClick={() => activate({ kind: 'session', session })}>
                <span className="wb-command-session-title">{session.title || '未命名会话'}</span>
                <small>{sessionMeta(session)}</small>
              </button>;
            })}
          </div>}
          {sessionsLoading && <p className="wb-command-status" role="status">正在加载最近会话…</p>}
          {sessionsError && <p className="wb-command-status" role="status">最近会话加载失败，仍可搜索页面。</p>}
          {rows.length === 0 && <p className="wb-command-empty">没有匹配的会话或页面</p>}
        </div>
        <div className="wb-command-foot"><span>↑↓ 选择 · ↵ 打开</span><span>Esc 关闭</span></div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

function rowKey(row: CommandRow) {
  return row.kind === 'target' ? `target-${row.target.id}` : `session-${row.session.sessionId}`;
}
