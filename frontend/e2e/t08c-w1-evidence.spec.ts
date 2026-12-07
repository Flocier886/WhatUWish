import { expect, test, type Page, type Route } from '@playwright/test';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * T-08c W1 evidence:
 * 1) 可控 20k SSE 流（真实 50–100ms 节奏）测长任务/CLS/滚动/aria-live/正文增长；
 * 2) 有产物 Run 的 provenance.sourceName 文本断言（对话卡 + 产物库）。
 * 精确 ecc7 回放不在本机时，使用 Runtime Event v1 契约夹具并明确标注。
 */

const API_ORIGIN = process.env.E2E_API_ORIGIN ?? 'http://127.0.0.1:8091';
const EVIDENCE = (name: string) => fileURLToPath(new URL(`../../docs/evidence/T-20261205-08/t08c-w1/${name}`, import.meta.url));

const SESSION_ID = 't08c-session';
const RUN_ID = 't08c-run';
const REQUEST_ID = 't08c-request';
const AGENT_ID = 't08c-agent';
const CHUNK_SIZE = 136;
const CHUNK_COUNT = 150;
const CHUNK_INTERVAL_MS = 60;
const SOURCE_TEXT = '汇总课程反馈并给出行动建议。';

function buildText(): string {
  const paragraphs = [
    '服务端事件流的恢复策略需要同时解决定位、可回放与一致性三个问题。',
    '定位依赖稳定的事件标识与 Last-Event-ID，回放依赖保留窗口与快照，一致性依赖去重。',
    '客户端只消费 Runtime Event 与 Replay，不读取数据库或存储定位。',
    '流式正文按增量累积，最终事件到达后以权威全文替换草稿，避免重复与残留。',
    '长文本渲染必须保持单一 aria-live 区域，不能逐 token 触发读屏播报。',
  ];
  let text = '# 20k 渲染性能验收\n\n';
  let index = 0;
  while (text.length < CHUNK_SIZE * CHUNK_COUNT) {
    text += `## 第 ${index + 1} 节\n\n`;
    text += `${paragraphs[index % paragraphs.length]} ${paragraphs[(index + 2) % paragraphs.length]}\n\n`;
    text += `- 要点 ${index + 1}：保持正文增长与滚动跟随互不抢占。\n- 要点 ${index + 2}：终答只出现一次。\n\n`;
    index += 1;
  }
  const target = CHUNK_SIZE * CHUNK_COUNT;
  const sentinel = '\n\nT08C-20K-END';
  return `${text.slice(0, target - sentinel.length)}${sentinel}`;
}

function sse(event: Record<string, unknown>): string {
  return `event: runtime-event\ndata: ${JSON.stringify(event)}\n\n`;
}

function buildFrames(text: string): string[] {
  const base = {
    schemaVersion: 'v1', sessionId: SESSION_ID, runId: RUN_ID, requestId: REQUEST_ID, agentId: AGENT_ID,
  };
  const occurred = (sequence: number) => new Date(Date.parse('2026-12-07T10:00:00Z') + sequence * 1000).toISOString();
  const frames = [
    sse({ ...base, eventId: 't08c-event-1', sequence: 1, eventType: 'RUN_STARTED', occurredAt: occurred(1), payload: { status: 'RUNNING', task: '可控 20k 流式验收' } }),
  ];
  const chunks = Math.ceil(text.length / CHUNK_SIZE);
  for (let index = 0; index < chunks; index += 1) {
    const sequence = index + 2;
    frames.push(sse({
      ...base, eventId: `t08c-delta-${sequence}`, sequence, eventType: 'LLM_STREAM_DELTA', occurredAt: occurred(sequence),
      payload: {
        schemaVersion: 'llm.stream_delta.v1', llmInvocationId: 't08c-llm', stepNo: 1, scene: 'react_tool_ask',
        channel: 'content', chunkIndex: index + 1, text: text.slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE),
      },
    }));
  }
  const finalSequence = chunks + 2;
  frames.push(sse({
    ...base, eventId: `t08c-final-${finalSequence}`, sequence: finalSequence, eventType: 'LLM_RESPONSE', occurredAt: occurred(finalSequence),
    payload: { llmInvocationId: 't08c-llm', stepNo: 1, toolCallCount: 0, scene: 'summary', text },
  }));
  frames.push(sse({
    ...base, eventId: `t08c-completed-${finalSequence + 1}`, sequence: finalSequence + 1, eventType: 'RUN_COMPLETED', occurredAt: occurred(finalSequence + 1),
    payload: { status: 'COMPLETED', summary: text },
  }));
  return frames;
}

