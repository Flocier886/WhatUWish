import type { RunSummary, SessionSummary, UserInputStatus } from '@/domain/runtime/types';
import { formatSessionMeta } from '@/features/sessions/SessionRow';

/** 内存活跃 Run 的两种用户可见形态；不读取 `session.status`。 */
export type ContinuationActivity = 'running' | 'waiting';

export interface ContinuationActivityInfo {
  kind: ContinuationActivity;
  /** 最新一个有状态的 Run；运行中/等待回答聚焦与动作文案都指向它。 */
  runId: string;
}

/**
 * 合格会话：非归档、非本地壳，且有运行/摘要/消息之一。
 * 归档直链仍可只读打开，但不得作为“续接上次会话”入口。
 */
export function isEligibleContinuationSession(session: SessionSummary): boolean {
  if (session.archived === true || session.localOnly === true) return false;
  const summary = session.latestSummaryText?.trim() ?? '';
  return (session.runCount ?? 0) > 0 || summary.length > 0 || (session.messageCount ?? 0) > 0;
}

function updatedAtValue(value: string): number {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

/**
 * 选合格集合里 `updatedAt` 最新的一条；同一时间用 `sessionId` 升序确定顺序。
 * 不能直接取 `sessions[0]`：Provider 列表按置顶优先排序，置顶旧会话可能排在前面。
 */
export function selectContinuationSession(sessions: SessionSummary[]): SessionSummary | undefined {
  let selected: SessionSummary | undefined;
  sessions.forEach((session) => {
    if (!isEligibleContinuationSession(session)) return;
    if (!selected) {
      selected = session;
      return;
    }
    const diff = updatedAtValue(session.updatedAt) - updatedAtValue(selected.updatedAt);
    if (diff > 0 || (diff === 0 && session.sessionId.localeCompare(selected.sessionId) < 0)) {
      selected = session;
    }
  });
  return selected;
}

/**
 * 只用内存中的 Run 判定运行中/等待回答：
 * - 从最近插入的 Run 向前找，等待回答优先于运行中；
 * - 已被服务端判定不可停止的 Run 不再显示“运行中”；
 * - 冷启动时 `runsById` 为空 → 中性元信息，不猜状态。
 */
export function selectContinuationActivity(
  sessionId: string,
  runIdsBySession: Record<string, string[]>,
  runsById: Record<string, RunSummary>,
  unstoppableRunIds: ReadonlySet<string>,
  userInputStatusByRunId?: Readonly<Record<string, UserInputStatus>>,
): ContinuationActivityInfo | undefined {
  const runIds = runIdsBySession[sessionId] ?? [];
  for (let index = runIds.length - 1; index >= 0; index -= 1) {
    const runId = runIds[index];
    const run = runsById[runId];
    if (!run || run.isSuperseded === true) continue;
    if (run.status === 'WAITING_USER_INPUT') {
      const questionStatus = userInputStatusByRunId?.[runId];
      // 源 Run 回答后仍可能是 WAITING_USER_INPUT；问题已终结时不再显示“在等你回答”。
      if (questionStatus === 'ANSWERED' || questionStatus === 'EXPIRED' || questionStatus === 'CANCELLED') continue;
      return { kind: 'waiting', runId };
    }
    if ((run.status === 'CONNECTING' || run.status === 'RUNNING') && !unstoppableRunIds.has(runId)) {
      return { kind: 'running', runId };
    }
  }
  return undefined;
}

/** 复用侧栏的时间格式；只取最后一段，避免把置顶/状态前缀带进首页元信息。 */
export function continuationTimeLabel(session: SessionSummary, now: Date = new Date()): string {
  const meta = formatSessionMeta({ ...session, pinned: false, archived: false }, now);
  return meta.split(' · ').at(-1) ?? '刚刚';
}

function countLabel(session: SessionSummary): string {
  if ((session.runCount ?? 0) > 0) return `${session.runCount} 次运行`;
  if ((session.messageCount ?? 0) > 0) return `${session.messageCount} 条消息`;
  return '';
}

/** A 版元信息：状态文字必须可读，不只用颜色/图标表达。 */
export function continuationMeta(
  session: SessionSummary,
  activity: ContinuationActivityInfo | undefined,
  offline: boolean,
  now: Date = new Date(),
): string {
  const time = continuationTimeLabel(session, now);
  if (activity?.kind === 'running') return `上次会话正在运行 · ${time}`;
  if (activity?.kind === 'waiting') return `上次会话在等你回答 · ${time}`;
  if (offline) {
    const count = countLabel(session);
    return count ? `离线 · ${count} · ${time}` : `离线 · ${time}`;
  }
  if (session.status === 'FAILED') return `上次运行失败 · ${time}`;
  const count = countLabel(session);
  return count ? `上次会话 · ${count} · ${time}` : `上次会话 · ${time}`;
}

export function continuationAction(activity: ContinuationActivityInfo | undefined): string {
  if (activity?.kind === 'running') return '查看进度';
  if (activity?.kind === 'waiting') return '去回答';
  return '继续对话';
}

export function continuationTitle(session: SessionSummary): string {
  return session.title || '新建对话';
}
