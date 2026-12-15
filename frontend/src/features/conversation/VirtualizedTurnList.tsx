import { useVirtualizer } from '@tanstack/react-virtual';
import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode,
} from 'react';
import { usePrefersReducedMotion } from './usePrefersReducedMotion';

/** 未测量行的初始高度估计；接近“短回答 + 折叠过程”的真实高度。 */
export const TURN_ROW_ESTIMATE_PX = 220;
/** 视口外预渲染行数；只影响平滑滚动余量，不改变首屏 DOM 随轮数增长。 */
export const TURN_OVERSCAN = 5;

export interface TurnListItem {
  key: string;
}

/** 外部显式定位（如深链历史 Run 摘要）在写 scrollTop 前广播，虚拟列表据此让出首次贴底。 */
export const CONVERSATION_SCROLL_INTENT_EVENT = 'conversation-scroll-intent';

export interface TurnJumpRequest {
  /** 目标轮 key（runId 或 `pending`）。 */
  key: string;
  /** 每次点选递增，确保同一轮重复点选也会重新滚动。 */
  token: number;
}

interface VirtualizedTurnListProps<T extends TurnListItem> {
  turns: readonly T[];
  /** 常驻挂载、不参与虚拟化的最后一轮（流式/待启动）。 */
  liveTailKey?: string;
  /** 会话 key：行高缓存与测高 key 的作用域，切会话不串。 */
  sessionKey: string;
  /** 真正的滚动容器；为空或尚未布局时降级为全量渲染。 */
  scrollElement?: HTMLElement | null;
  jump?: TurnJumpRequest | null;
  onJumpApplied?: (key: string) => void;
  /** T-154：回合进入虚拟窗口时通知调用方按需水合正文。 */
  onTurnVisible?: (key: string) => void;
  renderTurn: (turn: T) => ReactNode;
}

function turnAnchorProps(turnKey: string) {
  return {
    'data-turn-anchor': '',
    'data-turn-key': turnKey,
    tabIndex: -1 as const,
  };
}

function FullTurnList<T extends TurnListItem>({ turns, renderTurn }: {
  turns: readonly T[]; renderTurn: (turn: T) => ReactNode;
}) {
  return <div className="conversation-turn-list" data-virtualized-turns="false">
    {turns.map((turn) => <div key={turn.key} className="conversation-turn" {...turnAnchorProps(turn.key)}>
      {renderTurn(turn)}
    </div>)}
  </div>;
}

function focusTurn(root: HTMLElement | null, key: string): boolean {
  if (!root) return false;
  const nodes = root.querySelectorAll<HTMLElement>('[data-turn-key]');
  for (const node of nodes) {
    if (node.dataset.turnKey !== key) continue;
    node.focus({ preventScroll: true });
    return true;
  }
  return false;
}

