import type { Page, Route } from '@playwright/test';

/**
 * T-56 终态夹具：取消、失败、步数上限、部分结果、失败回放与多 Run“继续”。
 *
 * 只用于 `frontend/e2e/**`，不进入生产 `frontend/src/**`。
 * 事件信封与 payload 以 Runtime Event v1 为准：
 * - RUN_FAILED: { status, errorCode, errorMessage }
 * - RUN_CANCELLED: { status, message }
 * - RUN_COMPLETED: { status, summary, artifactIds, artifactSelection }
 * 部分结果不造独立的 payload 字段，而是 LLM_RESPONSE 文本 + 终态事件；
 * 与后端 `recordMaxStepsFailure` 的真实语义一致。
 */

export type T56Outcome = 'running' | 'completed' | 'failed' | 'max-steps';

export const T56_SESSION_ID = 'e2e-t56-session';
export const T56_AGENT_ID = 'e2e-t56-agent';
export const T56_ARTIFACT_ID = 'e2e-t56-artifact';
export const T56_ARTIFACT_NAME = '取消与继续验收.md';
export const T56_PARTIAL_TEXT = '已经完成输入核对与报告草稿；剩余步骤尚未执行。';
export const T56_MAX_STEPS_MESSAGE = '已达到本次运行步数上限（1 步），任务尚未完成。已完成的结果已保留；发送“继续”可接着做。';
/** W1-2：errorCode 仍是 MAX_STEPS_REACHED，但错误文案不含“继续/步数上限”，用于验证前端结构化分支。 */
export const T56_MAX_STEPS_GENERIC_MESSAGE = '运行在完成前停止，请稍后重试。';
export const T56_FAILED_MESSAGE = '工具调用超时，运行已失败。';
export const T56_CANCELLED_MESSAGE = '运行已由用户停止';
export const T56_COMPLETED_SUMMARY = '继续后已完成剩余步骤：输入、工具调用与产物均可在同一会话回看。';
export const T56_TASK = '整理一份取消、步数上限与继续的验收报告。';
export const T56_CONTINUE_TASK = '继续';

const BASE_TIME = Date.parse('2026-12-04T10:00:00.000Z');

export interface T56Run {
  runId: string;
  requestId: string;
  sessionId: string;
  agentId: string;
  task: string;
  status: 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  outcome: T56Outcome;
  startedMs: number;
  finishedAt?: string;
  summary?: string;
  errorCode?: string;
  errorMessage?: string;
  events: Array<Record<string, unknown>>;
}

function runtimeEvent(run: T56Run, sequence: number, eventType: string, payload: Record<string, unknown>) {
  return {
    schemaVersion: 'v1',
    eventId: `${run.runId}-event-${sequence}`,
    sequence,
    eventType,
    occurredAt: new Date(run.startedMs + sequence * 1_000).toISOString(),
    sessionId: run.sessionId,
    runId: run.runId,
    requestId: run.requestId,
    agentId: run.agentId,
    payload,
  };
}

function toolResult(run: T56Run, sequence: number, withArtifact: boolean) {
  return runtimeEvent(run, sequence, 'TOOL_RESULT', withArtifact ? {
    toolInvocationId: `${run.runId}-tool-1`,
    toolName: 'skill_write_tool',
    status: 'SUCCEEDED',
    association: 'PERSISTED',
    argumentsSummary: `path=/workspace/${T56_ARTIFACT_NAME}`,
    observation: '已写入验收报告草稿。',
    artifactIds: [T56_ARTIFACT_ID],
  } : {
    toolInvocationId: `${run.runId}-tool-1`,
    toolName: 'skill_read_tool',
    status: 'SUCCEEDED',
    association: 'PERSISTED',
    argumentsSummary: 'path=/workspace/input.md',
    observation: '已读取公开输入摘要。',
  });
}

function artifactCreated(run: T56Run, sequence: number) {
  return runtimeEvent(run, sequence, 'ARTIFACT_CREATED', {
    artifactId: T56_ARTIFACT_ID,
    reference: `artifact:${T56_ARTIFACT_ID}`,
    name: T56_ARTIFACT_NAME,
    artifactType: 'report',
    mimeType: 'text/markdown',
    size: 2048,
    summary: '取消与继续验收报告。',
    visibility: 'VISIBLE',
    sourceToolInvocationId: `${run.runId}-tool-1`,
    accessState: 'AVAILABLE',
    previewSupported: true,
    downloadSupported: true,
    preview: { kind: 'markdown', schemaVersion: 'v1' },
  });
}

