import { expect, test, type Page, type Route } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * T-20261212-148 真实浏览器取证：
 * 编辑并重跑、重新生成、回退到此、409 恢复；1440/1024/390 三档视口。
 * 只注入 Runtime Event v1 契约路由，不依赖 Java/Python 服务，不写数据库。
 */

const API_ORIGIN = process.env.E2E_API_ORIGIN ?? 'http://127.0.0.1:18148';
const FRONTEND_ORIGIN = process.env.T148_FRONTEND_URL ?? 'http://127.0.0.1:15148';
const EVIDENCE_DIR = fileURLToPath(new URL('../../docs/evidence/T-20261212-148/', import.meta.url));
const SHOTS_DIR = path.join(EVIDENCE_DIR, 'shots');
const AXE_PATH = fileURLToPath(new URL('../node_modules/axe-core/axe.min.js', import.meta.url));
fs.mkdirSync(SHOTS_DIR, { recursive: true });

const SESSION_ID = 't148-session';
const AGENT_ID = 't148-agent';
const RUN_A = 'run-a';
const RUN_B = 'run-b';
const RUN_C = 'run-c';
const TASK_A = '第一轮问题';
const TASK_B = '第二轮问题';
const TASK_C = '第三轮问题';
const occurredAt = '2026-12-12T10:00:00.000Z';

interface RunSeed {
  runId: string;
  task: string;
  startedAt: string;
}

const RUNS: RunSeed[] = [
  { runId: RUN_A, task: TASK_A, startedAt: '2026-12-12T09:00:00.000Z' },
  { runId: RUN_B, task: TASK_B, startedAt: '2026-12-12T09:01:00.000Z' },
  { runId: RUN_C, task: TASK_C, startedAt: '2026-12-12T09:02:00.000Z' },
];

const session = { sessionId: SESSION_ID, title: '回合替代', updatedAt: occurredAt, runCount: RUNS.length };

function event(
  runId: string,
  requestId: string,
  sequence: number,
  eventType: string,
  payload: Record<string, unknown>,
) {
  return {
    schemaVersion: 'v1',
    eventId: `${runId}-event-${sequence}`,
    sequence,
    eventType,
    occurredAt,
    sessionId: SESSION_ID,
    runId,
    requestId,
    agentId: AGENT_ID,
    payload,
  };
}

function replay(seed: RunSeed) {
  const requestId = `request-${seed.runId}`;
  return {
    runId: seed.runId,
    sessionId: SESSION_ID,
    requestId,
    agentId: AGENT_ID,
    task: seed.task,
    status: 'COMPLETED',
    startedAt: seed.startedAt,
    finishedAt: seed.startedAt,
    summary: `回答 ${seed.task}`,
    historical: true,
    events: [
      event(seed.runId, requestId, 1, 'RUN_STARTED', { status: 'RUNNING', task: seed.task }),
      event(seed.runId, requestId, 2, 'RUN_COMPLETED', { status: 'COMPLETED', summary: `回答 ${seed.task}` }),
    ],
  };
}

type RunBody = {
  aiAgentId?: string;
  message?: string;
  sessionId?: string;
  fileIds?: string[];
  supersedesRunId?: string;
  supersedeMode?: string;
};

interface ContractState {
  conversationCalls: number;
  runCalls: RunBody[];
  revertCalls: Array<{ runId: string; body: unknown }>;
  /** 后端默认历史已排除的 Run（替代成功或 409 后发现目标已被别处替代）。 */
  hidden: Set<string>;
  /** 回退后服务端默认历史只保留目标之前的 Run；记录回退目标以支持尾轮。 */
  revertedTo: string | null;
  /** 下一次 /run 返回 RUN_ALREADY_SUPERSEDED，并把目标从默认历史隐藏。 */
  failAlreadySuperseded: boolean;
  createdRuns: number;
}

function envelope(data: unknown) {
  return JSON.stringify({ code: '0000', data });
}

function sseBody(events: Array<Record<string, unknown>>) {
  return events.map((item) => `event: runtime-event\ndata: ${JSON.stringify(item)}\n\n`).join('');
}

