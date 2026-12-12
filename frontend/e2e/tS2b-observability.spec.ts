import { expect, test, type Page, type Route } from '@playwright/test';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * T-20261208-26 S2b 真实浏览器证据：上下文占用、最大窗口未配置、缓存网关未提供、
 * 重试瞬态、失败模型步骤与刷新回放恢复。只注入契约事件与 replay DTO，不写数据库。
 */

const API_ORIGIN = process.env.E2E_API_ORIGIN ?? 'http://127.0.0.1:18098';
const SESSION_ID = 's2b-session';
const AGENT_ID = 's2b-agent';
const LIVE_RUN_ID = 's2b-live-run';
const LIVE_REQUEST_ID = 's2b-live-request';
const LAYOUT_SESSION_ID = 's2b-layout-session';
const LAYOUT_RUN_ID = 's2b-layout-run';
const EVIDENCE = (name: string) => fileURLToPath(new URL(`../../docs/evidence/T-20261208-26-S2b/${name}`, import.meta.url));

const session = { sessionId: SESSION_ID, title: 'S2b 可观测性验收', updatedAt: '2026-12-12T10:03:00Z', runCount: 4 };
const layoutSession = { sessionId: LAYOUT_SESSION_ID, title: 'S2b 布局返工验收', updatedAt: '2026-12-12T10:04:00Z', runCount: 1 };

function event(runId: string, requestId: string, sequence: number, eventType: string, payload: Record<string, unknown>, at = '10:00', sessionId = SESSION_ID) {
  return {
    schemaVersion: 'v1', eventId: `${runId}-event-${sequence}`, sequence, eventType,
    occurredAt: `2026-12-12T${at}:${String(sequence).padStart(2, '0')}Z`,
    sessionId, runId, requestId, agentId: AGENT_ID, payload,
  };
}

function toolEvents(runId: string, requestId: string, offset: number, at: string) {
  return [
    event(runId, requestId, offset + 2, 'TOOL_STARTED', {
      toolInvocationId: `${runId}-tool`, toolName: 'workspace_read', status: 'RUNNING', stepNo: 1,
      argumentsSummary: '读取：输入说明.md',
    }, at),
    event(runId, requestId, offset + 3, 'TOOL_RESULT', {
      toolInvocationId: `${runId}-tool`, toolName: 'workspace_read', status: 'SUCCEEDED', stepNo: 1,
      resultSummary: '读取完成', observation: '不进入主对话的原始观察',
    }, at),
  ];
}