/** 构造一个完整 Run（含终态事件）。E6 直接用它校验夹具字段。 */
export function buildT56Run(
  outcome: Exclude<T56Outcome, 'running'>,
  index = 0,
  task = T56_TASK,
  errorMessageOverride?: string,
): T56Run {
  const startedMs = BASE_TIME + index * 300_000;
  const run: T56Run = {
    runId: `e2e-t56-run-${index + 1}`,
    requestId: `e2e-t56-request-${index + 1}`,
    sessionId: T56_SESSION_ID,
    agentId: T56_AGENT_ID,
    task,
    status: outcome === 'completed' ? 'COMPLETED' : 'FAILED',
    outcome,
    startedMs,
    events: [],
  };
  const withArtifact = outcome !== 'failed';
  const baseSequence = withArtifact ? 4 : 3;
  run.events = [
    runtimeEvent(run, 1, 'RUN_STARTED', { status: 'RUNNING', task }),
    runtimeEvent(run, 2, 'LLM_RESPONSE', {
      llmInvocationId: `${run.runId}-llm-1`,
      stepNo: 1,
      model: 'fixture-model',
      scene: 'react-think',
      text: T56_PARTIAL_TEXT,
    }),
    toolResult(run, 3, withArtifact),
  ];
  if (withArtifact) run.events.push(artifactCreated(run, 4));

  if (outcome === 'completed') {
    run.summary = T56_COMPLETED_SUMMARY;
    run.finishedAt = new Date(startedMs + (baseSequence + 1) * 1_000).toISOString();
    run.events.push(runtimeEvent(run, baseSequence + 1, 'RUN_COMPLETED', {
      status: 'COMPLETED',
      summary: T56_COMPLETED_SUMMARY,
      artifactIds: [T56_ARTIFACT_ID],
      artifactSelection: 'explicit',
    }));
  } else {
    run.errorCode = outcome === 'max-steps' ? 'MAX_STEPS_REACHED' : 'TOOL_TIMEOUT';
    run.errorMessage = outcome === 'max-steps'
      ? (errorMessageOverride ?? T56_MAX_STEPS_MESSAGE)
      : (errorMessageOverride ?? T56_FAILED_MESSAGE);
    run.finishedAt = new Date(startedMs + (baseSequence + 1) * 1_000).toISOString();
    // RUN_FAILED 不带 summary：部分结果来自 LLM_RESPONSE，不伪造成功摘要。
    run.events.push(runtimeEvent(run, baseSequence + 1, 'RUN_FAILED', {
      status: 'FAILED',
      errorCode: run.errorCode,
      errorMessage: run.errorMessage,
    }));
  }
  return run;
}

function buildRunningRun(index: number, task = T56_TASK): T56Run {
  const startedMs = BASE_TIME + index * 300_000;
  const run: T56Run = {
    runId: `e2e-t56-run-${index + 1}`,
    requestId: `e2e-t56-request-${index + 1}`,
    sessionId: T56_SESSION_ID,
    agentId: T56_AGENT_ID,
    task,
    status: 'RUNNING',
    outcome: 'running',
    startedMs,
    events: [],
  };
  run.events = [
    runtimeEvent(run, 1, 'RUN_STARTED', { status: 'RUNNING', task }),
    runtimeEvent(run, 2, 'LLM_RESPONSE', {
      llmInvocationId: `${run.runId}-llm-1`,
      stepNo: 1,
      model: 'fixture-model',
      scene: 'react-think',
      text: T56_PARTIAL_TEXT,
    }),
    toolResult(run, 3, true),
    artifactCreated(run, 4),
  ];
  return run;
}

export function cancelT56Run(run: T56Run): void {
  if (run.status === 'CANCELLED') return;
  run.status = 'CANCELLED';
  run.finishedAt = new Date(run.startedMs + 6_000).toISOString();
  run.events.push(runtimeEvent(run, run.events.length + 1, 'RUN_CANCELLED', {
    status: 'CANCELLED',
    message: T56_CANCELLED_MESSAGE,
  }));
}

/** 回放顶层字段与 `RuntimeEventApiDataSource.mapHistoricalRun` 对齐。 */
export function replayOf(run: T56Run) {
  return {
    runId: run.runId,
    sessionId: run.sessionId,
    requestId: run.requestId,
    agentId: run.agentId,
    task: run.task,
    status: run.status,
    startedAt: new Date(run.startedMs).toISOString(),
    finishedAt: run.finishedAt,
    // 只有成功终态带 summary；失败/取消不得伪装成完成。
    summary: run.status === 'COMPLETED' ? run.summary : undefined,
    errorCode: run.status === 'FAILED' ? run.errorCode : undefined,
    errorMessage: run.status === 'FAILED' ? run.errorMessage : undefined,
    historical: true,
    events: run.events,
  };
}

export interface T56FixtureState {
  createSessionCalls: number;
  runCalls: number;
  cancelCalls: number;
  cancelRequests: string[];
  runs: T56Run[];
  sessionCreated: boolean;
}

export interface T56FixtureOptions {
  /** 第一次发送的终态；默认保持运行，用于停止链路。 */
  firstOutcome?: T56Outcome;
  /** 第二次及之后发送的终态；默认完成，用于“继续”。 */
  secondOutcome?: T56Outcome;
  /** W1-2：覆盖 MAX_STEPS_REACHED 的错误文案，验证前端仍按 errorCode 给出可继续分支。 */
  maxStepErrorMessage?: string;
}

function envelope(data: unknown) {
  return JSON.stringify({ code: '0000', data });
}

