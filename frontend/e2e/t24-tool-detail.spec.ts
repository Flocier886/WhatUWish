import { expect, test, type Page, type Route } from '@playwright/test';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * T-20261207-24 W1 预检：B 按需工具详情检查器。
 * 契约回放夹具；不连接真实数据库，不写 MySQL。
 */

const API_ORIGIN = process.env.E2E_API_ORIGIN ?? 'http://127.0.0.1:8091';
const SESSION_ID = 't24-session';
const EVIDENCE = (name: string) => fileURLToPath(new URL(`../../docs/evidence/T-20261207-24/${name}`, import.meta.url));

const session = { sessionId: SESSION_ID, title: 'T-24 工具详情', updatedAt: '2026-12-08T10:00:30Z', runCount: 3 };

function event(runId: string, requestId: string, agentId: string, sequence: number, eventType: string, payload: Record<string, unknown>, at = '10:00') {
  return {
    schemaVersion: 'v1', eventId: `${runId}-event-${sequence}`, sequence,
    eventType, occurredAt: `2026-12-08T${at}:${String(sequence).padStart(2, '0')}Z`,
    sessionId: SESSION_ID, runId, requestId, agentId, payload,
  };
}

const readResult = JSON.stringify({ path: 'outputs/report.md', startLine: 1,
  content: '1 | # 报告\n2 | 第一行\n3 | 第二行\n4 | 第三行\n'.repeat(10), nextLine: 0, truncated: false });
const editResult = JSON.stringify({ path: 'outputs/report.md', charsBefore: 120, charsAfter: 130, replacements: 2, registered: false });
const searchResult = JSON.stringify({ path: 'outputs', pattern: 'deadline', matches: [
  { path: 'outputs/report.md', line: 7, text: 'deadline' },
  { path: 'outputs/notes.md', line: 12, text: 'deadline 复盘' },
], truncated: false, skippedFiles: 1 });
const globResult = JSON.stringify({ path: 'outputs', pattern: '*.md', files: ['outputs/report.md', 'outputs/notes.md', 'outputs/plan.md'], truncated: true });
const codeResult = JSON.stringify({ stdout: '检查完成：42', stderr: 'warning: 1', executionStatus: 'ok', durationMs: 378, stdoutTruncated: false, stderrTruncated: false });
const writeResult = JSON.stringify({ path: 'outputs/result.csv', bytes: 2048, registered: false, next: '调用 workspace_register 交付该文件' });
const artifactResult = JSON.stringify({ name: '季度报告.md', artifactType: 'report', mimeType: 'text/markdown', bytes: 2048, registered: true });
const browserResult = JSON.stringify({ ok: true, tool: 'browser', exit_code: 0,
  stdout: JSON.stringify({ title: '竞品定价页', url: 'https://example.com/pricing' }), stderr: '', truncated: false, duration_ms: 642 });
const reportResult = JSON.stringify({ name: 'Q4-竞品报告.docx', artifactType: 'report', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 2100000 });
const imageResult = JSON.stringify({ name: 'Q4-价格带.png', artifactType: 'image', mimeType: 'image/png', size: 1200000 });
const mcpResult = JSON.stringify({ content: 'MCP 结果' });
const genericResult = JSON.stringify({ ok: true });

