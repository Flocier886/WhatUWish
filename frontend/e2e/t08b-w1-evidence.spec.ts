import { expect, test, type Page, type Route } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/**
 * T-08b W1 evidence: rich Markdown / tool card / inspector first screen.
 *
 * 说明：目标回放 Run `ecc7bdb4-...` 不在本机任何 schema（已用 Run 前缀检索），
 * 因此这里使用契约回放夹具（事件字段与 Runtime Event v1 一致）做视觉与计算样式证据；
 * 精确 Run 的截图在 handoff 标记 BLOCKED。运行中的真实停止失败另见 handoff。
 */

const API_ORIGIN = process.env.E2E_API_ORIGIN ?? 'http://127.0.0.1:8091';
const SESSION_ID = 't08b-session';
const RUN_ID = 't08b-run';
const REQUEST_ID = 't08b-request';
const AGENT_ID = 't08b-agent';
const EVIDENCE = (name: string) => fileURLToPath(new URL(`../../docs/evidence/T-20261205-08/t08b-w1/${name}`, import.meta.url));

const MARKDOWN = `# 课程反馈复盘

## 结论

本周期反馈集中在**节奏、作业反馈与案例关联度**三个方面。

### 优先行动

1. 将高密度模块拆分为两次课。
2. 建立 48 小时作业反馈承诺。
3. 每周加入一个真实案例复盘。

> 数据来自 48 条匿名课程反馈。

---

### 代码与表格

行内示例：\`ratio = 19 / 48\`。

\`\`\`ts
const ratio = 19 / 48;
console.log(ratio.toFixed(2));
\`\`\`

| 主题 | 提及次数 | 优先 |
| --- | ---: | --- |
| 节奏偏快 | 19 | 高 |
| 作业反馈延迟 | 12 | 高 |
| 案例关联度 | 9 | 中 |

#### 备注

表格在窄屏只做局部横向滚动，不挤压正文。`;

function event(sequence: number, eventType: string, payload: Record<string, unknown>) {
  return {
    schemaVersion: 'v1',
    eventId: `t08b-event-${sequence}`,
    sequence,
    eventType,
    occurredAt: `2026-12-07T09:00:${String(sequence).padStart(2, '0')}Z`,
    sessionId: SESSION_ID,
    runId: RUN_ID,
    requestId: REQUEST_ID,
    agentId: AGENT_ID,
    payload,
  };
}

function events() {
  return [
    event(1, 'RUN_STARTED', { status: 'RUNNING', task: '汇总课程反馈并给出行动建议。' }),
    event(2, 'LLM_RESPONSE', {
      llmInvocationId: 't08b-llm-1', stepNo: 1, toolCallCount: 1, scene: 'react_tool_ask',
      text: '我会先查看工作区目录，再统计反馈主题。',
    }),
    event(3, 'TOOL_STARTED', {
      toolInvocationId: 't08b-tool-1', toolName: 'workspace_list', status: 'RUNNING', stepNo: 1,
      argumentsSummary: '查看目录：feedback',
    }),
    event(4, 'TOOL_RESULT', {
      toolInvocationId: 't08b-tool-1', toolName: 'workspace_list', status: 'SUCCEEDED', stepNo: 1,
      argumentsSummary: '查看目录：feedback', resultSummary: '列出 feedback（3 项）', observation: 'raw observation',
    }),
    event(5, 'LLM_RESPONSE', {
      llmInvocationId: 't08b-llm-2', stepNo: 2, toolCallCount: 1, scene: 'react_tool_ask',
      text: '接下来统计三类主题的出现次数。',
    }),
    event(6, 'TOOL_STARTED', {
      toolInvocationId: 't08b-tool-2', toolName: 'workspace_grep', status: 'RUNNING', stepNo: 2,
      argumentsSummary: '搜索内容：节奏、作业反馈、案例关联度',
    }),
    event(7, 'TOOL_RESULT', {
      toolInvocationId: 't08b-tool-2', toolName: 'workspace_grep', status: 'SUCCEEDED', stepNo: 2,
      argumentsSummary: '搜索内容：节奏、作业反馈、案例关联度', resultSummary: '匹配 19 处：feedback.csv',
      observation: 'raw observation',
    }),
    event(8, 'ARTIFACT_CREATED', {
      artifactId: 't08b-artifact', reference: 'artifact:t08b-report', name: '课程反馈复盘.md',
      artifactType: 'report', mimeType: 'text/markdown', size: 2048, visibility: 'VISIBLE',
      accessState: 'AVAILABLE', previewSupported: true, downloadSupported: true,
      preview: { kind: 'markdown', schemaVersion: 'v1' }, sourceToolInvocationId: 't08b-tool-2',
    }),
    event(9, 'LLM_RESPONSE', {
      llmInvocationId: 't08b-llm-final', stepNo: 3, toolCallCount: 0, scene: 'summary', text: MARKDOWN,
    }),
    event(10, 'RUN_COMPLETED', { status: 'COMPLETED', summary: MARKDOWN, artifactIds: ['t08b-artifact'], artifactSelection: 'explicit' }),
  ];
}