function fulfillJson(route: Route, data: unknown, headers: Record<string, string>, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', headers, body: JSON.stringify({ code: '0000', data }) });
}

function apiHeaders(route: Route): Record<string, string> {
  const origin = route.request().headers().origin ?? 'http://127.0.0.1:5173';
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization,Content-Type,Accept',
    'Access-Control-Expose-Headers': 'X-Run-Id, X-Request-Id',
  };
}

async function installBaseApi(page: Page, options: { sessionId: string; replay?: unknown; artifactItems?: unknown[] }) {
  const session = { sessionId: options.sessionId, title: 'T-08c 证据会话', updatedAt: '2026-12-07T10:00:00Z', runCount: 1 };
  await page.route(`${API_ORIGIN}/api/**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const headers = apiHeaders(route);
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (path === '/api/auth/refresh' && method === 'POST') {
      return fulfillJson(route, { accessToken: 't08c-token', expiresIn: 3600, account: { userId: 't08c-user', loginName: 't08c', nickname: 'T08c', role: 'USER' } }, headers);
    }
    if (path.endsWith('/runtime-events/agents')) return fulfillJson(route, [{ agentId: AGENT_ID, displayName: '研究分析 Agent', available: true }], headers);
    if (path.endsWith('/runtime-events/sessions') && method === 'GET') return fulfillJson(route, [session], headers);
    if (path.endsWith('/conversation-files/sessions') && method === 'POST') {
      return fulfillJson(route, { sessionId: options.sessionId, token: 't08c-file-token', expiresAt: '2026-12-07T12:00:00Z' }, headers);
    }
    if (/\/runtime-events\/sessions\/[^/]+$/.test(path) && method === 'GET') {
      return fulfillJson(route, { session, replays: options.replay ? [options.replay] : [] }, headers);
    }
    if (/\/runtime-events\/runs\/[^/]+$/.test(path) && method === 'GET') {
      return fulfillJson(route, options.replay ?? { runId: RUN_ID, sessionId: options.sessionId, status: 'RUNNING', events: [] }, headers);
    }
    if (path === '/api/v1/artifacts' && method === 'GET') {
      return fulfillJson(route, { items: options.artifactItems ?? [], nextCursor: null }, headers);
    }
    if (path.endsWith('/browser/status')) return fulfillJson(route, { connected: false }, headers);
    if (path.endsWith('/agent-browser/status')) return fulfillJson(route, { exists: false }, headers);
    return route.fulfill({ status: 404, headers, body: '' });
  });
}

async function installStreamingFetch(page: Page, text: string, frames: string[]) {
  await page.addInitScript(({ frames: payloadFrames, interval, runId, requestId, finalRawLength }) => {
    const encoder = new TextEncoder();
    const originalFetch = window.fetch.bind(window);
    const state = {
      longTasks: [] as { start: number; duration: number }[],
      layoutShifts: [] as { start: number; value: number }[],
      framesSent: 0,
      finalRawLength,
    };
    Object.defineProperty(window, '__t08c', { value: state, configurable: true });
    try {
      new PerformanceObserver((list) => {
        list.getEntries().forEach((entry) => state.longTasks.push({ start: entry.startTime, duration: entry.duration }));
      }).observe({ type: 'longtask', buffered: true });
      new PerformanceObserver((list) => {
        list.getEntries().forEach((entry) => {
          if (!entry.hadRecentInput) state.layoutShifts.push({ start: entry.startTime, value: entry.value });
        });
      }).observe({ type: 'layout-shift', buffered: true });
    } catch { /* ignore */ }
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (/\/api\/v1\/runtime-events\/run$/.test(url) && (init?.method ?? 'GET') === 'POST') {
        let index = 0;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const next = () => {
              if (index >= payloadFrames.length) { controller.close(); return; }
              controller.enqueue(encoder.encode(payloadFrames[index]));
              index += 1;
              state.framesSent = index;
              setTimeout(next, interval);
            };
            next();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: {
            'Content-Type': 'text/event-stream',
            'X-Run-Id': runId,
            'X-Request-Id': requestId,
            'Access-Control-Allow-Origin': window.location.origin,
          },
        });
      }
      return originalFetch(input, init);
    };
  }, { frames, interval: CHUNK_INTERVAL_MS, runId: RUN_ID, requestId: REQUEST_ID, finalRawLength: text.length });
}

async function readState(page: Page) {
  return page.evaluate(() => {
    const live = document.querySelector('[data-llm-stream-state] > div');
    const final = document.querySelector('[data-testid="final-answer"]');
    const scroll = document.querySelector('.conversation-scroll');
    const perf = (window as unknown as { __t08c?: { longTasks: { duration: number }[]; layoutShifts: { value: number }[]; framesSent: number; finalRawLength: number } }).__t08c;
    return {
      liveLen: live ? (live.textContent ?? '').length : 0,
      finalLen: final ? (final.textContent ?? '').length : 0,
      finalAnswerLen: final?.querySelector('[class*="answerBody"]') ? (final.querySelector('[class*="answerBody"]')?.textContent ?? '').length : 0,
      finalText: final?.textContent ?? '',
      finalRawLength: perf?.finalRawLength ?? 0,
      ariaLive: document.querySelectorAll('[aria-live="polite"]').length,
      scrollTop: scroll?.scrollTop ?? 0,
      scrollHeight: scroll?.scrollHeight ?? 0,
      clientHeight: scroll?.clientHeight ?? 0,
      framesSent: perf?.framesSent ?? 0,
      longTasks: perf?.longTasks ?? [],
      layoutShifts: perf?.layoutShifts ?? [],
    };
  });
}

test.describe.configure({ timeout: 120_000 });

test('T-08c 可控 20k SSE：长任务/CLS/滚动/aria-live/正文增长', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', '性能证据固定 1440×900。');
  const text = buildText();
  const frames = buildFrames(text);
  await installBaseApi(page, { sessionId: SESSION_ID });
  await installStreamingFetch(page, text, frames);
  await page.goto('/');
  await expect(page.getByRole('textbox', { name: '消息' })).toBeVisible();
  await page.getByRole('textbox', { name: '消息' }).fill('20k 可控流式验收');
  await page.getByRole('button', { name: '发送消息' }).click();
  await expect(page).toHaveURL(new RegExp(`/c/${SESSION_ID}`));

  const samples: Array<Record<string, number>> = [];
  let scrollLocked: { top: number; after: number } | undefined;
  let growthShot = false;
  let finalSeen = false;
  for (let index = 0; index < 240; index += 1) {
    const state = await readState(page);
    const length = Math.max(state.liveLen, state.finalAnswerLen);
    if (index % 4 === 0) {
      samples.push({ elapsedMs: index * 250, liveLen: state.liveLen, finalLen: state.finalAnswerLen, ariaLive: state.ariaLive, scrollTop: Math.round(state.scrollTop), frames: state.framesSent });
    }
    if (!growthShot && state.liveLen > 8000) {
      growthShot = true;
      await page.screenshot({ path: EVIDENCE('20k-growth.png'), fullPage: true });
    }
    if (!scrollLocked && state.liveLen > 4000) {
      await page.evaluate(() => {
        const el = document.querySelector('.conversation-scroll');
        if (el) { el.scrollTop = 0; el.dispatchEvent(new Event('scroll', { bubbles: true })); }
      });
      await page.waitForTimeout(1200);
      const locked = await page.evaluate(() => document.querySelector('.conversation-scroll')?.scrollTop ?? 0);
      scrollLocked = { top: 0, after: locked };
      const back = page.getByRole('button', { name: '回到最新' });
      if (await back.isVisible().catch(() => false)) await back.click();
    }
    if (state.finalRawLength >= 20000 && state.liveLen === 0 && state.finalText.includes('T08C-20K-END')) {
      finalSeen = true;
      await page.screenshot({ path: EVIDENCE('20k-final.png'), fullPage: true });
      await page.getByTestId('final-answer').screenshot({ path: EVIDENCE('20k-final-answer.png') });
      break;
    }
    await page.waitForTimeout(250);
  }
  const back = page.getByRole('button', { name: '回到最新' });
  if (await back.isVisible().catch(() => false)) await back.click();
  await page.evaluate(() => { const el = document.querySelector('.conversation-scroll'); if (el) el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(500);
  const finalState = await readState(page);
  const longTasks = finalState.longTasks;
  const shifts = finalState.layoutShifts;
  const report = {
    textLength: text.length,
    chunkSize: CHUNK_SIZE,
    chunkCount: CHUNK_COUNT,
    intervalMs: CHUNK_INTERVAL_MS,
    finalSeen,
    finalAnswerLen: finalState.finalAnswerLen,
    finalRawLength: finalState.finalRawLength,
    ariaLiveMax: Math.max(0, ...samples.map((sample) => sample.ariaLive)),
    scrollLocked,
    finalScroll: { top: Math.round(finalState.scrollTop), height: finalState.scrollHeight, client: finalState.clientHeight },
    longTaskCount: longTasks.length,
    longTaskMaxMs: longTasks.reduce((max, item) => Math.max(max, item.duration), 0),
    longTaskTotalMs: longTasks.reduce((sum, item) => sum + item.duration, 0),
    cls: shifts.reduce((sum, item) => sum + item.value, 0),
    samples,
  };
  fs.writeFileSync(EVIDENCE('20k-performance.json'), JSON.stringify(report, null, 2), 'utf8');
  await testInfo.attach('20k-performance.json', { body: JSON.stringify(report, null, 2), contentType: 'application/json' });

  expect(report.finalSeen).toBe(true);
  expect(report.finalRawLength).toBeGreaterThanOrEqual(20_000);
  expect(report.finalAnswerLen).toBeGreaterThanOrEqual(18_000);
  expect(report.ariaLiveMax).toBeLessThanOrEqual(1);
  expect(report.scrollLocked?.after ?? 0).toBeLessThan(120);
  expect(report.longTaskMaxMs).toBeLessThan(250);
  expect(report.cls).toBeLessThan(0.1);
  expect(report.finalScroll.top).toBeGreaterThanOrEqual(report.finalScroll.height - report.finalScroll.client - 4);
});

test('T-08c 有产物 Run：对话卡/产物库显示 provenance.sourceName', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', '证据固定 1440×900。');
  const artifact = {
    artifactId: 'artifact-t08c', reference: 'artifact:t08c', name: '课程反馈复盘.md', artifactType: 'report',
    mimeType: 'text/markdown', size: 2048, summary: '带来源的复盘报告', visibility: 'VISIBLE',
    accessState: 'AVAILABLE', previewSupported: false, downloadSupported: false,
    view: {
      schemaVersion: 'v1', artifactId: 'artifact-t08c', name: '课程反馈复盘.md',
      access: { state: 'AVAILABLE' }, capabilities: { preview: false, download: false },
      provenance: { runTask: SOURCE_TEXT, sourceName: 'workspace_register' },
    },
  };
  const replay = {
    runId: RUN_ID, sessionId: SESSION_ID, requestId: REQUEST_ID, agentId: AGENT_ID,
    task: SOURCE_TEXT, status: 'COMPLETED', startedAt: '2026-12-07T10:00:00Z', finishedAt: '2026-12-07T10:00:13Z',
    summary: '复盘完成。', historical: true,
    events: [
      artifactEvent(1, null, 'RUN_STARTED'),
      artifactEvent(2, artifact),
      artifactEvent(3, null, 'RUN_COMPLETED'),
    ],
  };
  await installBaseApi(page, {
    sessionId: SESSION_ID,
    replay,
    artifactItems: [
      { schemaVersion: 'v1', artifactId: 'artifact-t08c', reference: 'artifact:t08c', name: '课程反馈复盘.md', runId: RUN_ID, sessionId: SESSION_ID, artifactType: 'report', size: 2048, summary: '带来源的复盘报告', access: { state: 'AVAILABLE' }, capabilities: { preview: false, download: false }, provenance: { runTask: SOURCE_TEXT, sourceName: 'workspace_register' } },
      { schemaVersion: 'v1', artifactId: 'artifact-old', reference: 'artifact:old', name: '旧产物.md', runId: 'run-old', sessionId: SESSION_ID, artifactType: 'report', size: 100, summary: '无来源', access: { state: 'AVAILABLE' }, capabilities: { preview: false, download: false } },
    ],
  });

  await page.goto(`/c/${SESSION_ID}`);
  await expect(page.getByText(`来源 Run：${SOURCE_TEXT}`)).toBeVisible();
  await expect(page.getByText(/来源 Run：workspace_register/)).toHaveCount(0);
  await page.screenshot({ path: EVIDENCE('artifact-conversation.png'), fullPage: true });

  await page.goto('/artifacts');
  await expect(page.getByText(`来源 Run：${SOURCE_TEXT}`)).toBeVisible();
  await expect(page.getByText(/来源 Run：workspace_register/)).toHaveCount(0);
  await expect(page.getByText('来源 Run：本会话产物')).toBeVisible();
  // 不得回退到会话标题/首条消息。
  await expect(page.getByText('来源 Run：T-08c 证据会话')).toHaveCount(0);
  await page.screenshot({ path: EVIDENCE('artifact-library.png'), fullPage: true });
  fs.writeFileSync(EVIDENCE('artifact-provenance.json'), JSON.stringify({ sourceName: SOURCE_TEXT, fallback: '本会话产物', artifactId: 'artifact-t08c' }, null, 2), 'utf8');
});

function artifactEvent(sequence: number, artifact: Record<string, unknown> | null, forcedType?: string) {
  const base = {
    schemaVersion: 'v1', sequence, sessionId: SESSION_ID, runId: RUN_ID, requestId: REQUEST_ID, agentId: AGENT_ID,
    occurredAt: `2026-12-07T10:00:0${sequence}Z`,
  };
  if (!artifact && forcedType === 'RUN_STARTED') return { ...base, eventId: 't08c-run-started', eventType: 'RUN_STARTED', payload: { status: 'RUNNING', task: SOURCE_TEXT } };
  if (!artifact) return { ...base, eventId: `t08c-run-completed`, eventType: 'RUN_COMPLETED', payload: { status: 'COMPLETED', summary: '复盘完成。', artifactIds: ['artifact-t08c'], artifactSelection: 'explicit' } };
  return { ...base, eventId: `t08c-artifact-${sequence}`, eventType: 'ARTIFACT_CREATED', payload: artifact };
}

const SCROLL_MARKDOWN = `# 表格与回到最新\n\n${Array.from({ length: 24 }, (_, index) => `第 ${index + 1} 段：这是一段用于制造滚动的课程反馈说明。`).join('\n\n')}\n\n| 主题 | 次数 |\n| --- | ---: |\n| 节奏 | 19 |\n| 作业反馈 | 12 |\n\n${Array.from({ length: 12 }, (_, index) => `表后第 ${index + 1} 段：结论仍然可读。`).join('\n\n')}`;

test('T-08c 390：回到最新不覆盖表格内容', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', '在用例内切换 390 视口。');
  const replay = {
    runId: RUN_ID, sessionId: SESSION_ID, requestId: REQUEST_ID, agentId: AGENT_ID,
    task: '390 回到最新验收', status: 'COMPLETED', startedAt: '2026-12-07T10:00:00Z', finishedAt: '2026-12-07T10:00:13Z',
    summary: SCROLL_MARKDOWN, historical: true,
    events: [
      { ...artifactEvent(1, null, 'RUN_STARTED'), payload: { status: 'RUNNING', task: '390 回到最新验收' } },
      { ...artifactEvent(1, null, 'RUN_STARTED'), eventId: 't08c-390-llm', sequence: 2, eventType: 'LLM_RESPONSE', payload: { llmInvocationId: 'llm-390', toolCallCount: 0, scene: 'summary', text: SCROLL_MARKDOWN } },
      { ...artifactEvent(3, null, 'RUN_COMPLETED'), payload: { status: 'COMPLETED', summary: SCROLL_MARKDOWN } },
    ],
  };
  await installBaseApi(page, { sessionId: SESSION_ID, replay });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/c/${SESSION_ID}`);
  await expect(page.getByTestId('final-answer')).toBeVisible();
  const scroll = page.locator('.conversation-scroll');
  await scroll.hover();
  await page.mouse.wheel(0, -12000);
  const back = page.getByRole('button', { name: '回到最新' });
  await expect(back).toBeVisible({ timeout: 5000 });
  const geometry = await page.evaluate(() => {
    const button = [...document.querySelectorAll('button')].find((item) => (item.textContent ?? '').trim() === '回到最新');
    const table = document.querySelector('[data-testid="final-answer"] table');
    const region = table?.parentElement;
    const rect = button?.getBoundingClientRect();
    const tableRect = region?.getBoundingClientRect();
    const style = button ? getComputedStyle(button) : undefined;
    return {
      button: rect ? { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right } : null,
      table: tableRect ? { top: tableRect.top, bottom: tableRect.bottom, left: tableRect.left, right: tableRect.right } : null,
      position: style?.position ?? null,
      overlapsTable: Boolean(rect && tableRect && rect.left < tableRect.right && rect.right > tableRect.left && rect.top < tableRect.bottom && rect.bottom > tableRect.top),
    };
  });
  await page.screenshot({ path: EVIDENCE('390-return-latest.png'), fullPage: true });
  fs.writeFileSync(EVIDENCE('390-return-latest.json'), JSON.stringify(geometry, null, 2), 'utf8');
  expect(geometry.position).toBe('static');
  expect(geometry.overlapsTable).toBe(false);
});
