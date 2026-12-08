import { expect, test, type Page, type Route } from '@playwright/test';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * T-20261207-19 W1 证据：A 无卡时间线、首页与产物文件行。
 * 通过契约回放夹具驱动，不写数据库，不依赖真实 Agent 运行。
 */

const API_ORIGIN = process.env.E2E_API_ORIGIN ?? 'http://127.0.0.1:8091';
const SESSION_ID = 't19-session';
const EVIDENCE = (name: string) => fileURLToPath(new URL(`../../docs/evidence/T-20261207-19/${name}`, import.meta.url));

const sessions = [
  { sessionId: SESSION_ID, title: 'T-19 证据会话', updatedAt: '2026-12-07T10:00:00Z', runCount: 3 },
  { sessionId: 't19-home-1', title: '首页最近会话一', updatedAt: '2026-12-07T09:00:00Z', runCount: 2 },
  { sessionId: 't19-home-2', title: '首页最近会话二', updatedAt: '2026-12-07T08:00:00Z', runCount: 1 },
];

function event(runId: string, requestId: string, agentId: string, sequence: number, eventType: string, payload: Record<string, unknown>, at = '10:00') {
  return {
    schemaVersion: 'v1', eventId: `${runId}-event-${sequence}`, sequence,
    eventType, occurredAt: `2026-12-07T${at}:${String(sequence).padStart(2, '0')}Z`,
    sessionId: SESSION_ID, runId, requestId, agentId, payload,
  };
}

function replay(partial: {
  runId: string; task: string; status: 'COMPLETED' | 'FAILED' | 'CANCELLED';
  summary?: string; errorCode?: string; errorMessage?: string;
  events: ReturnType<typeof event>[];
}) {
  const requestId = `${partial.runId}-request`;
  const agentId = 't19-agent';
  return {
    runId: partial.runId, sessionId: SESSION_ID, requestId, agentId,
    task: partial.task, status: partial.status,
    startedAt: '2026-12-07T10:00:00Z', finishedAt: '2026-12-07T10:00:30Z',
    summary: partial.summary, errorCode: partial.errorCode, errorMessage: partial.errorMessage,
    historical: true, events: partial.events,
  };
}