function historicalReplays() {
  const measuredId = 's2b-run-measured';
  const measuredRequest = 's2b-request-measured';
  const measured = {
    runId: measuredId, sessionId: SESSION_ID, requestId: measuredRequest, agentId: AGENT_ID,
    task: '核对上下文占用与 token 汇总。', status: 'COMPLETED',
    startedAt: '2026-12-12T10:00:00Z', finishedAt: '2026-12-12T10:00:30Z',
    summary: '占用与汇总已核对。', historical: true,
    contextUsage: {
      promptTokens: 42000, completionTokens: 8000, maxTokens: 128000, used: 42000,
      source: 'measured', cacheStatus: 'REPORTED',
    },
    tokenSummary: {
      promptTokens: 42000, completionTokens: 8000, totalTokens: 50000,
      cachedPromptTokens: 12000, invocationCount: 3, failedInvocationCount: 0,
    },
    events: [
      event(measuredId, measuredRequest, 1, 'RUN_STARTED', { status: 'RUNNING', task: '核对上下文占用与 token 汇总。' }, '10:00'),
      event(measuredId, measuredRequest, 2, 'LLM_RESPONSE', {
        llmInvocationId: 's2b-llm-measured', stepNo: 1, model: 'fixture-model', scene: 'react_tool_ask',
        toolCallCount: 1, text: '先读取输入说明。',
      }, '10:00'),
      ...toolEvents(measuredId, measuredRequest, 2, '10:00'),
      event(measuredId, measuredRequest, 6, 'LLM_RESPONSE', {
        llmInvocationId: 's2b-llm-measured-final', stepNo: 2, model: 'fixture-model', scene: 'summary',
        toolCallCount: 0, text: '占用与汇总已核对。',
      }, '10:00'),
      event(measuredId, measuredRequest, 7, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '占用与汇总已核对。' }, '10:00'),
    ],
  };

  const nullMaxId = 's2b-run-null-max';
  const nullMaxRequest = 's2b-request-null-max';
  const nullMax = {
    runId: nullMaxId, sessionId: SESSION_ID, requestId: nullMaxRequest, agentId: AGENT_ID,
    task: '窗口未配置时只显示已用 token。', status: 'FAILED',
    startedAt: '2026-12-12T10:01:00Z', finishedAt: '2026-12-12T10:01:20Z',
    errorCode: 'UPSTREAM_TIMEOUT', errorMessage: '上游模型服务连接中断。', historical: true,
    contextUsage: {
      promptTokens: 6400, completionTokens: null, maxTokens: null, used: 6400,
      source: 'measured', cacheStatus: 'NOT_SUPPORTED',
    },
    tokenSummary: {
      promptTokens: 6400, completionTokens: null, totalTokens: null,
      cachedPromptTokens: null, invocationCount: 2, failedInvocationCount: 1,
    },
    events: [
      event(nullMaxId, nullMaxRequest, 1, 'RUN_STARTED', { status: 'RUNNING', task: '窗口未配置时只显示已用 token。' }, '10:01'),
      ...toolEvents(nullMaxId, nullMaxRequest, 2, '10:01'),
      event(nullMaxId, nullMaxRequest, 6, 'LLM_FAILED', {
        llmInvocationId: 's2b-llm-null-max-failed', stepNo: 2, model: 'fixture-model',
        scene: 'react_tool_ask', status: 'FAILED', errorCode: 'UPSTREAM_TIMEOUT',
        errorMessage: '上游模型服务连接中断。', latencyMs: 1500,
      }, '10:01'),
      event(nullMaxId, nullMaxRequest, 7, 'RUN_FAILED', { status: 'FAILED', errorCode: 'UPSTREAM_TIMEOUT', errorMessage: '上游模型服务连接中断。' }, '10:01'),
    ],
  };

  const legacyId = 's2b-run-legacy';
  const legacyRequest = 's2b-request-legacy';
  const legacy = {
    runId: legacyId, sessionId: SESSION_ID, requestId: legacyRequest, agentId: AGENT_ID,
    task: '旧回放没有可观测字段。', status: 'COMPLETED',
    startedAt: '2026-12-12T10:02:00Z', finishedAt: '2026-12-12T10:02:15Z',
    summary: '旧回放仍可阅读。', historical: true,
    events: [
      event(legacyId, legacyRequest, 1, 'RUN_STARTED', { status: 'RUNNING', task: '旧回放没有可观测字段。' }, '10:02'),
      ...toolEvents(legacyId, legacyRequest, 2, '10:02'),
      event(legacyId, legacyRequest, 6, 'LLM_RESPONSE', {
        llmInvocationId: 's2b-llm-legacy', stepNo: 2, model: 'fixture-model', scene: 'summary',
        toolCallCount: 0, text: '旧回放仍可阅读。',
      }, '10:02'),
      event(legacyId, legacyRequest, 7, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '旧回放仍可阅读。' }, '10:02'),
    ],
  };

  return [measured, nullMax, legacy];
}

