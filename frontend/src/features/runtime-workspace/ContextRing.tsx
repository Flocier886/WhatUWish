import { useEffect, useId, useRef, useState } from 'react';
import { cacheStatusCopy, contextUsedTokens, formatExactTokenCount, formatTokenCount } from '@/domain/runtime/observability';
import type { ContextUsage } from '@/domain/runtime/types';
import styles from './ContextRing.module.css';

export interface ContextRingProps {
  /** undefined 表示没有可展示的 Run；null 表示 Run 存在但还没有实测用量。 */
  usage?: ContextUsage | null;
  variant?: 'compact' | 'detail';
  /** 回放 tokenSummary 提供的 cached 数；只在 cacheStatus=REPORTED 时展示。 */
  cachedPromptTokens?: number | null;
  /** Run 已终态：无实测/无缓存计数时不再显示“等待用量/等待汇总”。 */
  settled?: boolean;
}

const RING_RADIUS = 9;
const RING_STROKE = 3;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function resolveView(usage: ContextUsage | null | undefined) {
  const used = contextUsedTokens(usage);
  const max = usage?.maxTokens ?? null;
  const ratio = used !== null && max !== null && max > 0 ? Math.min(1, used / max) : null;
  const pct = ratio === null ? null
    : ratio > 0 && ratio < 0.01 ? '<1'
    : ratio > 0.99 && ratio < 1 ? '>99'
    : Math.round(ratio * 100);
  const tone = ratio === null ? 'neutral' : ratio >= 0.9 ? 'danger' : ratio >= 0.7 ? 'warn' : 'normal';
  return { used, max, ratio, pct, tone };
}

function RingGraphic({ ratio }: { ratio: number | null }) {
  // 有实测比例时画完整轨道 + 进度弧；无窗口上限/无实测时只画一个中性蓝色细圆环，
  // 不画虚线圈，也不伪造 0% 进度。
  return (
    <svg className={styles.ringSvg} width="22" height="22" viewBox="0 0 22 22" aria-hidden="true" focusable="false">
      {ratio === null ? (
        <circle
          className={styles.ringOutline}
          cx="11" cy="11" r={RING_RADIUS}
          fill="none" strokeWidth={2.5}
          data-testid="context-ring-outline"
        />
      ) : (
        <>
          <circle
            className={styles.ringTrack}
            cx="11" cy="11" r={RING_RADIUS}
            fill="none" strokeWidth={RING_STROKE}
          />
          <circle
            className={styles.ringProgress}
            data-testid="context-ring-progress"
            cx="11" cy="11" r={RING_RADIUS}
            fill="none" strokeWidth={RING_STROKE} strokeLinecap="round"
            strokeDasharray={`${RING_CIRCUMFERENCE * ratio} ${RING_CIRCUMFERENCE * (1 - ratio)}`}
            transform="rotate(-90 11 11)"
          />
        </>
      )}
    </svg>
  );
}

/**
 * 上下文用量蓝环：
 * - 有窗口上限：蓝色圆环展示已用/上限比例，>90% 改用现有危险色；
 * - 无窗口上限：只画中性蓝色细圆环，不画假百分比/虚线圈；
 * - 无实测：按 settled 显示“等待用量/未提供用量”，不显示 0%；
 * - compact：22px 圆环按钮，悬停/聚焦/点击展开明细；detail：圆环 + 明细并排。
 * 缓存只在 REPORTED/NOT_SUPPORTED 时展示，且不计算命中率。
 */
export function ContextRing({ usage, variant = 'compact', cachedPromptTokens, settled = false }: ContextRingProps) {
  const { used, max, ratio, pct, tone } = resolveView(usage);
  const showCache = usage?.cacheStatus === 'REPORTED' || usage?.cacheStatus === 'NOT_SUPPORTED';
  // 只在有明确缓存状态时展示；未知状态不冒充“已上报”或命中率。
  const cache = showCache ? cacheStatusCopy(usage, cachedPromptTokens, settled) : null;
  const measuredLabel = used !== null
    ? ratio !== null && max !== null
      ? `上下文已用 ${formatExactTokenCount(used)} / ${formatExactTokenCount(max)} tokens，${pct}%`
      : `上下文已用 ${formatExactTokenCount(used)} tokens，未提供窗口上限`
    : settled ? '本次运行未提供实测用量' : '上下文等待实测用量';
  const label = cache ? `${measuredLabel}；${cache}` : measuredLabel;
  const visible = ratio !== null && max !== null
    ? `${formatTokenCount(used)} / ${formatTokenCount(max)} · ${pct}%`
    : used !== null ? `${formatTokenCount(used)} tokens` : settled ? '未提供用量' : '等待用量';
  const detailPrimary = ratio !== null && max !== null
    ? `${pct}%`
    : used !== null ? `${formatTokenCount(used)} tokens` : settled ? '未提供用量' : '等待用量';
  const detailSecondary = ratio !== null && max !== null
    ? `已用 ${formatExactTokenCount(used)} / ${formatExactTokenCount(max)} tokens`
    : used !== null
      ? `已用 ${formatExactTokenCount(used)} tokens · 未提供窗口上限`
      : settled ? '运行已结束，没有上报上下文用量' : '等待模型返回实测用量';

  const panelId = useId();
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const open = pinned || (!dismissed && (hovered || focused));

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setPinned(false);
        setDismissed(true);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setPinned(false);
      setDismissed(true);
      setHovered(false);
      setFocused(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (variant === 'detail') {
    return (
      <div className={styles.detail} data-tone={tone} data-testid="context-ring" role="img" aria-label={label} title={label}>
        <span className={styles.detailRing} aria-hidden="true">
          <RingGraphic ratio={ratio} />
        </span>
        <div className={styles.detailText}>
          <strong>{detailPrimary}</strong>
          <span>{detailSecondary}</span>
          {cache && <small>{cache}</small>}
        </div>
      </div>
    );
  }

  const detailBody = (
    <div
      id={panelId}
      className={styles.popover}
      role="tooltip"
      data-testid="context-ring-panel"
    >
      <div className={styles.popoverHead}>
        <span className={styles.popoverTitle}>上下文用量</span>
        <strong className={styles.popoverPrimary}>{detailPrimary}</strong>
      </div>
      <span className={styles.popoverMeta}>{detailSecondary}</span>
      {cache && <span className={styles.popoverCache}>{cache}</span>}
    </div>
  );

  return (
    <span ref={rootRef} className={styles.compact} data-tone={tone}>
      <button
        type="button"
        className={styles.ringButton}
        data-testid="context-ring"
        data-tone={tone}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-describedby={open ? panelId : undefined}
        title={open ? undefined : label}
        onMouseEnter={() => {
          setDismissed(false);
          setHovered(true);
        }}
        onMouseLeave={() => {
          setHovered(false);
        }}
        onFocus={() => {
          setDismissed(false);
          setFocused(true);
        }}
        onBlur={() => {
          setFocused(false);
          setPinned(false);
        }}
        onClick={() => {
          if (pinned) {
            setPinned(false);
            setDismissed(true);
          } else {
            setDismissed(false);
            setPinned(true);
          }
        }}
      >
        <RingGraphic ratio={ratio} />
        {/* 可见信息留在 title / aria-label / 明细浮层；此处保留完整摘要供读屏与旧断言读取。 */}
        <span className={styles.srOnly}>{cache ? `${visible}；${cache}` : visible}</span>
      </button>
      {open && detailBody}
    </span>
  );
}
