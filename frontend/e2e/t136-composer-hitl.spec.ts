import { expect, test, type Page, type Route } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * T-20261212-136 真实浏览器取证：
 * 每会话草稿、运行中指导键盘路径、附件 Backspace、HITL 键盘/焦点、390 适配。
 * 只注入契约路由，不依赖 Java/Python 服务，不写数据库。
 */

const API_ORIGIN = process.env.E2E_API_ORIGIN ?? 'http://127.0.0.1:18136';
const EVIDENCE_DIR = fileURLToPath(new URL('../../docs/evidence/T-20261212-136/', import.meta.url));
const AXE_PATH = fileURLToPath(new URL('../node_modules/axe-core/axe.min.js', import.meta.url));
fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

const SESSION_A = 't136-session-a';
const SESSION_B = 't136-session-b';
const SESSION_LIVE = 't136-session-live';
const SESSION_HITL = 't136-session-hitl';
const AGENT_ID = 't136-agent';
const LIVE_RUN_ID = 't136-run-live';
const LIVE_REQUEST_ID = 't136-request-live';
const HITL_RUN_ID = 't136-run-hitl';
const HITL_REQUEST_ID = 't136-request-hitl';
const HITL_UI_REQUEST_ID = 't136-ui-1';
const RESUMED_RUN_ID = 't136-run-resumed';
const RESUMED_REQUEST_ID = 't136-request-resumed';
const occurredAt = '2026-12-12T10:00:00.000Z';

const sessions = [
  { sessionId: SESSION_A, title: '会话 A', updatedAt: occurredAt, runCount: 0 },
  { sessionId: SESSION_B, title: '会话 B', updatedAt: occurredAt, runCount: 0 },
  { sessionId: SESSION_LIVE, title: '运行中会话', updatedAt: occurredAt, runCount: 1 },
  { sessionId: SESSION_HITL, title: 'HITL 会话', updatedAt: occurredAt, runCount: 1 },
];

const hitlQuestions = [
  {
    id: 'q1', header: '研究范围', question: '这次研究覆盖哪些来源？',
    options: [{ id: 'official', label: '仅官方文档' }, { id: 'market', label: '市场报告' }],
    multiSelect: false, allowOther: true,
  },
  {
    id: 'q2', header: '输出格式', question: '希望输出什么格式？',
    options: [{ id: 'md', label: 'Markdown' }, { id: 'html', label: 'HTML' }],
    multiSelect: false, allowOther: false,
  },
  {
    id: 'q3', header: '来源筛选', question: '需要包含哪些来源？',
    options: [{ id: 'blog', label: '博客' }, { id: 'news', label: '新闻' }],
    multiSelect: true, allowOther: true,
  },
];

const hitlRequest = {
  requestId: HITL_UI_REQUEST_ID,
  runId: HITL_RUN_ID,
  sessionId: SESSION_HITL,
  kind: 'QUESTION',
  question: hitlQuestions[0].question,
  options: hitlQuestions[0].options,
  allowFreeText: true,
  status: 'PENDING',
  questions: hitlQuestions,
};

function runtimeEvent(
  sessionId: string,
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
    sessionId,
    runId,
    requestId,
    agentId: AGENT_ID,
    payload,
  };
}

function sessionSummary(sessionId: string) {
  return sessions.find((session) => session.sessionId === sessionId)!;
}