function sseBody(events: Array<Record<string, unknown>>) {
  return events.map((event) => `event: runtime-event\ndata: ${JSON.stringify(event)}\n\n`).join('');
}

export function installT56Fixture(page: Page, options: T56FixtureOptions = {}): T56FixtureState {
  const state: T56FixtureState = {
    createSessionCalls: 0,
    runCalls: 0,
    cancelCalls: 0,
    cancelRequests: [],
    runs: [],
    sessionCreated: false,
  };

  const cors = (route: Route) => {
    const origin = route.request().headers().origin ?? 'http://127.0.0.1:15174';
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization,Content-Type,Accept,Last-Event-ID',
      'Access-Control-Expose-Headers': 'X-Run-Id, X-Request-Id',
    };
  };

  const sessionSummary = () => ({
    sessionId: T56_SESSION_ID,
    title: '取消与继续验收',
    updatedAt: new Date(BASE_TIME + Math.max(0, state.runs.length - 1) * 300_000).toISOString(),
    runCount: state.runs.length,
  });

  // 夹具同时拦截 W3 隔离端口、历史默认端口与 E2E_API_ORIGIN 指定端口，避免不同启动方式下漏拦截。
  const apiPorts = ['18093', '8091'];
  const configuredPort = process.env.E2E_API_ORIGIN ? new URL(process.env.E2E_API_ORIGIN).port : '';
  if (configuredPort && !apiPorts.includes(configuredPort)) apiPorts.push(configuredPort);
  void page.route(new RegExp(`http:\\/\\/(127\\.0\\.0\\.1|localhost):(${apiPorts.join('|')})\\/api\\/.*`), async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const headers = cors(route);

    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });

    const json = (data: unknown, status = 200) => route.fulfill({
      status, contentType: 'application/json', headers, body: envelope(data),
    });

    if (path === '/api/auth/refresh' && method === 'POST') {
      return json({
        accessToken: 'e2e-t56-access-token',
        expiresIn: 3600,
        account: { userId: 'e2e-t56-user', loginName: 'e2e-t56', nickname: 'T56 夹具用户', role: 'USER' },
      });
    }

    if (path.endsWith('/runtime-events/agents')) {
      return json([{ agentId: T56_AGENT_ID, displayName: '研究分析 Agent', available: true }]);
    }

    if (path.endsWith('/runtime-events/sessions') && method === 'GET') {
      return json(state.sessionCreated ? [sessionSummary()] : []);
    }

    if (path.endsWith('/conversation-files/sessions') && method === 'POST') {
      state.createSessionCalls += 1;
      state.sessionCreated = true;
      return json({ sessionId: T56_SESSION_ID, token: 'e2e-t56-file-token', expiresAt: '2026-12-04T12:00:00.000Z' });
    }

    if (path.endsWith('/runtime-events/run') && method === 'POST') {
      state.runCalls += 1;
      const body = request.postDataJSON() as { message?: string; aiAgentId?: string };
      const index = state.runs.length;
      const outcome = index === 0 ? (options.firstOutcome ?? 'running') : (options.secondOutcome ?? 'completed');
      const task = body.message ?? T56_TASK;
      const run = outcome === 'running'
        ? buildRunningRun(index, task)
        : buildT56Run(outcome, index, task, options.maxStepErrorMessage);
      state.runs.push(run);
      return route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        headers: {
          ...headers,
          'Cache-Control': 'no-cache',
          'X-Run-Id': run.runId,
          'X-Request-Id': run.requestId,
        },
        body: sseBody(run.events),
      });
    }

    const cancelMatch = path.match(/\/runtime-events\/runs\/([^/]+)\/cancel$/);
    if (cancelMatch && method === 'POST') {
      const runId = decodeURIComponent(cancelMatch[1]);
      state.cancelCalls += 1;
      state.cancelRequests.push(runId);
      const run = state.runs.find((candidate) => candidate.runId === runId);
      if (!run) return json({ code: 'NOT_FOUND' }, 404);
      cancelT56Run(run);
      return json({ runId, status: 'CANCELLED', accepted: true });
    }

    const replayMatch = path.match(/\/runtime-events\/runs\/([^/]+)$/);
    if (replayMatch && method === 'GET') {
      const runId = decodeURIComponent(replayMatch[1]);
      const run = state.runs.find((candidate) => candidate.runId === runId);
      if (!run) return json({ code: 'NOT_FOUND' }, 404);
      return json(replayOf(run));
    }

    const sessionMatch = path.match(/\/runtime-events\/sessions\/([^/]+)$/);
    if (sessionMatch && method === 'GET') {
      const replays = state.runs
        .filter((run) => Boolean(run.finishedAt))
        .map((run) => replayOf(run));
      return json({ session: sessionSummary(), replays });
    }

    if (path.endsWith('/desktop-controls')) return json([]);
    if (path.endsWith('/browser/status')) return json({ connected: false });
    if (path.endsWith('/agent-browser/status')) return json({ exists: false });

    return route.fulfill({ status: 404, headers, body: '' });
  });

  return state;
}