/** 刷新后由 DTO 恢复；事件中不重复 CONTEXT_USAGE / LLM_RETRY（后端不重放）。 */
function liveReplay() {
  return {
    runId: LIVE_RUN_ID, sessionId: SESSION_ID, requestId: LIVE_REQUEST_ID, agentId: AGENT_ID,
    task: '检查重试与失败模型步骤。', status: 'FAILED',
    startedAt: '2026-12-12T10:03:00Z', finishedAt: '2026-12-12T10:03:10Z',
    errorCode: 'UPSTREAM_TIMEOUT', errorMessage: '上游模型服务连接中断。', historical: true,
    contextUsage: {
      promptTokens: 32000, completionTokens: null, maxTokens: 128000, used: 32000,
      source: 'measured', cacheStatus: 'NOT_SUPPORTED',
    },
    tokenSummary: {
      promptTokens: 32000, completionTokens: null, totalTokens: 32000,
      cachedPromptTokens: null, invocationCount: 2, failedInvocationCount: 1,
    },
    events: [
      event(LIVE_RUN_ID, LIVE_REQUEST_ID, 1, 'RUN_STARTED', { status: 'RUNNING', task: '检查重试与失败模型步骤。' }, '10:03'),
      event(LIVE_RUN_ID, LIVE_REQUEST_ID, 4, 'TOOL_STARTED', {
        toolInvocationId: 's2b-live-tool', toolName: 'workspace_read', status: 'RUNNING', stepNo: 1,
      }, '10:03'),
      event(LIVE_RUN_ID, LIVE_REQUEST_ID, 5, 'TOOL_RESULT', {
        toolInvocationId: 's2b-live-tool', toolName: 'workspace_read', status: 'SUCCEEDED', stepNo: 1,
        resultSummary: '读取完成', observation: '',
      }, '10:03'),
      event(LIVE_RUN_ID, LIVE_REQUEST_ID, 6, 'LLM_FAILED', {
        llmInvocationId: 'live-llm-failed', stepNo: 2, model: 'fixture-model', scene: 'react_tool_ask',
        status: 'FAILED', errorCode: 'UPSTREAM_TIMEOUT', errorMessage: '上游模型服务连接中断。', latencyMs: 4200,
      }, '10:03'),
      event(LIVE_RUN_ID, LIVE_REQUEST_ID, 7, 'RUN_FAILED', { status: 'FAILED', errorCode: 'UPSTREAM_TIMEOUT', errorMessage: '上游模型服务连接中断。' }, '10:03'),
    ],
  };
}

/** 返工布局：沿用真实验收的 23,918 / maxTokens=null / REPORTED cached=0。 */
function layoutReplay() {
  return {
    runId: LAYOUT_RUN_ID, sessionId: LAYOUT_SESSION_ID, requestId: 's2b-layout-request', agentId: AGENT_ID,
    task: 'Reply with exactly: observability ok. Do not call any tools.', status: 'COMPLETED',
    startedAt: '2026-12-12T10:04:00Z', finishedAt: '2026-12-12T10:04:05Z',
    summary: 'observability ok', historical: true,
    contextUsage: {
      promptTokens: 23918, completionTokens: 5, maxTokens: null, used: 23918,
      source: 'measured', cacheStatus: 'REPORTED',
    },
    tokenSummary: {
      promptTokens: 23918, completionTokens: 5, totalTokens: 23923,
      cachedPromptTokens: 0, invocationCount: 1, failedInvocationCount: 0,
    },
    events: [
      event(LAYOUT_RUN_ID, 's2b-layout-request', 1, 'RUN_STARTED', { status: 'RUNNING', task: 'Reply with exactly: observability ok. Do not call any tools.' }, '10:04', LAYOUT_SESSION_ID),
      event(LAYOUT_RUN_ID, 's2b-layout-request', 2, 'LLM_RESPONSE', {
        llmInvocationId: 's2b-layout-llm', stepNo: 1, model: 'fixture-model', scene: 'direct',
        toolCallCount: 0, text: 'observability ok',
      }, '10:04', LAYOUT_SESSION_ID),
      event(LAYOUT_RUN_ID, 's2b-layout-request', 3, 'RUN_COMPLETED', { status: 'COMPLETED', summary: 'observability ok' }, '10:04', LAYOUT_SESSION_ID),
    ],
  };
}

interface FixtureState { liveReplayReady: boolean }