function replayForSession(sessionId: string) {
  if (sessionId === SESSION_LIVE) {
    return {
      runId: LIVE_RUN_ID,
      sessionId,
      requestId: LIVE_REQUEST_ID,
      agentId: AGENT_ID,
      task: '运行中会话',
      status: 'RUNNING',
      startedAt: occurredAt,
      historical: true,
      events: [runtimeEvent(sessionId, LIVE_RUN_ID, LIVE_REQUEST_ID, 1, 'RUN_STARTED', {
        status: 'RUNNING', task: '运行中会话',
      })],
    };
  }
  if (sessionId === SESSION_HITL) {
    return {
      runId: HITL_RUN_ID,
      sessionId,
      requestId: HITL_REQUEST_ID,
      agentId: AGENT_ID,
      task: '等待回答的会话',
      status: 'WAITING_USER_INPUT',
      startedAt: occurredAt,
      finishedAt: occurredAt,
      historical: true,
      events: [
        runtimeEvent(sessionId, HITL_RUN_ID, HITL_REQUEST_ID, 1, 'RUN_STARTED', {
          status: 'RUNNING', task: '等待回答的会话',
        }),
        runtimeEvent(sessionId, HITL_RUN_ID, HITL_REQUEST_ID, 2, 'RUN_WAITING_USER_INPUT', {
          status: 'WAITING_USER_INPUT',
          message: '等待用户回答',
          requestId: HITL_UI_REQUEST_ID,
          kind: 'QUESTION',
          question: hitlQuestions[0].question,
          options: hitlQuestions[0].options,
          allowFreeText: true,
        }),
      ],
    };
  }
  return undefined;
}

function envelope(data: unknown) {
  return JSON.stringify({ code: '0000', data });
}

function sseBody(events: Array<Record<string, unknown>>) {
  return events.map((event) => `event: runtime-event\ndata: ${JSON.stringify(event)}\n\n`).join('');
}

interface ContractState {
  injectCalls: Array<{ runId: string; text: string }>;
  runCalls: Array<{ message?: string; sessionId?: string }>;
  answerCalls: Array<Record<string, unknown>>;
  resumeCalls: number;
}