function replays() {
  const completedId = 't19-run-complete';
  const completed = replay({
    runId: completedId, task: '汇总反馈并交付报告。', status: 'COMPLETED', summary: '执行完成，报告已保存。',
    events: [
      event(completedId, `${completedId}-request`, 't19-agent', 1, 'RUN_STARTED', { status: 'RUNNING', task: '汇总反馈并交付报告。' }),
      event(completedId, `${completedId}-request`, 't19-agent', 2, 'LLM_RESPONSE', { llmInvocationId: 't19-llm-1', stepNo: 1, toolCallCount: 1, scene: 'react_tool_ask', text: '先搜索现有反馈。' }),
      event(completedId, `${completedId}-request`, 't19-agent', 3, 'TOOL_STARTED', { toolInvocationId: 't19-tool-1', toolName: 'web_search', status: 'RUNNING', stepNo: 1 }),
      event(completedId, `${completedId}-request`, 't19-agent', 4, 'TOOL_RESULT', {
        toolInvocationId: 't19-tool-1', toolName: 'web_search', status: 'SUCCEEDED', stepNo: 1,
        resultSummary: '找到 3 个来源', observation: '原始观察不应进入主对话',
        toolResult: JSON.stringify({ results: [{ title: '课程反馈', url: 'https://example.com/feedback', snippet: '找到 3 个来源' }] }),
      }),
      event(completedId, `${completedId}-request`, 't19-agent', 5, 'TOOL_STARTED', { toolInvocationId: 't19-tool-2', toolName: 'workspace_read', status: 'RUNNING', stepNo: 2, argumentsSummary: '读取：反馈明细.csv' }),
      event(completedId, `${completedId}-request`, 't19-agent', 6, 'TOOL_RESULT', { toolInvocationId: 't19-tool-2', toolName: 'workspace_read', status: 'SUCCEEDED', stepNo: 2, argumentsSummary: '读取：反馈明细.csv', observation: '无 resultSummary 的文件内容' }),
      event(completedId, `${completedId}-request`, 't19-agent', 7, 'ARTIFACT_CREATED', {
        artifactId: 't19-artifact', reference: 'artifact:t19-report', name: '季度报告.md', artifactType: 'report',
        mimeType: 'text/markdown', size: 2048, visibility: 'VISIBLE', accessState: 'AVAILABLE',
        previewSupported: true, downloadSupported: true, preview: { kind: 'markdown', schemaVersion: 'v1' },
        sourceToolInvocationId: 't19-tool-2',
      }),
      event(completedId, `${completedId}-request`, 't19-agent', 8, 'LLM_RESPONSE', { llmInvocationId: 't19-llm-final', stepNo: 3, toolCallCount: 0, scene: 'summary', text: '执行完成，报告已保存。' }),
      event(completedId, `${completedId}-request`, 't19-agent', 9, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '执行完成，报告已保存。', artifactIds: ['t19-artifact'] }),
    ],
  });

  const failedId = 't19-run-failed';
  const failed = replay({
    runId: failedId, task: '失败态只保留继续。', status: 'FAILED', errorCode: 'UPSTREAM_ERROR', errorMessage: '上游模型服务连接中断。',
    events: [
      event(failedId, `${failedId}-request`, 't19-agent', 1, 'RUN_STARTED', { status: 'RUNNING', task: '失败态只保留继续。' }, '10:01'),
      event(failedId, `${failedId}-request`, 't19-agent', 2, 'LLM_RESPONSE', { llmInvocationId: 't19-fail-partial', stepNo: 1, scene: 'react-think', text: '已完成的部分结论。' }, '10:01'),
      event(failedId, `${failedId}-request`, 't19-agent', 3, 'RUN_FAILED', { status: 'FAILED', errorCode: 'UPSTREAM_ERROR', errorMessage: '上游模型服务连接中断。' }, '10:01'),
    ],
  });

  const cancelledId = 't19-run-cancelled';
  const cancelled = replay({
    runId: cancelledId, task: '停止后保留已有结果。', status: 'CANCELLED',
    events: [
      event(cancelledId, `${cancelledId}-request`, 't19-agent', 1, 'RUN_STARTED', { status: 'RUNNING', task: '停止后保留已有结果。' }, '10:02'),
      event(cancelledId, `${cancelledId}-request`, 't19-agent', 2, 'LLM_RESPONSE', { llmInvocationId: 't19-cancel-partial', stepNo: 1, scene: 'react-think', text: '停止前已完成的内容。' }, '10:02'),
      event(cancelledId, `${cancelledId}-request`, 't19-agent', 3, 'RUN_CANCELLED', { status: 'CANCELLED', message: '运行已由用户停止' }, '10:02'),
    ],
  });

  return [completed, failed, cancelled];
}

function install(page: Page) {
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
    };
    const json = (data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', headers, body: JSON.stringify({ code: '0000', data }) });
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (path === '/api/auth/refresh' && method === 'POST') {
      return json({ accessToken: 't19-token', expiresIn: 3600, account: { userId: 't19-user', loginName: 't19', nickname: 'T19', role: 'USER' } });
    }
    if (path.endsWith('/runtime-events/agents')) return json([{ agentId: 't19-agent', displayName: '研究分析 Agent', available: true }]);
    if (path.endsWith('/runtime-events/sessions') && method === 'GET') return json(sessions);
    if (/\/runtime-events\/sessions\/[^/]+$/.test(path) && method === 'GET') {
      return json({ session: sessions[0], replays: replays(), hasMore: false });
    }
    if (/\/runtime-events\/runs\/[^/]+$/.test(path) && method === 'GET') return json(replays()[0]);
    if (path.endsWith('/browser/status')) return json({ connected: false });
    if (path.endsWith('/agent-browser/status')) return json({ exists: false });
    return route.fulfill({ status: 404, headers, body: '' });
  });
}

