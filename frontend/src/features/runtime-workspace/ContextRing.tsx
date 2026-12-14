import { cacheStatusCopy, contextUsedTokens, formatExactTokenCount, formatTokenCount } from '@/domain/runtime/observability';
import type { ContextUsage } from '@/domain/runtime/types';
import styles from './ContextRing.module.css';

export interface ContextRingProps {
  /** undefined 表示没有可展示的 Run；null 表示 Run 存在但还没有实测用量。 */
  usage?: ContextUsage | null;
  variant?: 'compact' | 'detail';
  /** 回放 tokenSummary 提供的 cached 数；只在 cacheStatus=REPORTED 时展示。 */
  cachedPromptTokens?: number | null;
}

function resolveView(usage: ContextUsage | null | undefined) {
  const used = contextUsedTokens(usage);
  const max = usage?.maxTokens ?? null;
  const ratio = used !== null && max !== null && max > 0 ? Math.min(1, used / max) : null;
  const pct = ratio === null ? null : Math.round(ratio * 100);
  const tone = ratio === null ? 'neutral' : ratio >= 0.9 ? 'danger' : ratio >= 0.7 ? 'warn' : 'normal';
  return { used, max, ratio, pct, tone };
}

/**
 * T-20261214-178：用水平进度条 + 数字替代圆环。
 * - 有窗口上限：显示“已用 / 上限 · 百分比”+ 进度条；
 * - 无窗口上限：只显示已用 token 文本，不画任何占位圈/虚线圈；
 * - 无实测：显示“等待用量”，不显示 0%。
 * 缓存只在 REPORTED/NOT_SUPPORTED 时展示，且不计算命中率。
 */
export function ContextRing({ usage, variant = 'compact', cachedPromptTokens }: ContextRingProps) {
  const { used, max, ratio, pct, tone } = resolveView(usage);
  const showCache = usage?.cacheStatus === 'REPORTED' || usage?.cacheStatus === 'NOT_SUPPORTED';
  // 只在有明确缓存状态时展示；未知状态不冒充“已上报”或命中率。
  const cache = showCache ? cacheStatusCopy(usage, cachedPromptTokens) : null;
  const measuredLabel = used !== null
    ? ratio !== null && max !== null
      ? `上下文已用 ${formatExactTokenCount(used)} / ${formatExactTokenCount(max)} tokens，${pct}%`
      : `上下文已用 ${formatExactTokenCount(used)} tokens，窗口未配置`
    : '上下文等待实测用量';
  const label = cache ? `${measuredLabel}；${cache}` : measuredLabel;
  const visible = ratio !== null && max !== null
    ? `${formatTokenCount(used)} / ${formatTokenCount(max)} · ${pct}%`
    : used !== null ? `${formatTokenCount(used)} tokens` : '等待用量';
  const detailPrimary = ratio !== null && max !== null
    ? `${pct}%`
    : used !== null ? `${formatTokenCount(used)} tokens` : '等待用量';
  const detailSecondary = ratio !== null && max !== null
    ? `已用 ${formatTokenCount(used)} / ${formatTokenCount(max)} tokens`
    : used !== null
      ? `已用 ${formatTokenCount(used)} tokens · 窗口未配置`
      : '等待模型返回实测用量';

  const bar = ratio !== null && pct !== null
    ? <span className={styles.bar} data-testid="context-bar" aria-hidden="true">
      <span className={styles.barFill} data-testid="context-bar-fill" style={{ width: `${pct}%` }} />
    </span>
    : null;

  if (variant === 'detail') {
    return <div className={styles.detail} data-tone={tone} data-testid="context-ring" role="img" aria-label={label} title={label}>
      <div className={styles.detailText}>
        <strong>{detailPrimary}</strong>
        {bar}
        <span>{detailSecondary}</span>
        {cache && <small>{cache}</small>}
      </div>
    </div>;
  }

  return <span className={styles.compact} data-tone={tone} data-testid="context-ring" role="img" aria-label={label} title={label}>
    <span className={styles.compactTop}>
      {bar}
      <span className={styles.compactLabel}>{visible}</span>
    </span>
    {cache && <span className={styles.compactCache}>{cache}</span>}
  </span>;
}