function installRoutes(page: Page, state: FixtureState) {
  void page.route(`${API_ORIGIN}/api/**`, async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const origin = request.headers().origin ?? 'http://127.0.0.1:5173';
    const headers = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization,Content-Type,Accept',
      'Access-Control-Expose-Headers': 'X-Run-Id, X-Request-Id',
    };
    const json = (data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', headers, body: JSON.stringify({ code: '0000', data }) });
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (path === '/api/auth/refresh' && method === 'POST') {
      return json({ accessToken: 's2b-token', expiresIn: 3600, account: { userId: 's2b-user', loginName: 's2b', nickname: 'S2b', role: 'USER' } });
    }
    if (path.endsWith('/runtime-events/agents')) return json([{ agentId: AGENT_ID, displayName: '可观测性夹具 Agent', available: true }]);
    if (path.endsWith('/runtime-events/sessions') && method === 'GET') return json([session, layoutSession]);
    if (/\/runtime-events\/sessions\/[^/]+\/desktop-controls$/.test(path)) return json([]);
    if (/\/runtime-events\/sessions\/[^/]+\/user-inputs$/.test(path)) return json([]);
    if (path.endsWith(`/runtime-events/sessions/${LAYOUT_SESSION_ID}`) && method === 'GET') {
      return json({ session: layoutSession, replays: [layoutReplay()], hasMore: false });
    }
    if (/\/runtime-events\/sessions\/[^/]+$/.test(path) && method === 'GET') {
      const replays = [...historicalReplays(), ...(state.liveReplayReady ? [liveReplay()] : [])];
      return json({ session, replays, hasMore: false });
    }
    if (path.endsWith('/browser/status')) return json({ connected: false });
    if (path.endsWith('/agent-browser/status')) return json({ exists: false });
    return route.fulfill({ status: 404, headers, body: '' });
  });
}

/** 浏览器内伪造 POST /run 的 SSE 流：先出实测占用与重试，再出失败步骤与终态。 */
async function installLiveRunStream(page: Page) {
  await page.addInitScript(({ runId, requestId, sessionId, agentId }) => {
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET');
      if (method === 'POST' && url.includes('/api/v1/runtime-events/run')) {
        const body = init?.body ? JSON.parse(String(init.body)) as { message?: string } : {};
        const task = body.message ?? '';
        const encoder = new TextEncoder();
        const base = { schemaVersion: 'v1', runId, requestId, sessionId, agentId };
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const send = (sequence: number, eventType: string, payload: Record<string, unknown>) => {
              controller.enqueue(encoder.encode(`event: runtime-event\ndata: ${JSON.stringify({
                ...base, eventId: `${runId}-event-${sequence}`, sequence, eventType,
                occurredAt: new Date().toISOString(), payload,
              })}\n\n`));
            };
            const schedule = (ms: number, fn: () => void) => {
              window.setTimeout(() => { try { fn(); } catch { /* 页面已卸载时静默 */ } }, ms);
            };
            schedule(30, () => send(1, 'RUN_STARTED', { status: 'RUNNING', task }));
            schedule(120, () => send(2, 'CONTEXT_USAGE', {
              promptTokens: 32000, completionTokens: null, maxTokens: 128000, used: 32000,
              source: 'measured', cacheStatus: 'NOT_SUPPORTED',
            }));
            schedule(220, () => send(3, 'LLM_RETRY', {
              attempt: 2, maxAttempts: 3, delayMs: 1500, errorCode: 'RATE_LIMITED', model: 'fixture-model',
            }));
            schedule(800, () => send(4, 'TOOL_STARTED', {
              toolInvocationId: 's2b-live-tool', toolName: 'workspace_read', status: 'RUNNING', stepNo: 1,
            }));
            schedule(900, () => send(5, 'TOOL_RESULT', {
              toolInvocationId: 's2b-live-tool', toolName: 'workspace_read', status: 'SUCCEEDED', stepNo: 1,
              resultSummary: '读取完成', observation: '',
            }));
            schedule(6000, () => send(6, 'LLM_FAILED', {
              llmInvocationId: 'live-llm-failed', stepNo: 2, model: 'fixture-model', scene: 'react_tool_ask',
              status: 'FAILED', errorCode: 'UPSTREAM_TIMEOUT', errorMessage: '上游模型服务连接中断。', latencyMs: 4200,
            }));
            schedule(6100, () => send(7, 'RUN_FAILED', { status: 'FAILED', errorCode: 'UPSTREAM_TIMEOUT', errorMessage: '上游模型服务连接中断。' }));
            schedule(6200, () => controller.close());
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream', 'X-Run-Id': runId, 'X-Request-Id': requestId },
        });
      }
      return originalFetch(input, init);
    };
  }, { runId: LIVE_RUN_ID, requestId: LIVE_REQUEST_ID, sessionId: SESSION_ID, agentId: AGENT_ID });
}

