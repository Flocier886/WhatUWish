import { formatExactTokenCount, hasTokenSummary } from '@/domain/runtime/observability';
import { isTerminalStatus, type RunSummary } from '@/domain/runtime/types';
import { ContextRing } from '../ContextRing';
import styles from './RunObservabilityOverview.module.css';

function tokenValue(value: number | null | undefined): string {
  return value === null || value === undefined ? '未提供' : formatExactTokenCount(value);
}

/**
 * 检查器概览：上下文占用 + Run token 汇总。
 * tokenSummary 全空时整块隐藏；运行未结束时 contextUsage 缺失显示“等待用量”，
 * 已结束且完全无数据时不再常驻“等待用量”。不显示 0%。
 */
export function RunObservabilityOverview({ run }: { run?: RunSummary }) {
  if (!run) return null;
  const summary = run.tokenSummary;
  const showSummary = hasTokenSummary(summary);
  const settled = run.status !== 'WAITING_USER_INPUT' && isTerminalStatus(run.status);
  if (settled && !run.contextUsage && !showSummary) return null;
  return <section className={styles.overview} aria-label="运行用量">
    <ContextRing usage={run.contextUsage ?? null} variant="detail"
      cachedPromptTokens={summary?.cachedPromptTokens} settled={settled} />
    {showSummary && summary && <div className={styles.summary}>
      <h3>Token 汇总</h3>
      <dl>
        <div><dt>输入</dt><dd>{tokenValue(summary.promptTokens)}</dd></div>
        <div><dt>输出</dt><dd>{tokenValue(summary.completionTokens)}</dd></div>
        <div><dt>合计</dt><dd>{tokenValue(summary.totalTokens)}</dd></div>
        <div><dt>缓存</dt><dd>{tokenValue(summary.cachedPromptTokens)}</dd></div>
        <div><dt>调用次数</dt><dd>{tokenValue(summary.invocationCount)}</dd></div>
        <div><dt>失败次数</dt><dd>{tokenValue(summary.failedInvocationCount)}</dd></div>
      </dl>
    </div>}
  </section>;
}