async function installContract(page: Page): Promise<ContractState> {
  const state: ContractState = { injectCalls: [], runCalls: [], answerCalls: [], resumeCalls: 0 };

  const cors = (route: Route) => {
    const origin = route.request().headers().origin ?? 'http://127.0.0.1:15136';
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
    const file = (data: unknown, status = 200) => route.fulfill({
      status, contentType: 'application/json', headers, body: envelope(data),
    });

    if (pathname === '/api/auth/refresh' && method === 'POST') {
      return json({
        accessToken: 't136-contract-access-token',
        expiresIn: 3600,
        account: { userId: 't136-user', loginName: 't136-contract', nickname: 'T-136 契约用户', role: 'USER' },
      });
    }

    if (pathname === '/api/v1/runtime-events/agents') {
      return json([{ agentId: AGENT_ID, displayName: '研究分析 Agent', available: true }]);
    }

    if (pathname === '/api/v1/runtime-events/sessions' && method === 'GET') {
      return json(url.searchParams.get('archived') === 'true' ? [] : sessions);
    }

    if (/^\/api\/v1\/runtime-events\/sessions\/[^/]+$/.test(pathname) && method === 'GET') {
      const sessionId = decodeURIComponent(pathname.split('/').at(-1) ?? '');
      const replay = replayForSession(sessionId);
      return json({ session: sessionSummary(sessionId), replays: replay ? [replay] : [], hasMore: false });
    }

    if (/^\/api\/v1\/runtime-events\/runs\/[^/]+$/.test(pathname) && method === 'GET') {
      const runId = decodeURIComponent(pathname.split('/').at(-1) ?? '');
      const sessionId = runId === HITL_RUN_ID ? SESSION_HITL : SESSION_LIVE;
      const replay = replayForSession(sessionId);
      if (!replay || replay.runId !== runId) return route.fulfill({ status: 404, headers, body: '' });
      return json(replay);
    }

    if (/^\/api\/v1\/runtime-events\/runs\/[^/]+\/user-inputs$/.test(pathname) && method === 'GET') {
      const runId = decodeURIComponent(pathname.split('/').at(-2) ?? '');
      return json(runId === HITL_RUN_ID ? [hitlRequest] : []);
    }

    if (/^\/api\/v1\/runtime-events\/sessions\/[^/]+\/user-inputs$/.test(pathname) && method === 'GET') {
      const sessionId = decodeURIComponent(pathname.split('/').at(-2) ?? '');
      return json(sessionId === SESSION_HITL ? [hitlRequest] : []);
    }

    if (/^\/api\/v1\/runtime-events\/sessions\/[^/]+\/user-inputs\/[^/]+\/answer$/.test(pathname) && method === 'POST') {
      const body = request.postDataJSON() as Record<string, unknown>;
      state.answerCalls.push(body);
      const requestId = decodeURIComponent(pathname.split('/').at(-2) ?? '');
      return json({ requestId, status: 'ANSWERED', resumeRequestId: 't136-resume-1' });
    }

    if (/^\/api\/v1\/runtime-events\/sessions\/[^/]+\/user-inputs\/resume$/.test(pathname) && method === 'POST') {
      state.resumeCalls += 1;
      const sessionId = decodeURIComponent(pathname.split('/').at(-3) ?? '');
      return route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        headers: { ...headers, 'Cache-Control': 'no-cache', 'X-Run-Id': RESUMED_RUN_ID, 'X-Request-Id': RESUMED_REQUEST_ID },
        body: sseBody([
          runtimeEvent(sessionId, RESUMED_RUN_ID, RESUMED_REQUEST_ID, 1, 'RUN_STARTED', { status: 'RUNNING', task: '继续运行' }),
          runtimeEvent(sessionId, RESUMED_RUN_ID, RESUMED_REQUEST_ID, 2, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '回答已处理。' }),
        ]),
      });
    }

    if (/^\/api\/v1\/runtime-events\/runs\/[^/]+\/inject$/.test(pathname) && method === 'POST') {
      const runId = decodeURIComponent(pathname.split('/').at(-2) ?? '');
      const body = request.postDataJSON() as { text?: string };
      state.injectCalls.push({ runId, text: body.text ?? '' });
      return json({ runId, accepted: true, mode: 'queued' });
    }

    if (pathname === '/api/v1/runtime-events/run' && method === 'POST') {
      const body = request.postDataJSON() as { message?: string; sessionId?: string };
      state.runCalls.push(body);
      const sessionId = body.sessionId ?? SESSION_A;
      const runId = 't136-run-created';
      const requestId = 't136-request-created';
      return route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        headers: { ...headers, 'Cache-Control': 'no-cache', 'X-Run-Id': runId, 'X-Request-Id': requestId },
        body: sseBody([
          runtimeEvent(sessionId, runId, requestId, 1, 'RUN_STARTED', { status: 'RUNNING', task: body.message ?? '' }),
          runtimeEvent(sessionId, runId, requestId, 2, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '已完成。' }),
        ]),
      });
    }

    if (pathname === '/api/v1/conversation-files/sessions' && method === 'POST') {
      return json({ sessionId: 't136-session-created', token: 't136-file-token', expiresAt: '2026-12-12T12:00:00.000Z' });
    }

    if (/^\/api\/v1\/conversation-files\/sessions\/[^/]+\/files$/.test(pathname) && method === 'GET') {
      return json([]);
    }

    if (/^\/api\/v1\/conversation-files\/sessions\/[^/]+\/files$/.test(pathname) && method === 'POST') {
      const sessionId = decodeURIComponent(pathname.split('/').at(-2) ?? '');
      return file({
        fileId: `t136-file-${Date.now()}`,
        sessionId,
        name: 'attachment.txt',
        mimeType: 'text/plain',
        size: 3,
        status: 'READY',
        createdAt: occurredAt,
        downloadSupported: false,
      });
    }

    if (/^\/api\/v1\/runtime-events\/sessions\/[^/]+\/desktop-controls$/.test(pathname)) {
      return json([]);
    }
    if (pathname.endsWith('/browser/status')) return json({ connected: false });
    if (pathname.endsWith('/agent-browser/status')) return json({ exists: false });

    return route.fulfill({ status: 404, headers, body: '' });
  });

  return state;
}

async function seriousAxeViolations(page: Page, selector: string) {
  const source = fs.readFileSync(AXE_PATH, 'utf8');
  await page.addScriptTag({ content: source });
  return page.evaluate(async (targetSelector) => {
    type AxeViolation = { id: string; impact?: string | null; nodes: Array<unknown> };
    const axe = (window as unknown as {
      axe?: { run: (context: unknown, options: unknown) => Promise<{ violations: AxeViolation[] }> };
    }).axe;
    if (!axe) return [{ id: 'axe-missing', impact: 'serious', nodes: [] }];
    const result = await axe.run(document.querySelector(targetSelector) ?? document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] },
    });
    return result.violations
      .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
      .map((violation) => ({ id: violation.id, impact: violation.impact, nodes: violation.nodes.length }));
  }, selector);
}