function replay() {
  return {
    runId: RUN_ID, sessionId: SESSION_ID, requestId: REQUEST_ID, agentId: AGENT_ID,
    task: '汇总课程反馈并给出行动建议。', status: 'COMPLETED',
    startedAt: '2026-12-07T09:00:01Z', finishedAt: '2026-12-07T09:00:09Z',
    summary: MARKDOWN, historical: true, events: events(),
  };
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
      return json({ accessToken: 't08b-token', expiresIn: 3600, account: { userId: 't08b-user', loginName: 't08b', nickname: 'T08b', role: 'USER' } });
    }
    if (path.endsWith('/runtime-events/agents')) return json([{ agentId: AGENT_ID, displayName: '研究分析 Agent', available: true }]);
    if (path.endsWith('/runtime-events/sessions') && method === 'GET') {
      return json([{ sessionId: SESSION_ID, title: 'T-08b 证据会话', updatedAt: '2026-12-07T09:00:09Z', runCount: 1 }]);
    }
    if (/\/runtime-events\/sessions\/[^/]+$/.test(path) && method === 'GET') {
      return json({ session: { sessionId: SESSION_ID, title: 'T-08b 证据会话', updatedAt: '2026-12-07T09:00:09Z', runCount: 1 }, replays: [replay()] });
    }
    if (/\/runtime-events\/runs\/[^/]+$/.test(path) && method === 'GET') return json(replay());
    if (path.endsWith('/browser/status')) return json({ connected: false });
    if (path.endsWith('/agent-browser/status')) return json({ exists: false });
    return route.fulfill({ status: 404, headers, body: '' });
  });
}

async function styleAudit(page: Page) {
  return page.evaluate(() => {
    const answer = document.querySelector('[data-testid="final-answer"]');
    const body = answer?.querySelector('p');
    const h2 = answer?.querySelector('h2');
    const th = answer?.querySelector('th');
    const td = answer?.querySelector('td');
    const table = answer?.querySelector('table');
    const tableRegion = table?.parentElement;
    const blockquote = answer?.querySelector('blockquote');
    const code = answer?.querySelector('pre code');
    const px = (value: string | null | undefined) => Number.parseFloat(value ?? '0') || 0;
    return {
      answerFound: Boolean(answer),
      bodyFontSize: body ? getComputedStyle(body).fontSize : null,
      h2FontSize: h2 ? getComputedStyle(h2).fontSize : null,
      h2FontWeight: h2 ? getComputedStyle(h2).fontWeight : null,
      h2MarginTop: h2 ? getComputedStyle(h2).marginTop : null,
      tableBorderWidth: td ? getComputedStyle(td).borderBottomWidth : null,
      thBorderWidth: th ? getComputedStyle(th).borderBottomWidth : null,
      thBackground: th ? getComputedStyle(th).backgroundColor : null,
      tdPadding: td ? getComputedStyle(td).padding : null,
      tableOverflowX: tableRegion ? getComputedStyle(tableRegion).overflowX : null,
      tableScrollWidth: tableRegion?.scrollWidth ?? null,
      tableClientWidth: tableRegion?.clientWidth ?? null,
      blockquoteBorder: blockquote ? getComputedStyle(blockquote).borderLeftWidth : null,
      codeBackground: code ? getComputedStyle(code).backgroundColor : null,
      bodyFont: px(body ? getComputedStyle(body).fontSize : null),
      h2Font: px(h2 ? getComputedStyle(h2).fontSize : null),
      widths: {
        viewport: window.innerWidth,
        docClient: document.documentElement.clientWidth,
        docScroll: document.documentElement.scrollWidth,
        scroll: document.querySelector('.conversation-scroll')?.clientWidth ?? null,
        scrollScroll: document.querySelector('.conversation-scroll')?.scrollWidth ?? null,
        stream: document.querySelector('.conversation-stream')?.clientWidth ?? null,
        agent: document.querySelector('.agent-message-content')?.clientWidth ?? null,
        answer: answer?.clientWidth ?? null,
        tableRegion: tableRegion?.clientWidth ?? null,
        codeBlock: answer?.querySelector('pre')?.parentElement?.clientWidth ?? null,
      },
    };
  });
}