function VirtualTurnRows<T extends TurnListItem>({
  turns, liveTailKey, sessionKey, scrollElement, jump, onJumpApplied, onTurnVisible, renderTurn,
}: VirtualizedTurnListProps<T> & { scrollElement: HTMLElement }) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const [focusKey, setFocusKey] = useState<string>();
  /**
   * T-154：首屏窗口含 overscan 行，不能在打开瞬间把最近 8 之外的回合也水合。
   * 只有用户真实上翻/滚动后才对进入窗口的旧回合按需加载。
   */
  const [userScrolled, setUserScrolled] = useState(false);
  const reducedMotion = usePrefersReducedMotion();

  const virtualTurns = useMemo(
    () => (liveTailKey ? turns.filter((turn) => turn.key !== liveTailKey) : turns),
    [turns, liveTailKey],
  );
  const liveTurn = liveTailKey ? turns.find((turn) => turn.key === liveTailKey) : undefined;

  // 行 key 带会话前缀：离屏卸载重挂后仍能命中上次实测高度，跨会话不串。
  const getItemKey = useCallback(
    (index: number) => `${sessionKey}\u0000${virtualTurns[index]?.key ?? index}`,
    [sessionKey, virtualTurns],
  );
  const estimateSize = useCallback(() => TURN_ROW_ESTIMATE_PX, []);
  const getScrollElement = useCallback(() => scrollElement, [scrollElement]);

  /**
   * 虚拟区在滚动内容中的起始偏移（包含“加载更早记录”和容器 padding）。
   * 不传 scrollMargin 时，视口判断会把整个虚拟区上移，底部几轮会被误判为
   * 不在窗口内；点选跳转也会整体偏一轮。
   */
  const syncScrollMargin = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !scrollElement) return;
    const margin = canvas.getBoundingClientRect().top
      - scrollElement.getBoundingClientRect().top
      + scrollElement.scrollTop;
    const next = Math.max(0, Math.round(margin));
    setScrollMargin((current) => (Math.abs(current - next) <= 1 ? current : next));
  }, [scrollElement]);

  const virtualizer = useVirtualizer({
    count: virtualTurns.length,
    getScrollElement,
    estimateSize,
    overscan: TURN_OVERSCAN,
    getItemKey,
    scrollMargin,
  });

  useLayoutEffect(() => { syncScrollMargin(); }, [syncScrollMargin, turns.length]);

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => syncScrollMargin());
    observer.observe(scrollElement);
    if (canvasRef.current) observer.observe(canvasRef.current);
    return () => observer.disconnect();
  }, [scrollElement, syncScrollMargin]);

  const virtualItems = virtualizer.getVirtualItems();
  // T-154：只对用户主动滚动后进入窗口的旧行请求正文；去重/缓存由 Provider 负责。
  useEffect(() => {
    if (!onTurnVisible || !userScrolled) return;
    virtualItems.forEach((item) => {
      const turn = virtualTurns[item.index];
      if (turn) onTurnVisible(turn.key);
    });
  }, [onTurnVisible, userScrolled, virtualItems, virtualTurns]);
  const appliedJump = useRef<number | undefined>(undefined);
  const totalSize = virtualizer.getTotalSize();
  /**
   * 测高会让内容总高变化；若用户本来就在底部，必须跟着写回 scrollTop，
   * 否则首屏会停在“差 100 多 px 到底”的位置，当前轮也会被误判为上一轮。
   * 只在底部附近生效，上翻后立即让位给用户。
   */
  const stickToBottom = useRef(true);
  /**
   * T-229：首屏/切会话会经历“全量渲染 → 窗口化 → 实测高度”多次高度变化。
   * 只有真实用户滚动意图（滚轮、触摸、滚动条拖拽、键盘翻页、逐轮跳转）才能
   * 关闭首次贴底；程序化定位或测高造成的中间 gap 不得让首屏停在中段。
   * 每次切会话同步重置，避免沿用上一会话的滚动状态。
   */
  const initialPin = useRef(true);
  const userScrollIntent = useRef(false);
  const activeSessionKey = useRef(sessionKey);
  useEffect(() => {
    const markUserScrolled = () => {
      userScrollIntent.current = true;
      initialPin.current = false;
      setUserScrolled(true);
    };
    const markPointerIntent = (event: PointerEvent) => {
      // 点击消息内容不算滚动；只有滚动条拖拽（target 为滚动容器本身）才让位。
      if (event.target !== scrollElement) return;
      userScrollIntent.current = true;
      initialPin.current = false;
    };
    const markKeyIntent = (event: KeyboardEvent) => {
      if (!['ArrowUp', 'PageUp', 'Home', ' '].includes(event.key)) return;
      userScrollIntent.current = true;
      initialPin.current = false;
    };
    const markExplicitIntent = () => {
      userScrollIntent.current = true;
      initialPin.current = false;
    };
    scrollElement.addEventListener('wheel', markUserScrolled, { passive: true });
    scrollElement.addEventListener('touchstart', markUserScrolled, { passive: true });
    scrollElement.addEventListener('pointerdown', markPointerIntent);
    scrollElement.addEventListener('keydown', markKeyIntent);
    scrollElement.addEventListener(CONVERSATION_SCROLL_INTENT_EVENT, markExplicitIntent);
    return () => {
      scrollElement.removeEventListener('wheel', markUserScrolled);
      scrollElement.removeEventListener('touchstart', markUserScrolled);
      scrollElement.removeEventListener('pointerdown', markPointerIntent);
      scrollElement.removeEventListener('keydown', markKeyIntent);
      scrollElement.removeEventListener(CONVERSATION_SCROLL_INTENT_EVENT, markExplicitIntent);
    };
  }, [scrollElement]);
  useEffect(() => {
    const onScroll = () => {
      const gap = scrollElement.scrollHeight - scrollElement.scrollTop - scrollElement.clientHeight;
      if (initialPin.current && !userScrollIntent.current) return;
      stickToBottom.current = gap < 96;
      if (!stickToBottom.current) {
        initialPin.current = false;
        if (userScrollIntent.current) setUserScrolled(true);
      }
    };
    scrollElement.addEventListener('scroll', onScroll, { passive: true });
    return () => scrollElement.removeEventListener('scroll', onScroll);
  }, [scrollElement]);
  useLayoutEffect(() => {
    // 切会话（含空会话 → 长会话）：先同步重置贴底状态，再执行首屏贴底。
    if (activeSessionKey.current !== sessionKey) {
      activeSessionKey.current = sessionKey;
      stickToBottom.current = true;
      initialPin.current = true;
      userScrollIntent.current = false;
      setFocusKey(undefined);
      setUserScrolled(false);
    }
    if (focusKey) return;
    const bottom = Math.max(0, scrollElement.scrollHeight - scrollElement.clientHeight);
    const gap = bottom - scrollElement.scrollTop;
    if (initialPin.current && !userScrollIntent.current) {
      if (Math.abs(gap) > 1) scrollElement.scrollTop = bottom;
      return;
    }
    // 有意图的上翻（gap 明显变大）必须先于 scroll 事件也能被这里识别，避免
    // 流式 delta 触发的 layout effect 把用户拉回底部。
    if (!stickToBottom.current || gap >= 96) {
      stickToBottom.current = false;
      return;
    }
    if (Math.abs(gap) <= 1) return;
    scrollElement.scrollTop = bottom;
  }, [focusKey, scrollElement, sessionKey, totalSize, virtualItems.length]);

  // 点选导航：目标行可能没有 DOM，必须让 virtualizer 先把它纳入窗口再滚。
  useEffect(() => {
    if (!jump || appliedJump.current === jump.token) return;
    appliedJump.current = jump.token;
    // 点选导航是明确的“离开底部”意图，后续测高不得再把视口拉回去。
    initialPin.current = false;
    userScrollIntent.current = true;
    stickToBottom.current = false;
    if (jump.key === liveTailKey) {
      scrollElement.scrollTo({ top: scrollElement.scrollHeight, behavior: reducedMotion ? 'auto' : 'smooth' });
      setFocusKey(jump.key);
      onJumpApplied?.(jump.key);
      return;
    }
    const index = virtualTurns.findIndex((turn) => turn.key === jump.key);
    if (index < 0) return;
    virtualizer.scrollToIndex(index, { align: 'start', behavior: reducedMotion ? 'auto' : 'smooth' });
    setFocusKey(jump.key);
    onJumpApplied?.(jump.key);
  }, [jump, liveTailKey, onJumpApplied, reducedMotion, scrollElement, virtualTurns, virtualizer]);

  // 目标行进入窗口后把焦点交给该轮；平滑滚动期间可能要多等几帧。
  useEffect(() => {
    if (!focusKey) return;
    if (focusTurn(rootRef.current, focusKey)) setFocusKey(undefined);
  }, [focusKey, virtualItems]);

  useEffect(() => {
    if (!focusKey) return;
    const timer = window.setTimeout(() => setFocusKey(undefined), 2500);
    return () => window.clearTimeout(timer);
  }, [focusKey]);

  return <div ref={rootRef} className="conversation-turn-stream">
    <div ref={canvasRef} className="conversation-turn-virtual" data-testid="conversation-turn-virtual"
      style={{ position: 'relative', width: '100%', height: Math.max(0, virtualizer.getTotalSize() - scrollMargin) }}>
      {virtualItems.map((item) => {
        const turn = virtualTurns[item.index];
        if (!turn) return null;
        return <div key={item.key} ref={virtualizer.measureElement} data-index={item.index}
          className="conversation-turn conversation-turn-virtual-row" {...turnAnchorProps(turn.key)}
          style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${item.start - scrollMargin}px)` }}>
          {renderTurn(turn)}
        </div>;
      })}
    </div>
    {liveTurn && <div className="conversation-turn" {...turnAnchorProps(liveTurn.key)}>
      {renderTurn(liveTurn)}
    </div>}
  </div>;
}

/**
 * 长会话轮列表：只渲染视口 ± 缓冲，最后一轮常驻挂载。
 *
 * jsdom / 尚未布局的滚动容器（clientHeight=0）降级为全量渲染，保证首帧
 * 与无障碍测试不白屏；真实浏览器在 layout effect 后切换到窗口化。
 */
export function VirtualizedTurnList<T extends TurnListItem>(props: VirtualizedTurnListProps<T>) {
  const { turns, renderTurn, scrollElement } = props;
  const [virtualizable, setVirtualizable] = useState(false);

  useLayoutEffect(() => {
    setVirtualizable(Boolean(scrollElement && scrollElement.clientHeight > 0 && scrollElement.clientWidth > 0));
  }, [scrollElement, turns.length]);

  if (!virtualizable || !scrollElement) {
    return <FullTurnList turns={turns} renderTurn={renderTurn} />;
  }
  return <VirtualTurnRows {...props} scrollElement={scrollElement} />;
}