function writeEvidence(name: string, value: unknown) {
  fs.writeFileSync(path.join(EVIDENCE_DIR, name), JSON.stringify(value, null, 2), 'utf8');
}

test('每会话草稿隔离：A/B 切换不串稿、刷新恢复、发送成功后清空', async ({ page }) => {
  await installContract(page);
  const keyboardLog: Array<Record<string, unknown>> = [];

  await page.goto(`/c/${SESSION_A}`);
  const input = page.locator('#task-input');
  await expect(input).toBeVisible();
  await input.fill('测试草稿 A');
  keyboardLog.push({ step: 'draft-a-typed', valuePresent: true });

  await page.getByRole('button', { name: '会话 B' }).click();
  await expect(page).toHaveURL(new RegExp(`/c/${SESSION_B}`));
  await expect(page.locator('#task-input')).toHaveValue('');
  await page.locator('#task-input').fill('测试草稿 B');
  keyboardLog.push({ step: 'draft-b-typed', valuePresent: true });

  await page.getByRole('button', { name: '会话 A' }).click();
  await expect(page).toHaveURL(new RegExp(`/c/${SESSION_A}`));
  await expect(page.locator('#task-input')).toHaveValue('测试草稿 A');
  keyboardLog.push({ step: 'returned-to-a', restored: true });

  await page.screenshot({ path: path.join(EVIDENCE_DIR, '01-drafts-session-a.png'), fullPage: true });

  await page.reload();
  await expect(page.locator('#task-input')).toHaveValue('测试草稿 A');
  keyboardLog.push({ step: 'reload-a', restoredFromSessionStorage: true });
  await page.screenshot({ path: path.join(EVIDENCE_DIR, '02-drafts-reload-restored.png'), fullPage: true });

  await page.getByRole('button', { name: '发送消息' }).click();
  await expect(page.locator('#task-input')).toHaveValue('');
  const stored = await page.evaluate((key) => window.sessionStorage.getItem(key), 'whatuwish:draft:chat:t136-session-a');
  const local = await page.evaluate((key) => window.localStorage.getItem(key), 'whatuwish:draft:chat:t136-session-a');
  expect(stored).toBeNull();
  expect(local).toBeNull();
  keyboardLog.push({ step: 'send-success', cleared: true, sessionStorageKeyRemoved: true, localStorageUsed: false });

  writeEvidence('draft-keyboard-log.json', keyboardLog);
});

test('运行中：可发现提示、Ctrl/Cmd+Enter 加入指导、Enter 不误发', async ({ page }) => {
  const state = await installContract(page);
  const keyboardLog: Array<Record<string, unknown>> = [];

  await page.goto(`/c/${SESSION_LIVE}`);
  const input = page.locator('#task-input');
  await expect(page.getByRole('button', { name: '停止运行' })).toBeVisible();
  await input.fill('运行中的补充指导');
  await expect(page.getByText(/运行中：点击“加入指导”，或按 Ctrl\/Cmd\+Enter/)).toBeVisible();
  await expect(page.getByText('Ctrl/Cmd+Enter 加入指导')).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCE_DIR, '03-running-guidance-hint.png'), fullPage: true });
  keyboardLog.push({ step: 'guidance-hint-visible', visible: true });

  await input.press('Control+Enter');
  await expect.poll(() => state.injectCalls.length).toBe(1);
  expect(state.injectCalls[0].runId).toBe(LIVE_RUN_ID);
  await expect(page.getByText('指导已加入，将在下一步生效。')).toBeVisible();
  await expect(input).toHaveValue('');
  await page.screenshot({ path: path.join(EVIDENCE_DIR, '04-running-guidance-injected.png'), fullPage: true });
  keyboardLog.push({ step: 'ctrl-enter-inject', ok: true, textRetained: false });

  await input.fill('回车不发送');
  await input.press('Enter');
  await expect(page.getByText(/Enter 不会发送消息/)).toBeVisible();
  await expect(input).toHaveValue('回车不发送');
  expect(state.runCalls).toHaveLength(0);
  expect(state.injectCalls).toHaveLength(1);
  keyboardLog.push({ step: 'enter-while-running', sent: false, textRetained: true });

  writeEvidence('guidance-keyboard-log.json', keyboardLog);
});

