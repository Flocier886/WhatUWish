import { askUserSnapshot } from '@/domain/runtime/run-timeline';
import type { RuntimeOperation } from '@/domain/runtime/runtime-operation';
import type { LlmFailedPayload, RunStatus, UserInputStatus } from '@/domain/runtime/types';

export function isStoppedStep(payload: LlmFailedPayload) {
  return payload.status === 'CANCELLED' || payload.errorCode === 'LLM_CANCELLED' || payload.errorCode === 'RUN_CANCELLED';
}

export type RunQuestionPhase = 'PENDING' | 'ANSWERED' | 'CANCELLED' | 'EXPIRED' | 'CLOSED';

/**
 * 问题生命周期统一口径：终态快照优先于源 Run 的 WAITING_USER_INPUT。
 * 后端 HITL 源 Run 回答后保持 WAITING_USER_INPUT，不能用它反推“还在等回答”。
 */
export function resolveRunQuestionPhase(
  runStatus?: RunStatus,
  snapshotStatus?: UserInputStatus,
): RunQuestionPhase | undefined {
  if (snapshotStatus === 'ANSWERED' || snapshotStatus === 'CANCELLED' || snapshotStatus === 'EXPIRED') {
    return snapshotStatus;
  }
  if (runStatus === 'WAITING_USER_INPUT') return 'PENDING';
  if (runStatus === 'CANCELLED') return 'CANCELLED';
  if ((runStatus === 'COMPLETED' || runStatus === 'FAILED') && snapshotStatus === 'PENDING') return 'CLOSED';
  return undefined;
}

function preferQuestionStatus(...states: Array<UserInputStatus | undefined>): UserInputStatus | undefined {
  for (const state of states) if (state && state !== 'PENDING') return state;
  return states.find((state): state is UserInputStatus => Boolean(state));
}

function toUserInputStatus(value?: string): UserInputStatus | undefined {
  return value === 'PENDING' || value === 'ANSWERED' || value === 'EXPIRED' || value === 'CANCELLED'
    ? value : undefined;
}

/** 创建问题成功不代表问题仍在等待；优先保留已提交的回答。 */
export function questionPresentation(operation: RuntimeOperation, runStatus?: RunStatus, request?: UserInputStatus) {
  if (operation.toolName !== 'ask_user' || operation.state === 'FAILED') return;
  const snapshot = askUserSnapshot(operation);
  const status = preferQuestionStatus(
    request,
    toUserInputStatus(snapshot?.requestStatus),
    snapshot?.answers.length ? ('ANSWERED' as const) : undefined,
  );
  if (status === 'ANSWERED' || snapshot?.answers.length) return { status: 'ANSWERED', label: '已回答' };
  if (status === 'CANCELLED' || runStatus === 'CANCELLED') return { status: 'CANCELLED', label: '问题已停止' };
  if (status === 'EXPIRED') return { status: 'EXPIRED', label: '问题已过期' };
  if (runStatus === 'COMPLETED' || runStatus === 'FAILED') return { status: 'CLOSED', label: '向你提问' };
  return { status: 'PENDING', label: '等待你回答' };
}
