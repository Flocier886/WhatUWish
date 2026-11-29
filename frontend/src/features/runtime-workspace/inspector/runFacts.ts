import type { RunSummary, RuntimeEvent } from '@/domain/runtime/types';

/**
 * 从已加载的事件投影概览所需的最小 Run 事实。
 * W1 传入 runsById 时以共享状态为准；这里只保证在接线前纯 LLM Run 也有状态与结论。
 */
export function deriveRunSummary(runId: string, events: RuntimeEvent[]): RunSummary | undefined {
  if (!runId || events.length === 0) return undefined;
  const ordered = [...events].sort((left, right) => left.sequence - right.sequence);
  const first = ordered[0];
  const terminal = [...ordered].reverse().find((event) =>
    event.eventType === 'RUN_COMPLETED' || event.eventType === 'RUN_FAILED'
    || event.eventType === 'RUN_WAITING_USER_INPUT' || event.eventType === 'RUN_CANCELLED');
  const statusEvent = terminal ?? [...ordered].reverse().find((event) => event.eventType === 'RUN_STATUS');
  const statusPayload = statusEvent?.payload as { status?: RunSummary['status']; summary?: string; errorCode?: string; errorMessage?: string; task?: string } | undefined;
  const started = ordered.find((event) => event.eventType === 'RUN_STARTED');
  const startedPayload = started?.payload as { task?: string } | undefined;

  const status: RunSummary['status'] = statusPayload?.status
    ?? (terminal?.eventType === 'RUN_COMPLETED' ? 'COMPLETED'
      : terminal?.eventType === 'RUN_FAILED' ? 'FAILED'
        : terminal?.eventType === 'RUN_CANCELLED' ? 'CANCELLED'
          : terminal?.eventType === 'RUN_WAITING_USER_INPUT' ? 'WAITING_USER_INPUT' : 'RUNNING');

  return {
    runId,
    sessionId: first.sessionId,
    requestId: first.requestId,
    agentId: first.agentId,
    task: startedPayload?.task ?? '',
    status,
    startedAt: started?.occurredAt ?? first.occurredAt,
    finishedAt: terminal?.occurredAt,
    summary: statusEvent?.eventType === 'RUN_COMPLETED' ? statusPayload?.summary : undefined,
    error: statusEvent?.eventType === 'RUN_FAILED'
      ? { code: statusPayload?.errorCode, message: statusPayload?.errorMessage ?? '运行失败' }
      : undefined,
  };
}
