import type { Page, Route } from '@playwright/test';

/**
 * T-20261213-159 对话深度契约夹具：独立 18159 契约 API，不启动 Java/Python、不写 MySQL。
 *
 * 事件信封与 `RuntimeEventApiDataSource.ensureRuntimeEvent` 校验一致：
 * `schemaVersion/eventId/sequence/eventType/occurredAt/sessionId/runId/requestId/agentId/payload`。
 * SSE 帧格式沿用仓库现有夹具：`event: runtime-event\ndata: {...}\n\n`。
 */
export const T159_API_ORIGIN = process.env.E2E_API_ORIGIN ?? 'http://127.0.0.1:18159';
export const T159_FRONTEND_ORIGIN = process.env.T159_FRONTEND_URL ?? 'http://127.0.0.1:15159';

export const T159_SESSION_ID = 't159-session';
export const T159_AGENT_ID = 't159-agent';
export const T159_RUN_ID = 't159-run';
export const T159_REQUEST_ID = 't159-request';
export const T159_OCCURRED_AT = '2026-12-13T10:00:00.000Z';
export const T159_TASK = '验证对话深度的工具参数草稿与思考时长。';

export interface T159Event {
  sequence: number;
  eventType: string;
  payload: Record<string, unknown>;
}

export function t159Event(
  sequence: number,
  eventType: string,
  payload: Record<string, unknown>,
): T159Event {
  return { sequence, eventType, payload };
}

export interface T159ReplaySpec {
  status: 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  task: string;
  summary?: string;
  events: T159Event[];
}

export interface T159ContractOptions {
  /** POST /runtime-events/run 的 SSE 事件；缺省时该端点返回 400。 */
  liveEvents?: T159Event[];
  /** GET 会话详情/ Run 详情使用的回放；live 用例可稍后把 `serveReplay` 置 true。 */
  replay?: T159ReplaySpec;
  /** 初始是否在会话详情中返回 replay；缺省按是否存在 liveEvents 决定。 */
  serveReplay?: boolean;
}

export interface T159ContractState {
  createSessionCalls: number;
  runCalls: number;
  lastTask: string;
  /** 刷新收敛用例在断言 live 草稿后置 true，模拟刷新后只读回放。 */
  serveReplay: boolean;
}

function envelope(data: unknown): string {
  return JSON.stringify({ code: '0000', data });
}

function eventEnvelope(event: T159Event): Record<string, unknown> {
  return {
    schemaVersion: 'v1',
    eventId: `t159-event-${event.sequence}`,
    sequence: event.sequence,
    eventType: event.eventType,
    occurredAt: T159_OCCURRED_AT,
    sessionId: T159_SESSION_ID,
    runId: T159_RUN_ID,
    requestId: T159_REQUEST_ID,
    agentId: T159_AGENT_ID,
    payload: event.payload,
  };
}

function sseBody(events: T159Event[]): string {
  return events
    .map((event) => `event: runtime-event\ndata: ${JSON.stringify(eventEnvelope(event))}\n\n`)
    .join('');
}

function sessionSummary() {
  return {
    sessionId: T159_SESSION_ID,
    title: '对话深度契约验收',
    updatedAt: T159_OCCURRED_AT,
    runCount: 1,
  };
}

function replayPayload(spec: T159ReplaySpec) {
  return {
    runId: T159_RUN_ID,
    sessionId: T159_SESSION_ID,
    requestId: T159_REQUEST_ID,
    agentId: T159_AGENT_ID,
    task: spec.task,
    status: spec.status,
    startedAt: T159_OCCURRED_AT,
    finishedAt: spec.status === 'RUNNING' ? undefined : T159_OCCURRED_AT,
    historical: true,
    summary: spec.summary,
    events: spec.events.map(eventEnvelope),
  };
}

/**
 * 安装契约路由。所有 `/api/**` 都由本夹具回答；SSE 使用静态完整帧，
 * 与 main-journey-contract 夹具同结构。live 用例以 `RUN_WAITING_USER_INPUT`
 * 结束帧保活当前 Run（终态事件不会清理参数草稿），从而稳定断言草稿 UI。
 */
