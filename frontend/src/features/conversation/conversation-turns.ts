import type { RunSummary } from '@/domain/runtime/types';

/**
 * T-20261210-48 S8：把“用户输入 + 其后的过程/回答”投影成一等轮模型。
 *
 * 本仓一个 Run 就是一个完整轮次（task + 过程/回答），所以轮模型直接从
 * Run 快照派生，不新增事件字段，也不改回放契约。流式追加只更新 Run 内部
 * 内容，轮 key（runId）保持不变；本地待启动消息用固定 key `pending`。
 */
export type ConversationTurnStatus = RunSummary['status'] | 'PENDING';

export interface ConversationTurn {
  /** 稳定 key：真实 Run 用 runId，待启动消息用 `pending`。 */
  key: string;
  /** 真实 Run 的 runId；待启动消息没有。 */
  runId?: string;
  /** 用户输入首句（截断），用于导航摘要。 */
  userPreview: string;
  /** 轮开始时间（ISO）；待启动消息没有。 */
  startedAt?: string;
  /** 已格式化时间，供导航直接展示。 */
  timeLabel?: string;
  status: ConversationTurnStatus;
  statusLabel: string;
  /** 仍在推进（含等待回答/待启动），用于导航状态点。 */
  isLive: boolean;
}

/** 默认出现逐轮导航的最少轮数。 */
export const TURN_NAVIGATOR_MIN_TURNS = 8;

const PREVIEW_MAX_CHARS = 46;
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

export function turnStatusLabel(status: ConversationTurnStatus): string {
  if (status === 'PENDING') return '发送中';
  if (status === 'CONNECTING') return '准备中';
  if (status === 'RUNNING') return '运行中';
  if (status === 'WAITING_USER_INPUT') return '等待回答';
  if (status === 'FAILED') return '失败';
  if (status === 'CANCELLED') return '已停止';
  return '已完成';
}

function isLiveStatus(status: ConversationTurnStatus): boolean {
  return status === 'PENDING' || status === 'CONNECTING' || status === 'RUNNING' || status === 'WAITING_USER_INPUT';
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
): ConversationTurn[] {
  const turns = runs.map((run): ConversationTurn => ({
    key: run.runId,
    runId: run.runId,
    userPreview: turnUserPreview(run.task),
    startedAt: run.startedAt,
    timeLabel: formatTurnTime(run.startedAt, now),
    status: run.status,
    statusLabel: turnStatusLabel(run.status),
    isLive: isLiveStatus(run.status),
  }));
  if (pendingTask !== undefined) {
    turns.push({
      key: PENDING_TURN_KEY,
      userPreview: turnUserPreview(pendingTask),
      status: 'PENDING',
      statusLabel: turnStatusLabel('PENDING'),
      isLive: true,
    });
  }
  return turns;
}

/** 待启动消息的固定轮 key。 */
export const PENDING_TURN_ID = PENDING_TURN_KEY;