async function homeAudit(page: Page) {
  return page.evaluate(() => {
    const main = document.querySelector('nav.wb-home-recent');
    const sidebar = document.querySelector('nav[aria-label="会话列表"]');
    const visible = (element: Element | null) => Boolean(element && (element as HTMLElement).getClientRects().length);
    return {
      mainRecentVisible: visible(main),
      mainRecentRows: main ? main.querySelectorAll('button').length : 0,
      sidebarVisible: visible(sidebar),
      sidebarVisibleRows: sidebar ? Array.from(sidebar.querySelectorAll('button')).filter((item) => (item as HTMLElement).getClientRects().length > 0).length : 0,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      capabilityCards: document.querySelectorAll('.wb-home-capabilities, .wb-home-cap').length,
    };
  });
}

async function conversationAudit(page: Page) {
  return page.evaluate(() => {
    const header = document.querySelector('[data-run-summary]')?.parentElement as HTMLElement | null;
    const tool = document.querySelector('[data-testid^="tool-step-"]') as HTMLElement | null;
    const artifact = document.querySelector('[data-artifact-row]') as HTMLElement | null;
    const pseudo = tool ? getComputedStyle(tool, '::after') : null;
    const text = document.body.textContent ?? '';
    const rect = (element: Element | null) => {
      if (!element) return null;
      const box = element.getBoundingClientRect();
      return { top: box.top, right: box.right, bottom: box.bottom, left: box.left, width: box.width, height: box.height };
    };
    const returnLatest = document.querySelector('.return-latest-button');
    const failure = document.querySelector('[data-run-id="t19-run-failed"] [role="alert"]');
    const overlaps = (left: DOMRect, right: DOMRect) => !(left.right <= right.left || left.left >= right.right || left.bottom <= right.top || left.top >= right.bottom);
    return {
      returnLatestRect: rect(returnLatest),
      failureRect: rect(failure),
      returnLatestOverlapsFailure: returnLatest && failure ? overlaps(returnLatest.getBoundingClientRect(), failure.getBoundingClientRect()) : false,
      runHeaderHeight: header?.getBoundingClientRect().height ?? null,
      toolRowHeight: tool?.getBoundingClientRect().height ?? null,
      toolHitAreaHeight: tool ? tool.getBoundingClientRect().height + Math.abs(Number.parseFloat(pseudo?.top ?? '0')) + Math.abs(Number.parseFloat(pseudo?.bottom ?? '0')) : null,
      toolPseudoTop: pseudo?.top ?? null,
      toolPseudoBottom: pseudo?.bottom ?? null,
      artifactRowHeight: artifact?.getBoundingClientRect().height ?? null,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      hasGoalLabel: /(^|\s)目标[：:]/.test(text),
      hasResultLabel: /(^|\s)结果[：:]/.test(text),
      hasDeadSummaryText: text.includes('该步骤无摘要'),
    };
  });
}

