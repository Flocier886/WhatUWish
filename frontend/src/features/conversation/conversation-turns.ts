import { sanitizeAssistantText } from '@/domain/runtime/run-timeline';
import type { RunHydrationState, RunSummary, UserInputStatus } from '@/domain/runtime/types';
import { visibleRunTask } from '@/features/prompt-contexts/conversationSelectionContext';
import { resolveRunQuestionPhase } from './process-status';

/**
 * T-20261210-48 S8：把“用户输入 + 其后的过程/回答”投影成一等轮模型。
 *
 * 本仓一个 Run 就是一个完整轮次（task + 过程/回答），所以轮模型直接从
 * Run 快照派生，不新增事件字段，也不改回放契约。流式追加只更新 Run 内部
 * 内容，轮 key（runId）保持不变；本地待启动消息用固定 key `pending`。
 */
export type ConversationTurnStatus = RunSummary['status'] | 'PENDING' | 'ANSWERED' | 'EXPIRED';

/** T-154：摘要 / 水合中 / 已装正文 / 水合失败。 */
export type TurnHydration = RunHydrationState;

export interface ConversationTurn {
  /** 稳定 key：真实 Run 用 runId，待启动消息用 `pending`。 */
  key: string;
  /** 真实 Run 的 runId；待启动消息没有。 */
  runId?: string;
  /** 用户输入首句（截断），用于导航摘要。 */
  userPreview: string;
  /** T-154：助手回答摘要（来自已拿到的 Run summary，清洗 + 截断）。 */
  assistantPreview?: string;
  /** 轮开始时间（ISO）；待启动消息没有。 */
  startedAt?: string;
  /** 已格式化时间，供导航直接展示。 */
  timeLabel?: string;
  status: ConversationTurnStatus;
  statusLabel: string;
  /** 仍在推进（含等待回答/待启动），用于导航状态点。 */
  isLive: boolean;
  /** T-154：该 Run 是否正在重连；只标记对应回合。 */
  reconnecting?: boolean;
  /** T-154：正文水合状态；缺省视为已装载（旧路径/全量回退）。 */
  hydration?: TurnHydration;
  /** T-154：已装事件数；仅 ready 时有意义。 */
  eventCount?: number;
  /** T-154：回合耗时（开始到结束）；运行中不填。 */
  durationMs?: number;
}

/** 默认出现逐轮导航的最少轮数。 */
export const TURN_NAVIGATOR_MIN_TURNS = 8;
/** T-154：首屏只水合最近 N 个 Run 的正文。 */
export const RECENT_TURN_HYDRATION_COUNT = 8;

const PREVIEW_MAX_CHARS = 46;
const ASSISTANT_PREVIEW_MAX_CHARS = 60;
const PENDING_TURN_KEY = 'pending';

/** 取用户输入的首句并截断；不解析 Markdown，避免把内部标记带进导航。 */
export function turnUserPreview(task: string | undefined, maxChars = PREVIEW_MAX_CHARS): string {
  const raw = (task ?? '').trim();
  if (!raw) return '（空消息）';
  // 先取第一行非空文本，再按句末标点取首句；空行/多行提示不把整段塞进导航。
  const firstLine = raw.split(/\r?\n/u).find((line) => line.trim()) ?? raw;
  const normalized = firstLine.replace(/\s+/gu, ' ').trim();
  const [firstSentence] = normalized.split(/[。！？!?]/u);
  const sentence = (firstSentence || normalized).trim();
  const limit = Math.max(8, maxChars);
  return sentence.length > limit ? `${sentence.slice(0, limit - 1).trimEnd()}…` : sentence;
}

/**
 * T-20261214-184：轮次导航只看 `run.task` 的可见正文，避免把 `# userselect:`
 * 尾块带进导航；空正文+引用时用可读占位，而不是“（空消息）”。
 */
function turnUserPreviewFromTask(task: string | undefined): string {
  const { text, referenceCount } = visibleRunTask(task ?? '');
  if (!text && referenceCount > 0) return `引用 ${referenceCount} 段对话`;
  return turnUserPreview(text);
}

/** 本地时间：当天只显示 HH:mm，跨天补 MM-DD。测试可注入 now 保持确定性。 */
export function formatTurnTime(value: string | undefined, now: Date = new Date()): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  const pad = (input: number) => String(input).padStart(2, '0');
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const sameDay = date.getFullYear() === now.getFullYear()
    && date.getMonth() === now.getMonth()
    && date.getDate() === now.getDate();
  return sameDay ? time : `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${time}`;
}

