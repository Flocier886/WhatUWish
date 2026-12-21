/**
 * Runtime Event 流状态文案的唯一来源（T-309 D230）。
 * RunStreamProvider 的连接状态 message 与 ChatPage 的 ConnectionStatusNotice 共用，
 * 避免重连/回退文案在两处漂移。
 */
export const RECONNECTING_COPY = '连接中断，正在重新连接…';
export const RECONNECTED_COPY = '已重新连接，继续接收运行输出。';
export const REPLAY_FALLBACK_COPY = '实时连接不可用，正在通过历史回放跟踪运行。';
export const RECOVERY_FAILED_COPY = '运行输出连接已断开，且无法回补已提交的过程。';
