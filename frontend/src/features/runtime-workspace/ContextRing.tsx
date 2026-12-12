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

const RADIUS = 9;
const STROKE = 3;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

function resolveView(usage: ContextUsage | null | undefined) {
  const used = contextUsedTokens(usage);
  const max = usage?.maxTokens ?? null;
  const ratio = used !== null && max !== null ? Math.min(1, used / max) : null;
  const pct = ratio === null ? null : Math.round(ratio * 100);
  const tone = ratio === null ? 'neutral' : ratio >= 0.9 ? 'danger' : ratio >= 0.7 ? 'warn' : 'normal';
  return { used, max, ratio, pct, tone };
}

/** 环形有文本替代；无实测/maxTokens 未配置时绝不画 0% 或假百分比。 */
export function ContextRing({ usage, variant = 'compact', cachedPromptTokens }: ContextRingProps) {
  const { used, max, ratio, pct, tone } = resolveView(usage);
  const cache = cacheStatusCopy(usage, cachedPromptTokens);
  const measuredLabel = used !== null
    ? ratio !== null && max !== null
      ? `上下文已用 ${formatExactTokenCount(used)} / ${formatExactTokenCount(max)} tokens，${pct}%`
      : `上下文已用 ${formatExactTokenCount(used)} tokens，窗口未配置`
    : '上下文等待实测用量';
  const label = cache ? `${measuredLabel}；${cache}` : measuredLabel;
  const visible = ratio !== null ? `${pct}%` : used !== null ? `${formatTokenCount(used)} tokens` : '等待用量';
  const detailSecondary = ratio !== null && max !== null
    ? `已用 ${formatTokenCount(used)} / ${formatTokenCount(max)} tokens`
    : used !== null
      ? `已用 ${formatTokenCount(used)} tokens · 窗口未配置`
      : '等待模型返回实测用量';
  const dash = ratio === null ? 0 : CIRCUMFERENCE * ratio;

  const ring = <svg className={styles.ringSvg} width={variant === 'detail' ? 40 : 18} height={variant === 'detail' ? 40 : 18}
    viewBox="0 0 22 22" aria-hidden="true" focusable="false">
    <circle cx="11" cy="11" r={RADIUS} fill="none" stroke="currentColor" strokeOpacity=".18" strokeWidth={STROKE}
      strokeDasharray={ratio === null ? '2 3' : undefined} />
    {ratio !== null && <circle cx="11" cy="11" r={RADIUS} fill="none" stroke="currentColor" strokeWidth={STROKE}
      strokeLinecap="round" strokeDasharray={`${dash} ${CIRCUMFERENCE - dash}`} transform="rotate(-90 11 11)" />}
  </svg>;

  if (variant === 'detail') {
    return <div className={styles.detail} data-tone={tone} data-testid="context-ring" role="img" aria-label={label} title={label}>
      {ring}
      <div className={styles.detailText}>
        <strong>{visible}</strong>
        <span>{detailSecondary}</span>
        {cache && <small>{cache}</small>}
      </div>
    </div>;
  }

  return <span className={styles.compact} data-tone={tone} data-testid="context-ring" role="img" aria-label={label} title={label}>
    {ring}
    <span className={styles.compactLabel}>{visible}</span>
  </span>;
}
