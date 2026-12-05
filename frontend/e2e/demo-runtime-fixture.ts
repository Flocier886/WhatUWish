import type { Page, Route } from '@playwright/test';
import { createLiveReplay, demoAgents, DEMO_SESSION_ID, historySuccessReplay } from '../src/mocks/runtime-fixtures';
import type { RunSummary, SessionSummary } from '../src/domain/runtime/types';

/** 演示 fixture 默认拦截 8091；本地隔离取证时可用 E2E_API_ORIGIN 覆盖。 */
const API_ORIGIN = process.env.E2E_API_ORIGIN ?? 'http://127.0.0.1:8091';

/** 给旧演示路径提供确定性的 API/SSE，避免测试依赖本机模型与历史数据。 */
export async function installDemoRuntimeFixture(page: Page): Promise<void> {
  const archivedSessionId = 'session-demo-archived';
  const sessions = new Map<string, SessionSummary>([
    [DEMO_SESSION_ID, { sessionId: DEMO_SESSION_ID, title: '课程反馈行动建议', updatedAt: '2026-07-23T02:00:00Z', runCount: 1 }],
    [archivedSessionId, { sessionId: archivedSessionId, title: '已归档的发布复盘', updatedAt: '2026-07-20T02:00:00Z', runCount: 1, archived: true }],
  ]);
  let createdCount = 0;
  let runCount = 0;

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

  // 旧演示 spec 不再依赖真实登录：启动时的刷新会话由夹具接管。
  // 账号值只存在于测试进程内，不读取、不写入任何真实凭据。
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
            accessToken: 'e2e-demo-access-token',
            expiresIn: 3600,
            account: { userId: 'e2e-demo-user', loginName: 'e2e-demo-account', nickname: '演示夹具用户', role: 'USER' },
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
    const json = (data: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify({ code: '0000', data }) });

    if (pathname.endsWith('/runtime-events/agents')) return json(demoAgents.map((agent) => ({ agentId: agent.agentId, displayName: agent.name, runtimeKind: agent.strategy, available: agent.availability === 'AVAILABLE' })));
    // 新版侧栏只有在服务端声明 sessionLifecycle 时才显示搜索/生命周期操作。
    if (pathname.endsWith('/runtime-events/sessions') && method === 'GET') {
      return json({ sessions: [...sessions.values()], capabilities: { sessionLifecycle: true }, hasMore: false });
    }
    if (pathname.endsWith('/conversation-files/sessions') && method === 'POST') {
      createdCount += 1;
      const sessionId = `e2e-new-${createdCount}`;
      sessions.set(sessionId, { sessionId, title: '新建对话', updatedAt: new Date().toISOString(), runCount: 0 });
      return json({ sessionId, token: `e2e-token-${createdCount}`, expiresAt: new Date(Date.now() + 3600_000).toISOString() });
    }
    if (pathname.endsWith('/desktop-controls')) return json([]);
    if (pathname.endsWith('/browser/status')) return json({ connected: false });
    if (pathname.endsWith('/agent-browser/status')) return json({ exists: false });
    if (pathname.endsWith(`/runtime-events/sessions/${DEMO_SESSION_ID}`)) {
      return json({ session: sessions.get(DEMO_SESSION_ID), replays: [{ ...historySuccessReplay.run, events: historySuccessReplay.events }] });
    }
    if (/\/runtime-events\/sessions\/e2e-new-\d+$/.test(pathname)) {
      const sessionId = pathname.split('/').at(-1)!;
      return json({ session: sessions.get(sessionId), replays: [] });
    }
    if (pathname.endsWith('/runtime-events/run') && method === 'POST') {
      runCount += 1;
      const input = route.request().postDataJSON() as { aiAgentId: string; message: string; sessionId: string };
      const run: RunSummary = { runId: `e2e-run-${runCount}`, requestId: `e2e-request-${runCount}`, sessionId: input.sessionId, agentId: input.aiAgentId, task: input.message, status: 'RUNNING' };
      const frames = createLiveReplay(run, /失败/.test(input.message)).events.map((event) => `event: runtime-event\ndata: ${JSON.stringify(event)}\n\n`).join('');
      return route.fulfill({ status: 200, contentType: 'text/event-stream', headers: { ...headers, 'X-Run-Id': run.runId, 'X-Request-Id': run.requestId }, body: frames });
    }
    return route.fulfill({ status: 404, headers, body: '' });
  });
}