const tools: Array<{ id: string; name: string; goal: string; summary: string; result: string; presentation?: Record<string, unknown> }> = [
  { id: 't24-read', name: 'workspace_read', goal: '读取 outputs/report.md', summary: '读取 42 行', result: readResult },
  { id: 't24-edit', name: 'workspace_edit', goal: '编辑 2 个文件', summary: '2 个文件 · +2 −2', result: editResult },
  { id: 't24-search', name: 'workspace_grep', goal: '搜索 deadline', summary: '命中 2 处', result: searchResult },
  { id: 't24-glob', name: 'workspace_glob', goal: '查找 *.md', summary: '3 个文件', result: globResult },
  { id: 't24-code', name: 'code_execution', goal: '运行 check.py', summary: '执行完成', result: codeResult },
  { id: 't24-write', name: 'workspace_write', goal: '写入 result.csv', summary: '2048 字节', result: writeResult },
  { id: 't24-artifact', name: 'artifact_save', goal: '保存报告', summary: '季度报告.md', result: artifactResult },
  { id: 't24-browser', name: 'browser', goal: '打开定价页', summary: '竞品定价页 · 200', result: browserResult },
  { id: 't24-report', name: 'report_tool', goal: '生成 Q4 报告', summary: 'Q4-竞品报告.docx', result: reportResult },
  { id: 't24-image', name: 'image_generation_tool', goal: '生成价格带图', summary: 'Q4-价格带.png', result: imageResult },
  { id: 't24-mcp', name: 'mcp__filesystem__read', goal: '读取 MCP 文件', summary: 'MCP 结果', result: mcpResult },
  { id: 't24-generic', name: 'custom.emit_widget', goal: '调用自定义工具', summary: '完成', result: genericResult },
  { id: 't24-unknown', name: 'custom.emit_widget', goal: '未知展示协议', summary: '工具成功', result: genericResult,
    presentation: { kind: 'custom.widget.v1', schemaVersion: '1', data: { id: 'widget-1' } } },
  { id: 't24-empty-structured', name: 'workspace_edit', goal: '未知编辑结果', summary: '完成', result: '{"foo":"bar"}' },
  { id: 't24-text', name: 'workspace_read', goal: '读取文本结果', summary: '完成', result: '纯文本结果' },
  { id: 't24-shell', name: 'workspace_read', goal: '读取 JSON 壳', summary: '完成', result: '{"text":"完整结果"}' },
  { id: 't24-bad-code', name: 'code_execution', goal: '运行未知脚本', summary: '完成', result: '{"stdout": "unterminated"' },
  { id: 't24-deep', name: 'deep_search_tool', goal: '深度研究竞品', summary: '完成',
    result: JSON.stringify({ summary: '已完成竞品定价调研', sourceCount: 12, evidenceCount: 8,
      artifacts: [{ name: '竞品报告.md' }, { name: '来源清单.csv' }] }) },
];

function eventsFor(runId: string, requestId: string) {
  let sequence = 1;
  const events: ReturnType<typeof event>[] = [event(runId, requestId, 't24-agent', sequence++, 'RUN_STARTED', { status: 'RUNNING', task: '逐个打开工具详情。' })];
  tools.forEach((tool) => {
    events.push(event(runId, requestId, 't24-agent', sequence++, 'TOOL_STARTED', {
      toolInvocationId: tool.id, toolName: tool.name, status: 'RUNNING', stepNo: sequence,
      argumentsSummary: tool.goal,
    }));
    events.push(event(runId, requestId, 't24-agent', sequence++, 'TOOL_RESULT', {
      toolInvocationId: tool.id, toolName: tool.name, status: 'SUCCEEDED', stepNo: sequence,
      argumentsSummary: tool.goal, resultSummary: tool.summary, observation: 'OBSERVATION_SHOULD_NOT_RENDER',
      toolResult: tool.result, toolResultTruncated: tool.id === 't24-code',
      ...(tool.presentation ? { presentation: tool.presentation } : {}),
    }));
  });
  events.push(event(runId, requestId, 't24-agent', sequence++, 'LLM_RESPONSE', {
    llmInvocationId: 't24-llm-final', stepNo: 11, toolCallCount: 0, scene: 'summary', text: '工具详情已准备。',
  }));
  events.push(event(runId, requestId, 't24-agent', sequence, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '工具详情已准备。' }));
  return events;
}

function replay(runId: string, status: 'COMPLETED' | 'FAILED' | 'CANCELLED', task: string, events: ReturnType<typeof event>[], extra: Record<string, unknown> = {}) {
  return {
    runId, sessionId: SESSION_ID, requestId: `${runId}-request`, agentId: 't24-agent', task, status,
    startedAt: '2026-12-08T10:00:00Z', finishedAt: '2026-12-08T10:00:30Z', historical: true,
    summary: status === 'COMPLETED' ? '工具详情已准备。' : undefined,
    ...extra, events,
  };
}