test('附件：输入为空时 Backspace 删除最后一个附件，有文字时正常删字', async ({ page }) => {
  await installContract(page);
  await page.goto(`/c/${SESSION_A}`);
  const input = page.locator('#task-input');
  await expect(input).toBeVisible();

  await page.locator('input[aria-label="选择附件"]').setInputFiles([
    { name: '附件一.txt', mimeType: 'text/plain', buffer: Buffer.from('a') },
    { name: '附件二.txt', mimeType: 'text/plain', buffer: Buffer.from('b') },
  ]);
  await expect(page.getByText('附件一.txt')).toBeVisible();
  await expect(page.getByText('附件二.txt')).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCE_DIR, '05-attachment-queue.png'), fullPage: true });

  await input.click();
  await input.press('Backspace');
  await expect(page.locator('.wb-upload', { hasText: '附件二.txt' })).toHaveCount(0);
  await expect(page.locator('.wb-upload', { hasText: '附件一.txt' })).toHaveCount(1);
  await expect(input).toBeFocused();

  await input.fill('abc');
  await input.press('Backspace');
  await expect(input).toHaveValue('ab');
  await expect(page.locator('.wb-upload', { hasText: '附件一.txt' })).toHaveCount(1);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, '06-attachment-backspace.png'), fullPage: true });

  writeEvidence('attachment-keyboard-log.json', {
    emptyBackspaceRemovedLast: true,
    textBackspaceKeptAttachment: true,
    focusStayedInTextarea: true,
  });
});

test('HITL 纯键盘：1-9/Enter/方向键/Home-End/Escape/自动聚焦/焦点返回', async ({ page }) => {
  const state = await installContract(page);
  const keyboardLog: Array<Record<string, unknown>> = [];

  await page.goto(`/c/${SESSION_HITL}`);
  const dock = page.locator('#user-input-dock');
  await expect(dock).toBeVisible();
  const firstRadio = page.getByRole('radio', { name: /仅官方文档/ });
  await expect(firstRadio).toBeFocused();
  keyboardLog.push({ step: 'new-question-autofocus', target: 'first-option' });
  await page.screenshot({ path: path.join(EVIDENCE_DIR, '07-hitl-keyboard-start.png'), fullPage: true });

  await page.keyboard.press('1');
  await expect(firstRadio).toBeChecked();
  await page.keyboard.press('Enter');
  await expect(page.getByText('第 2 / 3 题')).toBeVisible();
  await expect(page.getByRole('radio', { name: /Markdown/ })).toBeFocused();
  keyboardLog.push({ step: 'q1-number-enter', advanced: true, focusMovedToNextQuestion: true });

  // 已访问题：tablist roving tabindex + 左右/Home/End。
  const tab1 = page.getByRole('tab', { name: /^第 1 题/ });
  const tab2 = page.getByRole('tab', { name: /^第 2 题/ });
  await tab1.click();
  await expect(tab1).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(tab2).toBeFocused();
  await expect(page.getByText('第 2 / 3 题')).toBeVisible();
  await page.keyboard.press('Home');
  await expect(tab1).toBeFocused();
  await page.keyboard.press('End');
  await expect(tab2).toBeFocused();
  keyboardLog.push({ step: 'tablist-roving', arrowRight: true, home: true, end: true });

  await page.keyboard.press('2');
  await expect(page.getByRole('radio', { name: /HTML/ })).toBeChecked();
  await page.keyboard.press('Enter');
  await expect(page.getByText('第 3 / 3 题')).toBeVisible();
  const blog = page.getByRole('checkbox', { name: /博客/ });
  await expect(blog).toBeFocused();
  await page.keyboard.press('1');
  await expect(blog).toBeChecked();
  keyboardLog.push({ step: 'q2-q3-keyboard', advanced: true, multiselectChecked: true });

  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '展开回答面板' })).toBeFocused();
  await expect(page.getByRole('radio')).toHaveCount(0);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, '08-hitl-escape-collapsed.png'), fullPage: true });
  keyboardLog.push({ step: 'escape-collapse', focusOnCollapseButton: true });

  await page.getByRole('button', { name: '展开回答面板' }).click();
  await expect(blog).toBeChecked();
  await expect(blog).toBeFocused();
  keyboardLog.push({ step: 'expand-restores-draft-and-focus', checkedPreserved: true });

  await page.keyboard.press('Enter');
  await expect.poll(() => state.answerCalls.length).toBe(1);
  const answer = state.answerCalls[0] as { answers?: Array<{ questionId: string; optionIds?: string[] }> };
  expect(answer.answers?.map((item) => item.questionId)).toEqual(['q1', 'q2', 'q3']);
  expect(answer.answers?.[0].optionIds).toEqual(['official']);
  expect(answer.answers?.[1].optionIds).toEqual(['html']);
  expect(answer.answers?.[2].optionIds).toEqual(['blog']);

  const composerInput = page.locator('#task-input');
  await expect(composerInput).toBeVisible();
  await expect(composerInput).toBeFocused();
  keyboardLog.push({ step: 'submit-success', focusReturnedToComposer: true, dockClosed: true });
  await page.screenshot({ path: path.join(EVIDENCE_DIR, '09-hitl-submit-focus-returned.png'), fullPage: true });

  writeEvidence('hitl-keyboard-log.json', keyboardLog);
});