/** T-154：兼容未知 status；不抛错，显示“未知状态”。 */
export function turnStatusLabel(status: ConversationTurnStatus | string | undefined): string {
  if (status === 'PENDING') return '发送中';
  if (status === 'QUEUED') return '排队中';
  if (status === 'CONNECTING') return '准备中';
  if (status === 'RUNNING') return '运行中';
  if (status === 'WAITING_USER_INPUT') return '等待回答';
  if (status === 'ANSWERED') return '已回答';
  if (status === 'EXPIRED') return '问题已过期';
  if (status === 'FAILED') return '失败';
  if (status === 'CANCELLED') return '已停止';
  if (status === 'COMPLETED') return '已完成';
  if (status === 'DISCONNECTED') return '已断开';
  return '未知状态';
}

/**
 * T-154：助手预览复用主对话清洗，再压成单行并截断；
 * 无有效文本时返回 undefined，绝不补造占位文本。
 */
export function turnAssistantPreview(summary: string | undefined, maxChars = ASSISTANT_PREVIEW_MAX_CHARS): string | undefined {
  const sanitized = sanitizeAssistantText(summary ?? '');
  const normalized = sanitized.replace(/\s+/gu, ' ').trim();
  if (!normalized) return undefined;
  const limit = Math.max(8, maxChars);
  return normalized.length > limit ? `${normalized.slice(0, limit - 1).trimEnd()}…` : normalized;
}

/** T-154：终态 Run 的账面耗时；缺时间或时间非法时不伪造。 */
export function turnDurationMs(startedAt?: string, finishedAt?: string): number | undefined {
  if (!startedAt || !finishedAt) return undefined;
  const start = Date.parse(startedAt);
  const end = Date.parse(finishedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return undefined;
  return end - start;
}

function isLiveStatus(status: ConversationTurnStatus): boolean {
  return status === 'PENDING' || status === 'QUEUED' || status === 'CONNECTING'
    || status === 'RUNNING' || status === 'WAITING_USER_INPUT';
}

export interface BuildConversationTurnsOptions {
  /** T-154：按 runId 标正文水合状态；缺省视为 ready（全量回退路径）。 */
  hydrationByRunId?: Readonly<Record<string, TurnHydration>>;
  /** T-154：逐 Run 重连标记；只落到对应回合。 */
  reconnectingRunIds?: ReadonlySet<string>;
  /** T-154：已装事件数；只在 ready 时由调用方提供。 */
  eventCountByRunId?: Readonly<Record<string, number>>;
  /** HITL 问题生命周期；终态快照覆盖源 Run 的 WAITING_USER_INPUT 展示。 */
  userInputStatusByRunId?: Readonly<Record<string, UserInputStatus>>;
}

/**
 * 从 Run 快照派生稳定轮列表。
 *
 * 只按调用方给定的顺序投影，不重排、不补造轮次；待启动消息作为最后一轮
 * 使用固定 key，首个 RUN_CREATED 到达后由真实 Run 接管。
 */
export function buildConversationTurns(
  runs: readonly RunSummary[],
  pendingTask?: string,
  now: Date = new Date(),
  options: BuildConversationTurnsOptions = {},
): ConversationTurn[] {
  const turns = runs.map((run): ConversationTurn => {
    const hydration = options.hydrationByRunId?.[run.runId] ?? 'ready';
    const eventCount = hydration === 'ready' ? options.eventCountByRunId?.[run.runId] : undefined;
    const durationMs = turnDurationMs(run.startedAt, run.finishedAt);
    const questionPhase = resolveRunQuestionPhase(run.status, options.userInputStatusByRunId?.[run.runId]);
    const effectiveStatus: ConversationTurnStatus = run.status === 'WAITING_USER_INPUT'
      && (questionPhase === 'ANSWERED' || questionPhase === 'EXPIRED' || questionPhase === 'CANCELLED')
      ? questionPhase
      : run.status;
    return {
      key: run.runId,
      runId: run.runId,
      userPreview: turnUserPreviewFromTask(run.task),
      assistantPreview: turnAssistantPreview(run.summary),
      startedAt: run.startedAt,
      timeLabel: formatTurnTime(run.startedAt, now),
      status: effectiveStatus,
      statusLabel: effectiveStatus === run.status
        ? turnStatusLabel(run.statusRaw ?? run.status)
        : turnStatusLabel(effectiveStatus),
      isLive: isLiveStatus(effectiveStatus),
      ...(options.reconnectingRunIds?.has(run.runId) ? { reconnecting: true } : {}),
      hydration,
      ...(eventCount !== undefined ? { eventCount } : {}),
      ...(durationMs !== undefined ? { durationMs } : {}),
    };
  });
  if (pendingTask !== undefined) {
    turns.push({
      key: PENDING_TURN_KEY,
      userPreview: turnUserPreviewFromTask(pendingTask),
      status: 'PENDING',
      statusLabel: turnStatusLabel('PENDING'),
      isLive: true,
      hydration: 'ready',
    });
  }
  return turns;
}

/** 待启动消息的固定轮 key。 */
export const PENDING_TURN_ID = PENDING_TURN_KEY;