function replays() {
  const completeId = 't24-run-complete';
  const failedId = 't24-run-failed';
  const legacyId = 't24-run-legacy';
  const cancelId = 't24-run-cancel';
  return [
    replay(completeId, 'COMPLETED', '逐个打开工具详情。', eventsFor(completeId, `${completeId}-request`)),
    replay(failedId, 'FAILED', '失败工具详情。', [
      event(failedId, `${failedId}-request`, 't24-agent', 1, 'RUN_STARTED', { status: 'RUNNING', task: '失败工具详情。' }, '10:01'),
      event(failedId, `${failedId}-request`, 't24-agent', 2, 'TOOL_RESULT', {
        toolInvocationId: 't24-failed-tool', toolName: 'workspace_read', status: 'FAILED', stepNo: 1,
        argumentsSummary: 'SECRET_PARAM', errorMessage: '文件不存在', observation: 'OBSERVATION_SHOULD_NOT_RENDER',
        toolResult: '{"stack":"RAW_STACK"}',
      }, '10:01'),
      event(failedId, `${failedId}-request`, 't24-agent', 3, 'RUN_FAILED', { status: 'FAILED', errorMessage: '文件不存在' }, '10:01'),
    ], { errorMessage: '文件不存在' }),
    replay(legacyId, 'COMPLETED', '旧回放无详情。', [
      event(legacyId, `${legacyId}-request`, 't24-agent', 1, 'RUN_STARTED', { status: 'RUNNING', task: '旧回放无详情。' }, '10:02'),
      event(legacyId, `${legacyId}-request`, 't24-agent', 2, 'TOOL_RESULT', {
        toolInvocationId: 't24-legacy-tool', toolName: 'workspace_read', status: 'SUCCEEDED', stepNo: 1,
        argumentsSummary: 'LEGACY_PARAM', observation: 'OBSERVATION_SHOULD_NOT_RENDER',
      }, '10:02'),
      event(legacyId, `${legacyId}-request`, 't24-agent', 3, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '旧回放无详情。' }, '10:02'),
    ]),
    replay(cancelId, 'FAILED', '工具被取消。', [
      event(cancelId, `${cancelId}-request`, 't24-agent', 1, 'RUN_STARTED', { status: 'RUNNING', task: '工具被取消。' }, '10:03'),
      event(cancelId, `${cancelId}-request`, 't24-agent', 2, 'TOOL_RESULT', {
        toolInvocationId: 't24-cancel-tool', toolName: 'workspace_read', status: 'FAILED', stepNo: 1,
        argumentsSummary: '读取 outputs/report.md', errorCode: 'RUN_CANCELLED', errorMessage: '运行已由用户停止',
        observation: 'OBSERVATION_SHOULD_NOT_RENDER',
        toolResult: JSON.stringify({ path: 'outputs/report.md', startLine: 1, content: '1 | 已收到内容' }),
      }, '10:03'),
      event(cancelId, `${cancelId}-request`, 't24-agent', 3, 'RUN_CANCELLED', { status: 'CANCELLED', message: '运行已由用户停止' }, '10:03'),
    ], { errorCode: 'RUN_CANCELLED', errorMessage: '运行已由用户停止' }),
  ];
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
      return json({ accessToken: 't24-token', expiresIn: 3600, account: { userId: 't24-user', loginName: 't24', nickname: 'T24', role: 'USER' } });
    }
    if (path.endsWith('/runtime-events/agents')) return json([{ agentId: 't24-agent', displayName: '研究分析 Agent', available: true }]);
    if (path.endsWith('/runtime-events/sessions') && method === 'GET') return json([session]);
    if (/\/runtime-events\/sessions\/[^/]+$/.test(path) && method === 'GET') return json({ session, replays: replays(), hasMore: false });
    if (/\/runtime-events\/runs\/[^/]+$/.test(path) && method === 'GET') return json(replays()[0]);
    if (path.endsWith('/browser/status')) return json({ connected: false });
    if (path.endsWith('/agent-browser/status')) return json({ exists: false });
    return route.fulfill({ status: 404, headers, body: '' });
  });
}

async function expandRun(page: Page, runId: string) {
  const run = page.locator(`[data-run-id="${runId}"]`);
  await run.getByRole('button', { name: /展开运行过程/ }).click();
  return run;
}

async function openTool(page: Page, id: string) {
  await page.getByTestId(`tool-step-${id}`).click();
}

