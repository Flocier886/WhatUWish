import { List, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { ConversationTurn } from './conversation-turns';
import { TURN_NAVIGATOR_MIN_TURNS } from './conversation-turns';
import styles from './ConversationTurnNavigator.module.css';

/**
 * 逐轮导航：≥8 轮才出现。
 *
 * 默认只渲染一个入口按钮（DOM 不随轮数增长）；打开后给出轮摘要、时间与状态，
 * 点选交给滚动容器跳到目标轮并聚焦。当前轮由外部随滚动测量后传入。
 */
export function ConversationTurnNavigator({ turns, activeKey, onJump, minTurns = TURN_NAVIGATOR_MIN_TURNS }: {
  turns: readonly ConversationTurn[];
  activeKey?: string;
  onJump: (key: string) => void;
  minTurns?: number;
}) {
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();
  const visible = turns.length >= minTurns;

  useEffect(() => { if (!visible) setOpen(false); }, [visible]);

  // Esc 关闭并把焦点还给入口；Tab 仍在面板内按 DOM 顺序移动。
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
      toggleRef.current?.focus();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);

  // 打开时把焦点放到当前轮；没有当前标记时落到第一轮。
  useEffect(() => {
    if (!open) return;
    const active = panelRef.current?.querySelector<HTMLElement>('[aria-current="true"]')
      ?? panelRef.current?.querySelector<HTMLElement>('[data-turn-nav-item]');
    active?.focus();
  }, [open]);

  if (!visible) return null;

  const activeIndex = Math.max(0, turns.findIndex((turn) => turn.key === activeKey));
  const choose = (key: string) => {
    setOpen(false);
    toggleRef.current?.focus({ preventScroll: true });
    onJump(key);
  };

  return <div className={styles.nav} data-testid="conversation-turn-navigator">
    <button ref={toggleRef} type="button" className={styles.toggle}
      aria-expanded={open} aria-controls={open ? panelId : undefined}
      title="逐轮导航" onClick={() => setOpen((value) => !value)}>
      <List size={16} aria-hidden="true" />
      <span className={styles.count}>{activeIndex + 1}/{turns.length}</span>
      {/* 可见文本进入名称，避免 aria-label 与可见内容不一致；说明用视觉隐藏文本补全。 */}
      <span className="sr-only">打开逐轮导航，共 {turns.length} 轮，当前第 {activeIndex + 1} 轮</span>
    </button>
    {open && <div ref={panelRef} id={panelId} className={styles.panel} role="dialog"
      aria-label="逐轮导航" data-testid="conversation-turn-nav-panel">
      <div className={styles.head}>
        <strong>跳到某一轮</strong>
        <button type="button" className={styles.close} aria-label="关闭逐轮导航"
          onClick={() => { setOpen(false); toggleRef.current?.focus(); }}>
          <X size={15} aria-hidden="true" />
        </button>
      </div>
      <ol className={styles.list}>
        {turns.map((turn, index) => {
          const active = turn.key === activeKey;
          const hydration = turn.hydration ?? 'ready';
          // T-154：未水合只说明状态，不显示空白或伪造助手文本。
          const hydrationCopy = hydration === 'loading' ? '正在加载该回合'
            : hydration === 'error' ? '该回合加载失败'
              : hydration === 'summary' ? '尚未加载' : undefined;
          const statusLabel = turn.reconnecting ? '重连中' : turn.statusLabel;
          return <li key={turn.key}>
            <button type="button" className={styles.item} data-turn-nav-item
              data-turn-nav-key={turn.key} data-status={turn.status} data-hydration={hydration}
              data-reconnecting={turn.reconnecting ? 'true' : undefined}
              aria-current={active ? 'true' : undefined}
              onClick={() => choose(turn.key)}>
              <span className={styles.index} aria-hidden="true">{index + 1}</span>
              <span className={styles.body}>
                <span className={styles.preview}>{turn.userPreview}</span>
                {turn.assistantPreview
                  ? <span className={styles.assistantPreview} data-testid="turn-nav-assistant">{turn.assistantPreview}</span>
                  : hydrationCopy
                    ? <span className={styles.assistantPreview} data-testid="turn-nav-assistant"
                      data-empty="true" data-hydration={hydration}>{hydrationCopy}</span>
                    : null}
                <span className={styles.meta}>
                  {turn.timeLabel && <time dateTime={turn.startedAt}>{turn.timeLabel}</time>}
                  <span className={styles.status} data-status={turn.status}
                    data-reconnecting={turn.reconnecting ? 'true' : undefined}>
                    <span className={styles.dot} aria-hidden="true" />
                    {statusLabel}
                  </span>
                  {turn.eventCount !== undefined && <span>{turn.eventCount} 条事件</span>}
                </span>
              </span>
            </button>
          </li>;
        })}
      </ol>
    </div>}
  </div>;
}
