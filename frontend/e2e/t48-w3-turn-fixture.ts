import type { Page, Route } from '@playwright/test';

/** 本地隔离取证默认拦截 8091；与 demo fixture 一致，可用 E2E_API_ORIGIN 覆盖。 */
const API_ORIGIN = process.env.E2E_API_ORIGIN ?? 'http://127.0.0.1:8091';

export const T48_SESSION_30 = 'e2e-t48-turns-30';
export const T48_SESSION_100 = 'e2e-t48-turns-100';
export const T48_AGENT_ID = 'e2e-t48-agent';

export function t48RunId(sessionId: string, index: number): string {
  return `${sessionId}-run-${String(index + 1).padStart(3, '0')}`;
}

interface RuntimeEventFrame {
  schemaVersion: 'v1';
  eventId: string;
  sequence: number;
  eventType: string;
  occurredAt: string;
  sessionId: string;
  runId: string;
  requestId: string;
  agentId: string;
  payload: Record<string, unknown>;
}

function buildReplay(sessionId: string, index: number) {
  const runId = t48RunId(sessionId, index);
  const requestId = `${sessionId}-request-${index + 1}`;
  const task = `第 ${index + 1} 轮：汇总本周课程反馈，挑出三个高频问题并给出行动建议。`;
  const startedAt = new Date(Date.UTC(2026, 11, 1, 9, 0, index)).toISOString();
  const finishedAt = new Date(Date.UTC(2026, 11, 1, 9, 0, index + 8)).toISOString();
  const event = (sequence: number, eventType: string, payload: Record<string, unknown>): RuntimeEventFrame => ({
    schemaVersion: 'v1',
    eventId: `${runId}-event-${sequence}`,
    sequence,
    eventType,
    occurredAt: new Date(Date.UTC(2026, 11, 1, 9, 0, index * 10 + sequence)).toISOString(),
    sessionId,
    runId,
    requestId,
    agentId: T48_AGENT_ID,
    payload,
  });
  return {
    runId,
    requestId,
    sessionId,
    agentId: T48_AGENT_ID,
    task,
    status: 'COMPLETED',
    startedAt,
    finishedAt,
    summary: `第 ${index + 1} 轮已完成：三个高频问题与行动建议已整理。`,
    historical: true,
    events: [
      event(1, 'RUN_STARTED', { status: 'RUNNING', task }),
      event(2, 'LLM_RESPONSE', {
        llmInvocationId: `${runId}-llm-1`, stepNo: 1, scene: 'react-think',
        text: '我先读取本周反馈，再归纳高频问题。',
      }),
      event(3, 'TOOL_STARTED', {
        toolInvocationId: `${runId}-tool-1`, toolName: 'workspace_read', status: 'RUNNING',
        stepNo: 1, argumentsSummary: '{"path":"outputs/weekly-feedback.md"}',
      }),
      event(4, 'TOOL_RESULT', {
        toolInvocationId: `${runId}-tool-1`, toolName: 'workspace_read', status: 'SUCCEEDED',
        stepNo: 1, argumentsSummary: '{"path":"outputs/weekly-feedback.md"}',
        resultSummary: '读取 48 条反馈', observation: '已读取 48 条反馈。',
        artifactIds: [`${runId}-artifact`],
      }),
      event(5, 'ARTIFACT_CREATED', {
        artifactId: `${runId}-artifact`, reference: `artifact:${runId}-report`,
        name: `第 ${index + 1} 轮行动建议.md`, artifactType: 'report', mimeType: 'text/markdown',
        size: 1280, summary: '三个高频问题与行动建议。', visibility: 'VISIBLE',
        sourceToolInvocationId: `${runId}-tool-1`,
      }),
      event(6, 'LLM_RESPONSE', {
        llmInvocationId: `${runId}-llm-2`, stepNo: 2, toolCallCount: 0, scene: 'summary',
        text: `第 ${index + 1} 轮结论：节奏、作业反馈与案例关联度是本周三个高频问题。`,
      }),
      event(7, 'RUN_COMPLETED', {
        status: 'COMPLETED',
        summary: `第 ${index + 1} 轮已完成：节奏、作业反馈与案例关联度是本周三个高频问题。`,
        artifactIds: [`${runId}-artifact`],
      }),
    ],
  };
}

function replaysFor(sessionId: string, count: number) {
  return Array.from({ length: count }, (_, index) => buildReplay(sessionId, index));
}

const sessions = [
  { sessionId: T48_SESSION_30, title: '长会话 30 轮（导航验收）', updatedAt: '2026-12-01T10:30:00.000Z', runCount: 30 },
  { sessionId: T48_SESSION_100, title: '长会话 100 轮（性能验收）', updatedAt: '2026-12-01T10:00:00.000Z', runCount: 100 },
];

/** 认证、Runtime v1 会话与回放夹具；不读写真实账号或数据库。 */
export async function installLongConversationFixture(page: Page): Promise<void> {
  const cors = (route: Route) => {
    const origin = route.request().headers().origin ?? 'http://127.0.0.1:5173';
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization,Content-Type,Accept',
      'Access-Control-Expose-Headers': 'X-Run-Id, X-Request-Id',
    };
  };

  await page.route(`${API_ORIGIN}/api/auth/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    const method = route.request().method();
    const headers = cors(route);
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (pathname === '/api/auth/refresh') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers,
        body: JSON.stringify({
          code: '0000',
          data: {
            accessToken: 'e2e-t48-access-token',
            expiresIn: 3600,
            account: { userId: 'e2e-t48-user', loginName: 'e2e-t48-account', nickname: '长会话夹具用户', role: 'USER' },
          },
        }),
      });
    }
    return route.fulfill({ status: 404, headers, body: '' });
  });

  await page.route(`${API_ORIGIN}/api/v1/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    const method = route.request().method();
    const headers = cors(route);
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const json = (data: unknown) => route.fulfill({
      status: 200, contentType: 'application/json', headers,
      body: JSON.stringify({ code: '0000', data }),
    });

    if (pathname.endsWith('/runtime-events/agents')) {
      return json([{
        agentId: T48_AGENT_ID, displayName: '长会话验收 Agent', runtimeKind: 'react', available: true,
      }]);
    }
    if (pathname.endsWith('/runtime-events/sessions') && method === 'GET') {
      return json({ sessions, capabilities: { sessionLifecycle: true }, hasMore: false });
    }
    if (pathname.endsWith('/desktop-controls')) return json([]);
    if (pathname.endsWith('/browser/status')) return json({ connected: false });
    if (pathname.endsWith('/agent-browser/status')) return json({ exists: false });

    const detail = /\/runtime-events\/sessions\/(e2e-t48-turns-(?:30|100))$/.exec(pathname);
    if (detail) {
      const sessionId = detail[1];
      const session = sessions.find((item) => item.sessionId === sessionId);
      const count = sessionId === T48_SESSION_100 ? 100 : 30;
      return json({ session, replays: replaysFor(sessionId, count), hasMore: false });
    }
    return route.fulfill({ status: 404, headers, body: '' });
  });
}