async function audit(page: Page, operationId?: string) {
  return page.evaluate((id) => {
    const dock = document.querySelector('[data-testid="tool-detail-dock"]') as HTMLElement | null;
    const sheet = document.querySelector('.wb-tool-detail-sheet') as HTMLElement | null;
    const row = id ? document.querySelector(`[data-tool-operation-id="${id}"]`) as HTMLElement | null : document.querySelector('[data-tool-operation-id]') as HTMLElement | null;
    const panel = (dock ?? sheet)?.querySelector('[id^="tool-detail-"]') as HTMLElement | null;
    const stream = document.querySelector('.conversation-stream') as HTMLElement | null;
    const chat = document.querySelector('.wb-chat') as HTMLElement | null;
    const bodyText = panel?.textContent ?? '';
    return {
      dockWidth: dock?.getBoundingClientRect().width ?? null,
      sheetWidth: sheet?.getBoundingClientRect().width ?? null,
      viewport: window.innerWidth,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      rowExpanded: row?.getAttribute('aria-expanded') ?? null,
      rowControls: row?.getAttribute('aria-controls') ?? null,
      hasObservationText: bodyText.includes('OBSERVATION_SHOULD_NOT_RENDER'),
      hasSecretParam: bodyText.includes('SECRET_PARAM'),
      hasUnknownProtocol: bodyText.includes('未识别的展示协议'),
      streamWidth: stream?.getBoundingClientRect().width ?? null,
      chatWidth: chat?.getBoundingClientRect().width ?? null,
      inspectorPanels: document.querySelectorAll('.wb-inspector-panel').length,
      smallPanelControls: (() => {
        const root = dock ?? sheet;
        if (!root) return [];
        return [...root.querySelectorAll('button')]
          .filter((button) => (button as HTMLElement).getClientRects().length > 0)
          .map((button) => (button as HTMLElement).getBoundingClientRect().height)
          .filter((height) => height < 40);
      })(),
    };
  }, operationId);
}