async function overflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

test('S2b 上下文占用 / 重试 / 失败步骤 / 刷新回放', async ({ page }, testInfo) => {
  fs.mkdirSync(EVIDENCE('shots'), { recursive: true });
  const state: FixtureState = { liveReplayReady: false };
  installRoutes(page, state);
  await installLiveRunStream(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  // 1) 实测占用 + token 汇总 + REPORTED cached。
  await page.goto(`/c/${SESSION_ID}/runs/s2b-run-measured?panel=process`);
  const inspector = page.getByRole('dialog', { name: '运行详情' });
  await expect(inspector.getByTestId('context-ring')).toContainText('33%');
  await expect(inspector.getByTestId('context-ring')).toContainText('已用 42k / 128k tokens');
  await expect(inspector.getByText('Token 汇总')).toBeVisible();
  await expect(inspector.getByText('12,000', { exact: true })).toBeVisible();
  const measuredRingLabel = await inspector.getByTestId('context-ring').getAttribute('aria-label');
  await page.screenshot({ path: EVIDENCE('shots/01-measured.png'), fullPage: true });

  // 2) maxTokens=null：不出现百分比；NOT_SUPPORTED 写网关未提供；失败步骤带 latency。
  await page.goto(`/c/${SESSION_ID}/runs/s2b-run-null-max?panel=process`);
  const nullInspector = page.getByRole('dialog', { name: '运行详情' });
  const nullRing = nullInspector.getByTestId('context-ring');
  await expect(nullRing).toContainText('6.4k tokens');
  await expect(nullRing).toContainText('窗口未配置');
  await expect(nullRing).toContainText('缓存：网关未提供');
  expect(await nullRing.textContent()).not.toContain('%');
  const failedStep = nullInspector.getByTestId('llm-failed-s2b-llm-null-max-failed');
  await expect(failedStep).toContainText('fixture-model');
  await expect(failedStep).toContainText('UPSTREAM_TIMEOUT');
  await expect(failedStep).toContainText('1.5 s');
  await expect(nullInspector.getByText('未提供', { exact: true }).first()).toBeVisible();
  const nullMaxRingLabel = await nullRing.getAttribute('aria-label');
  await page.screenshot({ path: EVIDENCE('shots/02-null-max-cache-failed-step.png'), fullPage: true });

  // 3) 旧回放没有新字段：概览整块隐藏，页面不报错。
  await page.goto(`/c/${SESSION_ID}/runs/s2b-run-legacy?panel=process`);
  await expect(page.getByRole('dialog', { name: '运行详情' })).toBeVisible();
  await expect(page.getByText('旧回放仍可阅读。').first()).toBeVisible();
  await expect(page.getByTestId('context-ring')).toHaveCount(0);
  expect(await page.locator('body').textContent()).not.toContain('等待用量');
  const legacyRingCount = await page.getByTestId('context-ring').count();
  await page.screenshot({ path: EVIDENCE('shots/03-legacy-hidden.png'), fullPage: true });

  // 4) 实时：发送后出现实测占用 + 第 2/3 次重试；窄屏不遮挡输入。
  await page.goto(`/c/${SESSION_ID}`);
  await page.getByRole('textbox', { name: '消息' }).fill('检查重试与失败模型步骤。');
  await page.getByRole('button', { name: '发送消息' }).click();
  await expect(page.getByTestId('llm-retry')).toContainText('第 2/3 次重试 · 等待 1.5s');
  await expect(page.getByTestId('llm-retry')).toContainText('RATE_LIMITED');
  const composerRing = page.locator('.wb-composer').getByTestId('context-ring');
  await expect(composerRing).toContainText('25%');

  // 主对话跟随到最新 Run；检查器在首个工具操作出现后也应显示同一重试状态。
  const liveTask = page.getByText('检查重试与失败模型步骤。').last();
  await liveTask.scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  await expect(liveTask).toBeVisible();
  const liveInspector = page.getByRole('dialog', { name: '运行详情' });
  await expect(liveInspector.getByTestId('llm-retry')).toContainText('第 2/3 次重试 · 等待 1.5s', { timeout: 8_000 });
  await page.screenshot({ path: EVIDENCE('shots/04-retry-live.png'), fullPage: true });

  // 关闭停靠检查器后再验证窄屏：重试与输入区不重叠、不横向溢出。
  await page.getByRole('button', { name: '关闭检查器' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId('llm-retry').scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  await expect(page.getByTestId('llm-retry')).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  const composerBox = await page.locator('.wb-composer').boundingBox();
  const ringBox = await composerRing.boundingBox();
  expect(composerBox).not.toBeNull();
  expect(ringBox).not.toBeNull();
  expect(ringBox!.x + ringBox!.width).toBeLessThanOrEqual(composerBox!.x + composerBox!.width + 1);
  await page.screenshot({ path: EVIDENCE('shots/05-retry-390.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 900 });

  // 5) 失败步骤：重试 chip 消失，失败步骤保留错误码与耗时。
  await expect(page.getByText('模型步骤 2 未完成')).toBeVisible({ timeout: 12_000 });
  await expect(page.getByTestId('llm-retry')).toHaveCount(0);
  const failedText = page.getByText(/UPSTREAM_TIMEOUT · 4.2 s/);
  await expect(failedText).toBeVisible();
  await page.getByText('模型步骤 2 未完成').scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  await page.screenshot({ path: EVIDENCE('shots/06-failed-live.png'), fullPage: true });

  // 6) 刷新回放：contextUsage 从 DTO 恢复；重试不重放；失败步骤仍在。
  state.liveReplayReady = true;
  await page.goto(`/c/${SESSION_ID}/runs/${LIVE_RUN_ID}?panel=process`);
  const replayInspector = page.getByRole('dialog', { name: '运行详情' });
  await expect(replayInspector.getByTestId('context-ring')).toContainText('25%');
  await expect(replayInspector.getByText('Token 汇总')).toBeVisible();
  await expect(replayInspector.getByTestId('llm-failed-live-llm-failed')).toContainText('4.2 s');
  await expect(page.getByTestId('llm-retry')).toHaveCount(0);
  await page.screenshot({ path: EVIDENCE('shots/07-refresh-replay.png'), fullPage: true });

  const audit = {
    measuredRing: measuredRingLabel,
    nullMaxRing: nullMaxRingLabel,
    replayRing: await replayInspector.getByTestId('context-ring').getAttribute('aria-label'),
    legacyRingCount,
    overflow: await overflow(page),
  };
  await testInfo.attach('s2b-audit.json', { body: JSON.stringify(audit, null, 2), contentType: 'application/json' });
  fs.writeFileSync(EVIDENCE('browser-audit.json'), JSON.stringify(audit, null, 2), 'utf8');
});

test('S2b 返工：1024 停靠 / 1440 / 390 的 Composer 降级与缓存 0', async ({ page }) => {
  fs.mkdirSync(EVIDENCE('real'), { recursive: true });
  installRoutes(page, { liveReplayReady: false });

  const measure = async (width: number, height: number) => {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(120);
    return page.evaluate(() => {
      const composer = document.querySelector<HTMLElement>('.wb-composer');
      const tools = document.querySelector<HTMLElement>('.wb-composer-tools');
      const ring = composer?.querySelector<HTMLElement>('[data-testid="context-ring"]');
      const label = ring ? Array.from(ring.querySelectorAll<HTMLElement>('span')).find((item) => item.textContent?.includes('23.9k tokens')) : null;
      const capability = document.querySelector<HTMLElement>('.wb-composer-capability > button');
      const hint = document.querySelector<HTMLElement>('.wb-composer-hint');
      return {
        composerWidth: composer?.getBoundingClientRect().width ?? null,
        toolsWidth: tools?.getBoundingClientRect().width ?? null,
        ringLabel: ring?.getAttribute('aria-label') ?? null,
        ringRight: ring ? ring.getBoundingClientRect().right : null,
        composerRight: composer ? composer.getBoundingClientRect().right : null,
        compactLabelDisplay: label ? getComputedStyle(label).display : null,
        hintDisplay: hint ? getComputedStyle(hint).display : null,
        capabilityWhiteSpace: capability ? getComputedStyle(capability).whiteSpace : null,
        capabilityWidth: capability?.getBoundingClientRect().width ?? null,
        capabilityHeight: capability?.getBoundingClientRect().height ?? null,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
  };

  // 1024 + 停靠检查器：隐藏 compactLabel，能力入口不竖排，不溢出。
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(`/c/${LAYOUT_SESSION_ID}?run=${LAYOUT_RUN_ID}&panel=process`);
  const composer = page.locator('.wb-composer');
  const ring = composer.getByTestId('context-ring');
  await expect(ring).toBeVisible();
  await expect(ring).toHaveAttribute('aria-label', /23,918 tokens/);
  await expect(ring).toHaveAttribute('aria-label', /缓存：0 tokens/);
  const dockedInspector = page.locator('.wb-inspector-panel-docked');
  await expect(dockedInspector).toBeVisible();
  await expect(dockedInspector.getByTestId('context-ring')).toContainText('23.9k tokens');
  await expect(dockedInspector.getByText('Token 汇总')).toBeVisible();
  const compactLabel = ring.locator('span').filter({ hasText: '23.9k tokens' });
  await expect(compactLabel).toBeHidden();
  const docked1024 = await measure(1024, 768);
  expect(docked1024.compactLabelDisplay).toBe('none');
  expect(docked1024.capabilityWhiteSpace).toBe('nowrap');
  expect(docked1024.capabilityWidth!).toBeGreaterThan(docked1024.capabilityHeight!);
  expect(docked1024.overflow).toBeLessThanOrEqual(0);
  expect(docked1024.ringRight!).toBeLessThanOrEqual(docked1024.composerRight! + 1);
  await page.screenshot({ path: EVIDENCE('real/03-rework-1024-inspector.png'), fullPage: true });

  // 1440：工具行有余量，恢复可见 token 文案。
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(150);
  await expect(compactLabel).toBeVisible();
  const desktop1440 = await measure(1440, 900);
  expect(desktop1440.compactLabelDisplay).not.toBe('none');
  expect(desktop1440.overflow).toBeLessThanOrEqual(0);
  await page.screenshot({ path: EVIDENCE('real/04-rework-1440.png'), fullPage: true });

  // 390：不放检查器，环保留 aria-label，可见文案收起，能力入口与输入区不溢出。
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/c/${LAYOUT_SESSION_ID}`);
  const narrowRing = page.locator('.wb-composer').getByTestId('context-ring');
  await expect(narrowRing).toBeVisible();
  await expect(narrowRing).toHaveAttribute('aria-label', /23,918 tokens/);
  const narrow390 = await measure(390, 844);
  expect(narrow390.compactLabelDisplay).toBe('none');
  expect(narrow390.hintDisplay).toBe('none');
  expect(narrow390.capabilityWhiteSpace).toBe('nowrap');
  expect(narrow390.overflow).toBeLessThanOrEqual(0);
  expect(narrow390.ringRight!).toBeLessThanOrEqual(narrow390.composerRight! + 1);
  await page.screenshot({ path: EVIDENCE('real/05-rework-390.png'), fullPage: true });

  const audit = { docked1024, desktop1440, narrow390 };
  fs.writeFileSync(EVIDENCE('real/rework-layout-audit.json'), JSON.stringify(audit, null, 2), 'utf8');
});