function visibleReplays(state: ContractState) {
  if (state.revertedTo) {
    const index = RUNS.findIndex((seed) => seed.runId === state.revertedTo);
    return RUNS.slice(0, index).map(replay);
  }
  return RUNS.filter((seed) => !state.hidden.has(seed.runId)).map(replay);
}

async function installContract(page: Page): Promise<ContractState> {
  const state: ContractState = {
    conversationCalls: 0,
    runCalls: [],
    revertCalls: [],
    hidden: new Set<string>(),
    revertedTo: null,
    failAlreadySuperseded: false,
    createdRuns: 0,
  };

  const cors = (route: Route) => {
    const origin = route.request().headers().origin ?? FRONTEND_ORIGIN;
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization,Content-Type,Accept,Last-Event-ID',
      'Access-Control-Expose-Headers': 'X-Run-Id, X-Request-Id',
    };
  };

  await page.route(`${API_ORIGIN}/api/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const method = request.method();
    const headers = cors(route);
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });

    const json = (data: unknown, status = 200) => route.fulfill({
      status, contentType: 'application/json', headers, body: envelope(data),
    });
    const conflict = (code: string, message: string) => route.fulfill({
      status: 409,
      contentType: 'application/json',
      headers,
      body: JSON.stringify({
        code,
        info: message,
        error: { code: 'CONFLICT', message, retryable: false, action: 'REFRESH' },
      }),
    });

    if (pathname === '/api/auth/refresh' && method === 'POST') {
      return json({
        accessToken: 't148-contract-access-token',
        expiresIn: 3600,
        account: { userId: 't148-user', loginName: 't148-contract', nickname: 'T-148 契约用户', role: 'USER' },
      });
    }

    if (pathname === '/api/v1/runtime-events/agents') {
      return json([{ agentId: AGENT_ID, displayName: '研究分析 Agent', available: true }]);
    }

    if (pathname === '/api/v1/runtime-events/sessions' && method === 'GET') {
      return json(url.searchParams.get('archived') === 'true' ? [] : [session]);
    }

    if (/^\/api\/v1\/runtime-events\/sessions\/[^/]+$/.test(pathname) && method === 'GET') {
      state.conversationCalls += 1;
      return json({ session, replays: visibleReplays(state), hasMore: false });
    }

    if (/^\/api\/v1\/runtime-events\/sessions\/[^/]+\/desktop-controls$/.test(pathname)) {
      return json([]);
    }

    if (/^\/api\/v1\/runtime-events\/sessions\/[^/]+\/user-inputs$/.test(pathname) && method === 'GET') {
      return json([]);
    }

    if (/^\/api\/v1\/runtime-events\/runs\/[^/]+\/user-inputs$/.test(pathname) && method === 'GET') {
      return json([]);
    }

    if (/^\/api\/v1\/runtime-events\/runs\/[^/]+\/revert$/.test(pathname) && method === 'POST') {
      const runId = decodeURIComponent(pathname.split('/').at(-2) ?? '');
      const body = request.postData() ?? '';
      state.revertCalls.push({ runId, body: body ? JSON.parse(body) as unknown : undefined });
      const targetIndex = RUNS.findIndex((seed) => seed.runId === runId);
      if (targetIndex < 0) return route.fulfill({ status: 404, headers, body: '' });
      state.revertedTo = runId;
      // 任意可见轮（含尾轮）都可回退；目标及其之后全部隐藏。
      const revertedRunIds = RUNS.slice(targetIndex).map((seed) => seed.runId);
      return json({ revertedRunIds, count: revertedRunIds.length });
    }

    if (pathname === '/api/v1/runtime-events/run' && method === 'POST') {
      const body = request.postDataJSON() as RunBody;
      state.runCalls.push(body);
      const target = body.supersedesRunId;
      if (state.failAlreadySuperseded) {
        if (target) state.hidden.add(target);
        return conflict('RUN_ALREADY_SUPERSEDED', '该运行已被替代，请刷新后查看');
      }
      if (target) state.hidden.add(target);
      state.createdRuns += 1;
      const runId = `t148-new-${state.createdRuns}`;
      const requestId = `t148-request-${state.createdRuns}`;
      const mode = body.supersedeMode;
      const effectiveTask = mode === 'REGENERATE' ? TASK_C : (body.message ?? '');
      const events = [
        event(runId, requestId, 1, 'RUN_STARTED', { status: 'RUNNING', task: effectiveTask }),
        ...(target ? [event(runId, requestId, 2, 'RUN_SUPERSEDED', {
          runId: target,
          supersededByRunId: runId,
          mode,
          supersededAt: occurredAt,
        })] : []),
        event(runId, requestId, target ? 3 : 2, 'RUN_COMPLETED', {
          status: 'COMPLETED',
          summary: mode === 'REGENERATE' ? '重新生成的回答。' : '修订后的回答。',
        }),
      ];
      return route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        headers: {
          ...headers,
          'Cache-Control': 'no-cache',
          'X-Run-Id': runId,
          'X-Request-Id': requestId,
        },
        body: sseBody(events),
      });
    }

    if (/^\/api\/v1\/runtime-events\/runs\/[^/]+$/.test(pathname) && method === 'GET') {
      const runId = decodeURIComponent(pathname.split('/').at(-1) ?? '');
      const seed = RUNS.find((item) => item.runId === runId);
      if (!seed || state.hidden.has(runId)) {
        return route.fulfill({ status: 404, headers, body: '' });
      }
      if (state.revertedTo) {
        const targetIndex = RUNS.findIndex((item) => item.runId === state.revertedTo);
        if (RUNS.findIndex((item) => item.runId === runId) >= targetIndex) {
          return route.fulfill({ status: 404, headers, body: '' });
        }
      }
      return json(replay(seed));
    }

    if (pathname === '/api/v1/conversation-files/sessions' && method === 'POST') {
      return json({ sessionId: SESSION_ID, token: 't148-file-token', expiresAt: '2026-12-12T12:00:00.000Z' });
    }

    if (/^\/api\/v1\/conversation-files\/sessions\/[^/]+\/files$/.test(pathname) && method === 'GET') {
      return json([]);
    }

    if (pathname.endsWith('/browser/status')) return json({ connected: false });
    if (pathname.endsWith('/agent-browser/status')) return json({ exists: false });

    return route.fulfill({ status: 404, headers, body: '' });
  });

  return state;
}

function captureNetwork(page: Page) {
  const entries: Array<Record<string, unknown>> = [];
  page.on('request', (request) => {
    if (!request.url().startsWith(API_ORIGIN)) return;
    const url = new URL(request.url());
    const body = request.postData();
    entries.push({
      phase: 'request',
      method: request.method(),
      path: url.pathname,
      query: url.search || undefined,
      body: body && body.startsWith('{') ? JSON.parse(body) as unknown : undefined,
    });
  });
  page.on('response', (response) => {
    if (!response.url().startsWith(API_ORIGIN)) return;
    entries.push({ phase: 'response', status: response.status(), path: new URL(response.url()).pathname });
  });
  return entries;
}

async function seriousAxeViolations(page: Page) {
  const source = fs.readFileSync(AXE_PATH, 'utf8');
  await page.addScriptTag({ content: source });
  return page.evaluate(async () => {
    type AxeViolation = { id: string; impact?: string | null; nodes: Array<unknown> };
    const axe = (window as unknown as {
      axe?: { run: (context: unknown, options: unknown) => Promise<{ violations: AxeViolation[] }> };
    }).axe;
    if (!axe) return [{ id: 'axe-missing', impact: 'serious', nodes: [] }];
    const result = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] } });
    return result.violations
      .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
      .map((violation) => ({ id: violation.id, impact: violation.impact, nodes: violation.nodes.length }));
  });
}

async function expectNoHorizontalOverflow(page: Page) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(metrics.scrollWidth, JSON.stringify(metrics)).toBeLessThanOrEqual(metrics.clientWidth + 1);
}

async function openTurnAction(page: Page, projectName: string, runId: string, triggerLabel: string, actionLabel: string) {
  const article = page.locator(`[data-run-id="${runId}"]`);
  await expect(article).toBeVisible();
  if (projectName === 'mobile-390') {
    await article.getByRole('button', { name: triggerLabel }).click();
    await page.getByRole('menu', { name: triggerLabel }).getByRole('menuitem', { name: actionLabel }).click();
    return;
  }
  await article.getByRole('button', { name: actionLabel, exact: true }).click();
}

function slug(value: string) {
  return value.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
}

async function finishEvidence(
  page: Page,
  testInfo: { project: { name: string } },
  name: string,
  state: ContractState,
  network: Array<Record<string, unknown>>,
) {
  const project = testInfo.project.name;
  await page.screenshot({ path: path.join(SHOTS_DIR, `${project}-${slug(name)}.png`), fullPage: true });
  const violations = await seriousAxeViolations(page);
  expect(violations, JSON.stringify(violations)).toEqual([]);
  await expectNoHorizontalOverflow(page);
  fs.writeFileSync(path.join(EVIDENCE_DIR, `${project}-${slug(name)}.json`), JSON.stringify({
    project,
    viewport: page.viewportSize(),
    conversationCalls: state.conversationCalls,
    runCalls: state.runCalls,
    revertCalls: state.revertCalls,
    axeSeriousOrCritical: violations,
    network,
  }, null, 2), 'utf8');
}

async function openSession(page: Page) {
  await page.goto(`/c/${SESSION_ID}`);
  await expect(page.locator('#task-input')).toBeVisible();
  await expect(page.locator(`[data-run-id="${RUN_C}"]`)).toBeVisible();
}

test('编辑并重跑：请求体带 supersedesRunId/supersedeMode=EDIT，旧轮隐藏', async ({ page }, testInfo) => {
  const state = await installContract(page);
  const network = captureNetwork(page);
  await openSession(page);

  await openTurnAction(page, testInfo.project.name, RUN_C, '最后一轮操作', '编辑并重跑');
  const input = page.locator('#task-input');
  await expect(input).toHaveValue(TASK_C);
  await expect(page.getByRole('button', { name: '取消编辑并重跑模式' })).toBeVisible();
  await expect(page.getByText('编辑并重跑 · 将替换最后一轮')).toBeVisible();
  await expect(input).toBeFocused();

  await input.fill('第三轮问题（修订）');
  await page.getByRole('button', { name: '发送消息' }).click();
  await expect.poll(() => state.runCalls.length).toBe(1);
  expect(state.runCalls[0]).toMatchObject({
    aiAgentId: AGENT_ID,
    sessionId: SESSION_ID,
    message: '第三轮问题（修订）',
    fileIds: [],
    supersedesRunId: RUN_C,
    supersedeMode: 'EDIT',
  });

  await expect(page.locator(`[data-run-id="${RUN_C}"]`)).toHaveCount(0);
  await expect(page.locator('[data-run-id="t148-new-1"]')).toBeVisible();
  await expect(page.locator('[data-run-id="t148-new-1"]').getByText('第三轮问题（修订）')).toBeVisible();
  await expect(page.getByRole('button', { name: '取消编辑并重跑模式' })).toHaveCount(0);
  await expect(input).toHaveValue('');

  await finishEvidence(page, testInfo, 'edit-rerun', state, network);
});

test('重新生成：body 空 message + supersedeMode=REGENERATE，旧轮隐藏且保留原输入', async ({ page }, testInfo) => {
  const state = await installContract(page);
  const network = captureNetwork(page);
  await openSession(page);

  await openTurnAction(page, testInfo.project.name, RUN_C, '最后一轮操作', '重新生成');
  await expect.poll(() => state.runCalls.length).toBe(1);
  expect(state.runCalls[0]).toMatchObject({
    aiAgentId: AGENT_ID,
    sessionId: SESSION_ID,
    message: '',
    fileIds: [],
    supersedesRunId: RUN_C,
    supersedeMode: 'REGENERATE',
  });

  await expect(page.locator(`[data-run-id="${RUN_C}"]`)).toHaveCount(0);
  const newRun = page.locator('[data-run-id="t148-new-1"]');
  await expect(newRun).toBeVisible();
  await expect(newRun.getByText(TASK_C)).toBeVisible();
  await expect(newRun.getByText('重新生成的回答。')).toBeVisible();
  await expect(page.getByRole('button', { name: '取消编辑并重跑模式' })).toHaveCount(0);

  await finishEvidence(page, testInfo, 'regenerate', state, network);
});

test('回退到此：POST + 会话重拉 + 草稿回填 + 提示与焦点', async ({ page }, testInfo) => {
  const state = await installContract(page);
  const network = captureNetwork(page);
  await openSession(page);
  const initialConversationCalls = state.conversationCalls;

  await openTurnAction(page, testInfo.project.name, RUN_B, '回合操作', '回退到此');
  const dialog = page.getByRole('dialog', { name: '回退到此轮？' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('会隐藏此轮及之后的对话，内容不会删除。')).toBeVisible();
  await dialog.getByRole('button', { name: '回退', exact: true }).click();

  await expect.poll(() => state.revertCalls.length).toBe(1);
  expect(state.revertCalls[0].runId).toBe(RUN_B);
  expect(state.revertCalls[0].body).toEqual({});
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => state.conversationCalls).toBeGreaterThan(initialConversationCalls);
  await expect(page.getByText('已回退 2 轮，可修改后重新发送。')).toBeVisible();
  const input = page.locator('#task-input');
  await expect(input).toHaveValue(TASK_B);
  await expect(input).toBeFocused();
  await expect(page.locator(`[data-run-id="${RUN_B}"]`)).toHaveCount(0);
  await expect(page.locator(`[data-run-id="${RUN_C}"]`)).toHaveCount(0);
  await expect(page.locator(`[data-run-id="${RUN_A}"]`)).toBeVisible();

  await finishEvidence(page, testInfo, 'revert', state, network);
});

test('尾轮回退到此：POST /revert + 会话重拉 + 草稿回填 + 提示与焦点', async ({ page }, testInfo) => {
  const state = await installContract(page);
  const network = captureNetwork(page);
  await openSession(page);
  const initialConversationCalls = state.conversationCalls;

  // R1：最后一轮同样显示「回退到此」。
  await openTurnAction(page, testInfo.project.name, RUN_C, '最后一轮操作', '回退到此');
  const dialog = page.getByRole('dialog', { name: '回退到此轮？' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('会隐藏此轮及之后的对话，内容不会删除。')).toBeVisible();
  await dialog.getByRole('button', { name: '回退', exact: true }).click();

  await expect.poll(() => state.revertCalls.length).toBe(1);
  expect(state.revertCalls[0].runId).toBe(RUN_C);
  expect(state.revertCalls[0].body).toEqual({});
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => state.conversationCalls).toBeGreaterThan(initialConversationCalls);
  await expect(page.getByText('已回退 1 轮，可修改后重新发送。')).toBeVisible();
  const input = page.locator('#task-input');
  await expect(input).toHaveValue(TASK_C);
  await expect(input).toBeFocused();
  await expect(page.locator(`[data-run-id="${RUN_C}"]`)).toHaveCount(0);
  await expect(page.locator(`[data-run-id="${RUN_A}"]`)).toBeVisible();
  await expect(page.locator(`[data-run-id="${RUN_B}"]`)).toBeVisible();

  await finishEvidence(page, testInfo, 'tail-revert', state, network);
});

test('409 RUN_ALREADY_SUPERSEDED：具体文案、退出编辑模式、刷新历史、草稿保留', async ({ page }, testInfo) => {
  const state = await installContract(page);
  state.failAlreadySuperseded = true;
  const network = captureNetwork(page);
  await openSession(page);
  const initialConversationCalls = state.conversationCalls;

  await openTurnAction(page, testInfo.project.name, RUN_C, '最后一轮操作', '编辑并重跑');
  const input = page.locator('#task-input');
  await expect(input).toHaveValue(TASK_C);
  await input.fill('第三轮问题（保留草稿）');
  await page.getByRole('button', { name: '发送消息' }).click();

  await expect(page.getByText('这一轮已被替代，已刷新会话。')).toBeVisible();
  await expect(page.getByRole('button', { name: '取消编辑并重跑模式' })).toHaveCount(0);
  await expect(input).toHaveValue('第三轮问题（保留草稿）');
  await expect.poll(() => state.conversationCalls).toBeGreaterThan(initialConversationCalls);
  await expect(page.locator(`[data-run-id="${RUN_C}"]`)).toHaveCount(0);
  await expect(page.locator(`[data-run-id="${RUN_B}"]`)).toBeVisible();
  expect(state.runCalls[0]).toMatchObject({
    message: '第三轮问题（保留草稿）',
    supersedesRunId: RUN_C,
    supersedeMode: 'EDIT',
  });

  await finishEvidence(page, testInfo, '409-recovery', state, network);
});