test('T-24 B 按需工具详情 1440/390', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', '同一用例内切换 1440/390。');
  install(page);
  fs.mkdirSync(EVIDENCE('shots'), { recursive: true });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/c/${SESSION_ID}`);
  await page.getByText('逐个打开工具详情。').waitFor();
  const complete = await expandRun(page, 't24-run-complete');
  const closedWidth = (await audit(page)).chatWidth;
  const order = await complete.locator('[data-tool-operation-id]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-tool-operation-id')));
  expect(order).toEqual(tools.map((tool) => tool.id));

  const desktop: Record<string, unknown> = {};
  for (const tool of tools) {
    await openTool(page, tool.id);
    await expect(page.getByTestId('tool-detail-dock')).toBeVisible();
    const report = await audit(page, tool.id);
    desktop[tool.id] = report;
    expect(report.dockWidth).toBe(460);
    expect(report.overflow).toBeLessThanOrEqual(0);
    expect(report.hasObservationText).toBe(false);
    expect(report.rowExpanded).toBe('true');
    expect(report.hasUnknownProtocol).toBe(tool.id === 't24-unknown');
    expect(report.rowControls).toBe(`tool-detail-${tool.id}`);
    expect(report.inspectorPanels).toBe(0);
    expect(Number(report.chatWidth)).toBeLessThan(Number(closedWidth));
    const dockText = await page.getByTestId('tool-detail-dock').innerText();
    if (tool.id === 't24-edit') {
      expect(dockText).toContain('替换次数');
      expect(dockText).toContain('120 → 130');
      expect(dockText).toContain('未登记');
      expect(dockText).toContain('原始结果');
      expect(dockText).not.toContain('没有可展示的 diff');
    }
    if (tool.id === 't24-glob') {
      expect(dockText).toContain('文件列表（3）');
      expect(dockText).toContain('outputs/plan.md');
      expect(dockText).toContain('仅显示前 3 个文件');
      expect(dockText).not.toContain('命中 0 处');
    }
    if (tool.id === 't24-empty-structured') {
      expect(dockText).toContain('{"foo":"bar"}');
      expect(dockText).not.toContain('这次没有返回内容。');
    }
    if (tool.id === 't24-text') {
      expect(dockText).toContain('纯文本结果');
      expect(dockText.trim().length).toBeGreaterThan(12);
    }
    if (tool.id === 't24-shell') {
      expect(dockText).toContain('{"text":"完整结果"}');
    }
    if (tool.id === 't24-bad-code') {
      expect(dockText).toContain('{"stdout": "unterminated"');
      expect(dockText).not.toContain('这次没有返回内容。');
    }
    if (tool.id === 't24-deep') {
      expect(dockText).toContain('深度研究');
      expect(dockText).toContain('已完成竞品定价调研');
      expect(dockText).not.toContain('命中 0 处');
    }
    if (tool.id === 't24-browser') {
      expect(dockText).toContain('竞品定价页');
      expect(dockText).toContain('https://example.com/pricing');
      expect(dockText).toContain('退出码');
    }
    await page.screenshot({ path: EVIDENCE(`shots/1440-${tool.id}.png`), fullPage: true });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('tool-detail-dock')).toHaveCount(0);
    await expect(page.getByTestId(`tool-step-${tool.id}`)).toBeFocused();
    expect((await audit(page)).chatWidth).toBe(closedWidth);
  }

  // 失败态：首屏无参数/原始结果。
  const failed = await expandRun(page, 't24-run-failed');
  await failed.getByTestId('tool-step-t24-failed-tool').click();
  const failedDock = page.getByTestId('tool-detail-dock');
  await expect(failedDock).toContainText('为什么失败');
  await expect(failedDock).toContainText('文件不存在');
  await expect(failedDock).not.toContainText('SECRET_PARAM');
  await expect(failedDock).not.toContainText('RAW_STACK');
  await expect(failedDock).not.toContainText('OBSERVATION_SHOULD_NOT_RENDER');
  await page.screenshot({ path: EVIDENCE('shots/1440-failed.png'), fullPage: true });
  await page.keyboard.press('Escape');

  // 旧 replay：无详细结果，不回退 observation/参数。
  const legacy = await expandRun(page, 't24-run-legacy');
  await legacy.getByTestId('tool-step-t24-legacy-tool').click();
  const legacyDock = page.getByTestId('tool-detail-dock');
  await expect(legacyDock).toContainText('无详细结果');
  await expect(legacyDock).toContainText('不会用模型观察内容补全');
  await expect(legacyDock).not.toContainText('OBSERVATION_SHOULD_NOT_RENDER');
  await expect(legacyDock).not.toContainText('LEGACY_PARAM');
  await page.screenshot({ path: EVIDENCE('shots/1440-legacy.png'), fullPage: true });
  await page.keyboard.press('Escape');

  // 取消工具：FAILED + RUN_CANCELLED → 已停止 + 保留已收到结果。
  const cancelled = await expandRun(page, 't24-run-cancel');
  await cancelled.getByTestId('tool-step-t24-cancel-tool').click();
  const cancelDock = page.getByTestId('tool-detail-dock');
  await expect(cancelDock).toContainText('已停止');
  await expect(cancelDock).toContainText('已收到结果已保留');
  await expect(cancelDock).toContainText('已收到内容');
  await expect(cancelDock).not.toContainText('为什么失败');
  await expect(cancelDock).not.toContainText('检查输入、权限');
  await page.screenshot({ path: EVIDENCE('shots/1440-cancelled.png'), fullPage: true });
  await page.keyboard.press('Escape');

  // 901–1100：400px 停靠列。
  await page.setViewportSize({ width: 1000, height: 900 });
  await page.goto(`/c/${SESSION_ID}`);
  await page.getByText('逐个打开工具详情。').waitFor();
  await expandRun(page, 't24-run-complete');
  await openTool(page, 't24-read');
  const middle = await audit(page, 't24-read');
  expect(middle.dockWidth).toBe(400);
  await page.screenshot({ path: EVIDENCE('shots/1000-read.png'), fullPage: true });
  await page.keyboard.press('Escape');

  // 390：全屏 sheet，无横向溢出，关闭后焦点回触发行。
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/c/${SESSION_ID}`);
  await page.getByText('逐个打开工具详情。').waitFor();
  await expandRun(page, 't24-run-complete');
  await openTool(page, 't24-read');
  const mobile = await audit(page, 't24-read');
  expect(mobile.sheetWidth).toBe(390);
  expect(mobile.overflow).toBeLessThanOrEqual(0);
  expect(mobile.hasObservationText).toBe(false);
  expect(mobile.smallPanelControls).toEqual([]);
  await expect(page.getByRole('dialog')).toHaveAttribute('aria-modal', 'true');
  await page.screenshot({ path: EVIDENCE('shots/390-read.png'), fullPage: true });
  await page.getByRole('button', { name: '关闭工具详情' }).click();
  await expect(page.locator('.wb-tool-detail-sheet')).toHaveCount(0);
  await expect(page.getByTestId('tool-step-t24-read')).toBeFocused();

  // Enter 也能打开；关闭后焦点回触发行。
  await page.getByTestId('tool-step-t24-read').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.wb-tool-detail-sheet')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.wb-tool-detail-sheet')).toHaveCount(0);
  await expect(page.getByTestId('tool-step-t24-read')).toBeFocused();

  await expandRun(page, 't24-run-failed');
  await page.getByTestId('tool-step-t24-failed-tool').click();
  await expect(page.locator('.wb-tool-detail-sheet')).toContainText('为什么失败');
  await page.screenshot({ path: EVIDENCE('shots/390-failed.png'), fullPage: true });

  const report = { desktop, middle, mobile, order };
  await testInfo.attach('t24-audit.json', { body: JSON.stringify(report, null, 2), contentType: 'application/json' });
  fs.writeFileSync(EVIDENCE('audit.json'), JSON.stringify(report, null, 2), 'utf8');
});
