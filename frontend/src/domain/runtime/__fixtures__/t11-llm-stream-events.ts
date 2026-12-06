import type { LlmStreamChannel, RunSummary, RuntimeEvent } from '../types';

/** T-11 契约样例 Run；仅前端 mock，真实 delta 由 W2 发布。 */
export const t11LiveRun: RunSummary = {
  runId: 'run-t11-live',
  sessionId: 'session-t11-live',
  requestId: 'request-t11-live',
  agentId: 'react-agent',
  task: '用真实工具做一次竞品定价调研',
  status: 'RUNNING',
  startedAt: '2026-12-06T10:15:20+08:00',
};

export const T11_STREAM_INVOCATION = 'llm-t11-2d9e8c7b';

const baseEvent = (sequence: number, eventType: RuntimeEvent['eventType'], payload: RuntimeEvent['payload']): RuntimeEvent => ({
  schemaVersion: 'v1',
  eventId: `live:t11-${sequence}`,
  sequence,
  eventType,
  occurredAt: `2026-12-06T10:15:2${Math.min(sequence, 9)}.000+08:00`,
  sessionId: t11LiveRun.sessionId,
  runId: t11LiveRun.runId,
  requestId: t11LiveRun.requestId,
  agentId: t11LiveRun.agentId,
  payload,
});

/** 契约 §3 样例：text 故意为单个空格，验证空白保真。 */
export const t11Delta = (
  sequence: number,
  chunkIndex: number,
  text: string,
  channel: LlmStreamChannel = 'content',
  llmInvocationId = T11_STREAM_INVOCATION,
  stepNo = 2,
): RuntimeEvent => baseEvent(sequence, 'LLM_STREAM_DELTA', {
  schemaVersion: 'llm.stream_delta.v1',
  llmInvocationId,
  stepNo,
  scene: channel === 'content' ? 'react_tool_ask' : 'llm_reasoning',
  channel,
  chunkIndex,
  text,
});

export const t11LlmResponse = (
  sequence: number,
  text: string,
  llmInvocationId = T11_STREAM_INVOCATION,
  scene = 'react_tool_ask',
): RuntimeEvent => baseEvent(sequence, 'LLM_RESPONSE', { llmInvocationId, stepNo: 2, scene, text });

export const t11LlmReasoning = (
  sequence: number,
  text: string,
  llmInvocationId = T11_STREAM_INVOCATION,
): RuntimeEvent => baseEvent(sequence, 'LLM_REASONING', {
  llmInvocationId, stepNo: 2, scene: 'llm_reasoning', text,
});

/** 一轮完整的 mock：reasoning 空白 + 正文分片 → 最终 reasoning → 最终正文。 */
export const t11StreamSample: RuntimeEvent[] = [
  t11Delta(1, 1, '先确认', 'reasoning'),
  t11Delta(2, 2, ' ', 'reasoning'),
  t11Delta(3, 3, '价格页。', 'reasoning'),
  t11Delta(4, 1, '我会先'),
  t11Delta(5, 2, '核对三家', 'content'),
  t11Delta(6, 3, '的公开定价。', 'content'),
  t11LlmReasoning(7, '先确认 价格页。'),
  t11LlmResponse(8, '我会先核对三家的公开定价。'),
];