test('T-08b 富 Markdown、工具卡与详情首屏证据', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', '只为 desktop project 生成 1440 证据；390 在用例内切换视口。');
  install(page);
  await page.goto(`/c/${SESSION_ID}`);
  await expect(page.getByTestId('final-answer')).toBeVisible();
  await expect(page.getByTestId('final-answer')).toContainText('优先行动');

  const desktop = await styleAudit(page);
  await page.screenshot({ path: EVIDENCE('desktop-1440-final.png'), fullPage: true });
  await page.getByTestId('final-answer').screenshot({ path: EVIDENCE('desktop-1440-final-answer.png') });
  await expect(page.getByRole('region', { name: '关联产物' })).toContainText('课程反馈复盘.md');
  await page.getByRole('region', { name: '关联产物' }).screenshot({ path: EVIDENCE('desktop-1440-artifact.png') });
  expect(desktop.answerFound).toBe(true);
  expect(desktop.h2Font).toBeGreaterThan(desktop.bodyFont);
  expect(Number.parseFloat(desktop.h2FontWeight ?? '0')).toBeGreaterThanOrEqual(600);
  expect(Number.parseFloat(desktop.tableBorderWidth ?? '0')).toBeGreaterThan(0);
  expect(Number.parseFloat(desktop.thBorderWidth ?? '0')).toBeGreaterThan(0);
  expect(desktop.tableOverflowX).toBe('auto');
  expect(Number.parseFloat(desktop.blockquoteBorder ?? '0')).toBeGreaterThan(0);

  // 过程默认折叠；展开后工具卡显示目标/结果，整卡可点进入右侧详情。
  await page.getByRole('button', { name: '展开运行过程' }).click();
  await expect(page.getByTestId('tool-step-t08b-tool-1')).toBeVisible();
  await page.screenshot({ path: EVIDENCE('desktop-1440-process.png'), fullPage: true });
  await page.getByTestId('tool-step-t08b-tool-1').click();
  await expect(page.getByText('执行动作')).toBeVisible();
  const detailText = await page.locator('[class*="detailBody"]').first().textContent();
  const order = ['执行动作', '这一步的目的', '输入摘要', '结果摘要', '状态 / 耗时 / 步骤'];
  let cursor = -1;
  for (const label of order) {
    const next = detailText?.indexOf(label) ?? -1;
    expect(next).toBeGreaterThan(cursor);
    cursor = next;
  }
  await expect(page.locator('summary:visible', { hasText: '技术详情' }).first()).toBeVisible();
  await page.screenshot({ path: EVIDENCE('desktop-1440-inspector.png'), fullPage: true });

  // 390：表格只局部滚动，页面不产生横向溢出。
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/c/${SESSION_ID}`);
  await expect(page.getByTestId('final-answer')).toBeVisible();
  const mobile = await styleAudit(page);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await page.screenshot({ path: EVIDENCE('mobile-390-final.png'), fullPage: true });
  await page.getByTestId('final-answer').screenshot({ path: EVIDENCE('mobile-390-final-answer.png') });
  expect(mobile.tableOverflowX).toBe('auto');
  expect(overflow).toBeLessThanOrEqual(0);
  expect(mobile.widths.answer).toBeLessThanOrEqual(mobile.widths.agent + 1);
  expect(mobile.widths.tableRegion).toBeLessThanOrEqual(mobile.widths.stream + 1);
  expect(Number(mobile.tableScrollWidth)).toBeGreaterThan(Number(mobile.tableClientWidth));

  const report = { desktop, mobile, horizontalOverflow: overflow, exactRunEcc7bdb4: 'BLOCKED_NOT_IN_LOCAL_DB' };
  await testInfo.attach('t08b-style-audit.json', { body: JSON.stringify(report, null, 2), contentType: 'application/json' });
  await import('node:fs').then((fs) => fs.writeFileSync(EVIDENCE('style-audit.json'), JSON.stringify(report, null, 2), 'utf8'));
});