test.describe('390 宽 HITL Dock', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('不横向溢出、不遮挡输入，Escape 收起一致，axe serious/critical = 0', async ({ page }) => {
    await installContract(page);
    await page.goto(`/c/${SESSION_HITL}`);
    await expect(page.locator('#user-input-dock')).toBeVisible();
    await expect(page.locator('#task-input')).toHaveCount(0);

    const metrics = await page.evaluate(() => {
      const dock = document.querySelector<HTMLElement>('#user-input-dock');
      const textarea = document.querySelector<HTMLElement>('#user-input-dock textarea');
      const option = document.querySelector<HTMLElement>('#user-input-dock input[type="radio"]');
      const rect = (element: HTMLElement | null) => element?.getBoundingClientRect();
      const dockRect = rect(dock);
      const textareaRect = rect(textarea);
      const optionRect = rect(option);
      return {
        viewportWidth: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        dockRight: dockRect?.right ?? Number.POSITIVE_INFINITY,
        dockLeft: dockRect?.left ?? Number.NEGATIVE_INFINITY,
        textareaVisible: Boolean(textareaRect && textareaRect.width > 0 && textareaRect.height > 0),
        textareaBottom: textareaRect?.bottom ?? Number.POSITIVE_INFINITY,
        optionVisible: Boolean(optionRect && optionRect.width > 0 && optionRect.height > 0),
      };
    });
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.viewportWidth);
    expect(metrics.dockLeft).toBeGreaterThanOrEqual(0);
    expect(metrics.dockRight).toBeLessThanOrEqual(metrics.viewportWidth);
    expect(metrics.textareaVisible).toBe(true);
    expect(metrics.optionVisible).toBe(true);
    expect(metrics.textareaBottom).toBeLessThanOrEqual(844);
    await page.screenshot({ path: path.join(EVIDENCE_DIR, '10-mobile-390-dock.png'), fullPage: true });

    const violations = await seriousAxeViolations(page, '#user-input-dock');
    writeEvidence('axe-mobile-390-dock.json', { seriousOrCritical: violations });
    expect(violations).toEqual([]);

    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: '展开回答面板' })).toBeFocused();
    const collapsedScrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(collapsedScrollWidth).toBeLessThanOrEqual(390);
    await page.screenshot({ path: path.join(EVIDENCE_DIR, '11-mobile-390-collapsed.png'), fullPage: true });

    writeEvidence('mobile-390-metrics.json', { ...metrics, collapsedScrollWidth });
  });
});