test('T-19 A 无卡时间线证据 1440/390', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', '同一用例内切换 1440/390，避免重复启动。');
  install(page);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '把目标交给会持续执行的 Agent' })).toBeVisible();
  await expect(page.locator('nav[aria-label="会话列表"] button').first()).toBeAttached();
  const home1440 = await homeAudit(page);
  await page.screenshot({ path: EVIDENCE('shots/1440-home.png'), fullPage: true });

  await page.goto(`/c/${SESSION_ID}`);
  await expect(page.getByTestId('final-answer')).toBeVisible();
  const collapsed = await conversationAudit(page);
  await page
    .locator('[data-run-summary]').first().locator('xpath=..')
    .getByRole('button', { name: '展开运行过程' }).click();
  await expect(page.getByTestId('tool-step-t19-tool-1')).toBeVisible();
  await expect(page.getByRole('dialog', { name: '运行详情' })).toHaveCount(0);
  const failureAlert1440 = page.locator('[data-run-id="t19-run-failed"] [role="alert"]');
  await failureAlert1440.scrollIntoViewIfNeeded();
  await expect(failureAlert1440.getByRole('button', { name: /继续/ })).toBeVisible();
  await page.mouse.move(0, 0);
  await page.waitForTimeout(250);
  const content1440 = await conversationAudit(page);
  await page.screenshot({ path: EVIDENCE('shots/1440-conversation.png'), fullPage: true });
  await page.getByTestId('tool-step-t19-tool-1').click();
  await expect(page.getByTestId('tool-detail-dock')).toBeVisible();
  await expect(page.getByTestId('tool-detail-dock')).toContainText('找到 3 个来源');
  await page.screenshot({ path: EVIDENCE('shots/1440-inspector.png'), fullPage: true });
  await page.keyboard.press('Escape');

  const failureButtonNames = await page.locator('[role="alert"] button').allTextContents();
  expect(failureButtonNames).toEqual(['继续']);
  const cancelledRegion = page.locator('[data-run-id="t19-run-cancelled"]');
  await cancelledRegion.scrollIntoViewIfNeeded();
  await expect(cancelledRegion.locator('[aria-label="复制目前结果"]')).toBeVisible();
  await expect(cancelledRegion.locator('[aria-label*="继续这次运行"]')).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '把目标交给会持续执行的 Agent' })).toBeVisible();
  await expect(page.locator('nav[aria-label="会话列表"] button').first()).toBeAttached();
  await expect(page.locator('nav.wb-home-recent')).toBeVisible();
  const home390 = await homeAudit(page);
  await page.screenshot({ path: EVIDENCE('shots/390-home.png'), fullPage: true });

  await page.goto(`/c/${SESSION_ID}`);
  await expect(page.getByTestId('final-answer')).toBeVisible();
  await page
    .locator('[data-run-summary]').first().locator('xpath=..')
    .getByRole('button', { name: '展开运行过程' }).click();
  await expect(page.getByTestId('tool-step-t19-tool-1')).toBeVisible();
  const failureAlert = page.locator('[data-run-id="t19-run-failed"] [role="alert"]');
  await failureAlert.scrollIntoViewIfNeeded();
  await expect(page.getByText('运行没有完成')).toBeVisible();
  await expect(failureAlert.getByRole('button', { name: /继续/ })).toBeVisible();
  await page.mouse.move(0, 0);
  await page.waitForTimeout(250);
  const content390 = await conversationAudit(page);
  await page.screenshot({ path: EVIDENCE('shots/390-conversation.png'), fullPage: true });

  expect(home1440.mainRecentVisible).toBe(false);
  expect(home1440.mainRecentRows).toBe(0);
  expect(home1440.sidebarVisible).toBe(true);
  expect(home1440.sidebarVisibleRows).toBe(3);
  expect(home1440.capabilityCards).toBe(0);
  expect(home390.mainRecentVisible).toBe(true);
  expect(home390.mainRecentRows).toBe(3);
  expect(home390.sidebarVisibleRows).toBe(0);

  expect(collapsed.runHeaderHeight).toBe(38);
  expect(content1440.runHeaderHeight).toBe(38);
  expect(content1440.toolRowHeight).toBe(36);
  expect(content1440.toolHitAreaHeight).toBeGreaterThanOrEqual(40);
  expect(content1440.artifactRowHeight).toBe(44);
  expect(content1440.hasGoalLabel).toBe(false);
  expect(content1440.hasResultLabel).toBe(false);
  expect(content1440.hasDeadSummaryText).toBe(false);
  expect(content390.toolRowHeight).toBe(36);
  expect(content390.toolHitAreaHeight).toBeGreaterThanOrEqual(40);
  expect(content390.artifactRowHeight).toBe(48);
  expect(content390.returnLatestOverlapsFailure).toBe(false);
  expect(content1440.returnLatestOverlapsFailure).toBe(false);
  expect(home1440.overflow).toBeLessThanOrEqual(0);
  expect(home390.overflow).toBeLessThanOrEqual(0);
  expect(content1440.overflow).toBeLessThanOrEqual(0);
  expect(content390.overflow).toBeLessThanOrEqual(0);

  const report = { home1440, home390, collapsed, content1440, content390, failureButtonNames };
  await testInfo.attach('t19-audit.json', { body: JSON.stringify(report, null, 2), contentType: 'application/json' });
  fs.writeFileSync(EVIDENCE('a11y-or-dimensions.json'), JSON.stringify(report, null, 2), 'utf8');
});