export function installT159Contract(page: Page, options: T159ContractOptions = {}): T159ContractState {
  const state: T159ContractState = {
    createSessionCalls: 0,
    runCalls: 0,
    lastTask: '',
    serveReplay: options.serveReplay ?? (options.liveEvents === undefined && options.replay !== undefined),
  };

  const cors = (route: Route) => {
    const origin = route.request().headers().origin ?? T159_FRONTEND_ORIGIN;
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization,Content-Type,Accept',
      'Access-Control-Expose-Headers': 'X-Run-Id, X-Request-Id',
    };
  };

  void page.route(`${T159_API_ORIGIN}/api/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const headers = cors(route);
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });

    const json = (data: unknown, status = 200) => route.fulfill({
      status, contentType: 'application/json', headers, body: envelope(data),
    });

    if (path === '/api/auth/refresh' && (method === 'POST' || method === 'GET')) {
      return json({
        accessToken: 't159-contract-access-token',
        expiresIn: 3600,
        account: { userId: 't159-user', loginName: 't159-contract', nickname: '契约层用户', role: 'USER' },
      });
    }

    if (path.endsWith('/runtime-events/agents')) {
      return json([{ agentId: T159_AGENT_ID, displayName: '研究分析 Agent', available: true }]);
    }

    if (path === '/api/v1/runtime-events/sessions' && method === 'GET') {
      return json([sessionSummary()]);
    }

    if (path === '/api/v1/conversation-files/sessions' && method === 'POST') {
      state.createSessionCalls += 1;
      return json({ sessionId: T159_SESSION_ID, token: 't159-file-token', expiresAt: '2026-12-13T12:00:00.000Z' });
    }

    if (path === '/api/v1/runtime-events/run' && method === 'POST') {
      state.runCalls += 1;
      const body = request.postDataJSON() as { message?: string };
      state.lastTask = body.message ?? T159_TASK;
      if (!options.liveEvents) {
        return route.fulfill({ status: 400, contentType: 'application/json', headers, body: JSON.stringify({ code: 'INVALID_REQUEST', info: '该夹具未配置 live 事件。' }) });
      }
      return route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        headers: {
          ...headers,
          'Cache-Control': 'no-cache',
          'X-Run-Id': T159_RUN_ID,
          'X-Request-Id': T159_REQUEST_ID,
        },
        body: sseBody(options.liveEvents),
      });
    }

    // 摘要端点刻意 404，让 SessionProvider 回退旧详情全量路径（与 runtime-workbench 夹具一致）。
    if (/\/runtime-events\/sessions\/[^/]+\/runs$/u.test(path) && method === 'GET') {
      return route.fulfill({ status: 404, headers, body: '' });
    }

    if (/\/runtime-events\/sessions\/[^/]+\/user-inputs$/u.test(path) && method === 'GET') {
      return json([]);
    }

    if (/\/runtime-events\/sessions\/[^/]+\/desktop-controls$/u.test(path) && method === 'GET') {
      return json([]);
    }

    if (/\/runtime-events\/sessions\/[^/]+$/u.test(path) && method === 'GET') {
      return json({
        session: sessionSummary(),
        replays: state.serveReplay && options.replay ? [replayPayload(options.replay)] : [],
        hasMore: false,
      });
    }

    if (/\/runtime-events\/runs\/[^/]+\/user-inputs$/u.test(path) && method === 'GET') {
      return json([]);
    }

    if (/\/runtime-events\/runs\/[^/]+$/u.test(path) && method === 'GET') {
      return options.replay
        ? json(replayPayload(options.replay))
        : route.fulfill({ status: 404, headers, body: '' });
    }

    if (/\/conversation-files\/sessions\/[^/]+\/files$/u.test(path) && method === 'GET') {
      return json([]);
    }

    if (path.endsWith('/browser/status')) return json({ connected: false });
    if (path.endsWith('/agent-browser/status')) return json({ exists: false });

    return route.fulfill({ status: 404, headers, body: '' });
  });

  return state;
}
