import { expect, test, type Page } from '@playwright/test';

/** 默认拦截 8091；本地隔离取证时可用 E2E_API_ORIGIN 指向独立前端使用的 API 基址。 */
const API_ORIGIN = process.env.E2E_API_ORIGIN ?? 'http://127.0.0.1:8091';

const sessionId = 'session-demo-001';
const runId = 'run-workbench-fixture';
const requestId = 'request-workbench-fixture';
const agentId = 'research-react-agent';
const occurredAt = '2026-08-16T10:00:00.000Z';

const event = (sequence: number, eventType: string, payload: Record<string, unknown>) => ({
  schemaVersion: 'v1', eventId: `fixture-event-${sequence}`, sequence, eventType,
  occurredAt, sessionId, runId, requestId, agentId, payload,
});

const events = [
  event(1, 'RUN_STARTED', { status: 'RUNNING', task: '验证运行工作台与 Artifact Reader' }),
  event(2, 'TOOL_STARTED', { toolInvocationId: 'tool-ordinary', toolName: 'skill_read_tool', status: 'RUNNING', association: 'PERSISTED', argumentsSummary: 'path=/workspace/input.md' }),
  event(3, 'TOOL_RESULT', { toolInvocationId: 'tool-ordinary', toolName: 'skill_read_tool', status: 'SUCCEEDED', association: 'PERSISTED', argumentsSummary: 'path=/workspace/input.md', observation: '已读取公开输入摘要。' }),
  event(4, 'TOOL_STARTED', { toolInvocationId: 'tool-grep', toolName: 'skill_grep_tool', status: 'RUNNING', association: 'PERSISTED', argumentsSummary: '搜索对象存储配置' }),
  event(5, 'TOOL_RESULT', { toolInvocationId: 'tool-grep', toolName: 'skill_grep_tool', status: 'SUCCEEDED', association: 'PERSISTED', argumentsSummary: '搜索对象存储配置', observation: '定位到对象存储适配器配置。' }),
  event(6, 'TOOL_STARTED', { toolInvocationId: 'tool-rich', toolName: 'deep_search_tool', status: 'RUNNING', association: 'PERSISTED', argumentsSummary: '研究对象存储文件服务' }),
  { ...event(7, 'TOOL_PROGRESS', { runtimeEventId: 'fixture-event-7', toolInvocationId: 'tool-rich', toolName: 'deep_search_tool', stage: 'search_completed', status: 'completed', message: '搜索完成', presentationKind: 'deep_search.search_results.v1', presentationSchemaVersion: '1', presentationData: { sources: [{ title: 'MinIO 文档', domain: 'min.io', url: 'https://min.io/docs/minio/linux/index.html', snippet: 'MinIO 对象存储公开文档', rawBody: 'must-not-render' }] } }), eventId: 'fixture-event-7' },
  { ...event(8, 'TOOL_PROGRESS', { runtimeEventId: 'fixture-event-8', toolInvocationId: 'tool-rich', toolName: 'deep_search_tool', stage: 'evidence_summary', status: 'completed', message: '证据已核验', presentationKind: 'deep_search.evidence_summary.v1', presentationSchemaVersion: '1', presentationData: { evidenceCount: 2, evidence: [{ claim: '对象存储可替换', verification: 'verified', title: 'MinIO 文档', url: 'https://min.io/docs/minio/linux/index.html', quotePreview: 'S3 compatible object storage', rawBody: 'must-not-render' }] } }), eventId: 'fixture-event-8' },
  { ...event(9, 'TOOL_PROGRESS', { runtimeEventId: 'fixture-event-9', toolInvocationId: 'tool-rich', toolName: 'deep_search_tool', stage: 'research_completed', status: 'completed', message: '研究完成', presentationKind: 'deep_search.completed.v1', presentationSchemaVersion: '1', presentationData: { summary: '对象存储接口可替换，但仍需验证迁移与权限边界。', researchOutcome: 'evidence_limited', stopReason: 'coverage_incomplete', evidenceCount: 2, limitations: ['迁移回滚策略尚未由当前证据覆盖'] } }), eventId: 'fixture-event-9' },
  event(10, 'TOOL_RESULT', { toolInvocationId: 'tool-rich', toolName: 'deep_search_tool', status: 'PARTIAL_SUCCESS', association: 'PERSISTED', observation: '研究完成，保留两条经过核验的公开证据。', artifactIds: ['artifact-workbench'] }),
  event(11, 'ARTIFACT_CREATED', { artifactId: 'artifact-workbench', reference: 'artifact:workbench-report', name: '产品级 Artifact 阅读验收报告.md', artifactType: 'report', mimeType: 'text/markdown', size: 4096, summary: '用于工作台与长文阅读验收的稳定报告。', visibility: 'VISIBLE', sourceToolInvocationId: 'tool-rich', sourceStage: 'deep_search_tool', accessState: 'AVAILABLE', previewSupported: true, downloadSupported: true, preview: { kind: 'markdown', schemaVersion: 'v1' } }),
  event(12, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '稳定 Fixture 运行已经完成。', artifactIds: ['artifact-workbench'], artifactSelection: 'explicit' }),
];

const run = {
  runId, sessionId, requestId, agentId,
  task: '验证运行工作台与 Artifact Reader',
  status: 'COMPLETED',
  historical: true,
  startedAt: occurredAt,
  finishedAt: '2026-08-16T10:00:26.000Z',
  // 检查器最终结论必须与主对话使用同一套清洗：内部路径不得出现。
  summary: '研究完成，两份文件均存放于 outputs/ 目录。',
  events,
};

const complexMarkdown = `# 产品级 Artifact 阅读验收：一个足够长、能够验证移动端换行行为的标题

这是正文，包含 **强调**、[外链](https://example.com) 和 \`inline code\`。

## 嵌套清单

1. 第一项
   - 子项 A
   - 子项 B
2. 第二项

> 引用内容用于验证排版。

## 代码

\`\`\`typescript
export const longValue = 'reader-local-scroll-only-reader-local-scroll-only';
\`\`\`

## 宽表格

| 能力 | 状态 | 很长的说明字段 |
| --- | --- | --- |
| Preview | READY | 宽内容必须只在表格区域局部横向滚动 |

![远程图片](https://example.com/image.png)
`;

async function installFixture(page: Page): Promise<void> {
  // 独立前端连真实 API 时会先刷新登录态；用稳定夹具避免依赖真实账号。
  await page.route(`${API_ORIGIN}/api/auth/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204 });
    if (pathname === '/api/auth/refresh') return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        code: '0000',
        data: {
          accessToken: 'e2e-workbench-access-token',
          expiresIn: 3600,
          account: { userId: 'e2e-workbench-user', loginName: 'e2e-workbench-account', nickname: '工作台夹具用户', role: 'USER' },
        },
      }),
    });
    return route.fulfill({ status: 404, body: '' });
  });
  await page.route(`${API_ORIGIN}/api/v1/**`, async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const json = (data: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ code: '0000', data }) });
    if (path.endsWith('/runtime-events/agents')) return json([{ agentId, displayName: '研究分析 Agent', runtimeKind: 'REACT', available: true }]);
    if (path.endsWith('/runtime-events/sessions')) return json([{ sessionId, title: '工作台稳定验收', updatedAt: occurredAt, runCount: 1 }]);
    if (path.endsWith('/browser/status')) return json({ connected: false });
    if (path.endsWith('/agent-browser/status')) return json({ exists: false });
    if (path.endsWith('/desktop-controls')) return json([]);
    if (path.endsWith(`/conversation-files/sessions/${sessionId}/files`)) return json([{
      fileId: 'file-workbench', sessionId, name: 'input.md', mimeType: 'text/markdown', size: 32,
      status: 'READY', createdAt: occurredAt, preview: { kind: 'markdown', schemaVersion: 'v1' }, downloadSupported: true,
    }]);
    if (path.endsWith(`/runtime-events/sessions/${sessionId}`)) return json({
      session: { sessionId, title: '工作台稳定验收', updatedAt: occurredAt, runCount: 1 },
      replays: [run],
      hasMore: false,
    });
    if (path.endsWith(`/runtime-events/runs/${runId}`)) return json(run);
    if (path.endsWith('/artifact-workbench/preview')) return route.fulfill({ status: 200, contentType: 'text/markdown', body: complexMarkdown });
    if (path.endsWith('/artifact-workbench/download')) return route.fulfill({ status: 200, contentType: 'text/markdown', headers: { 'Content-Disposition': 'attachment; filename="workbench-report.md"' }, body: complexMarkdown });
    return route.fulfill({ status: 404, body: '' });
  });
}

test.beforeEach(async ({ page }) => { await installFixture(page); });

test('运行深链以只读检查器展示概览、过程、产物、文件和图文 Reader', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop');
  const consoleErrors: string[] = [];
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });

  await page.goto(`/c/${sessionId}/runs/${runId}`);
  const dialog = page.getByRole('dialog', { name: '运行详情' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('正在回放历史运行 · 不会重新执行任务')).toBeVisible();
  await expect(page.locator('.wb-composer')).toHaveCount(0);
  await expect(dialog.locator('[aria-label="运行概览"]')).toContainText('验证运行工作台与 Artifact Reader');
  await expect(dialog.getByText('研究分析 Agent')).toBeVisible();
  await expect(dialog).not.toContainText('outputs/');
  await expect(dialog).not.toContainText(agentId);

  const overviewTab = dialog.getByRole('tab', { name: /概览/ });
  await overviewTab.focus();
  await page.keyboard.press('ArrowRight');
  await expect(dialog.getByRole('tab', { name: /过程/ })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('End');
  await expect(dialog.getByRole('tab', { name: /文件/ })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Home');
  await expect(overviewTab).toHaveAttribute('aria-selected', 'true');

  await dialog.getByRole('tab', { name: /过程/ }).click();
  const stages = dialog.getByRole('navigation', { name: '研究阶段' });
  await expect(stages).toBeVisible();
  await expect(stages.getByRole('button')).toHaveCount(3);
  await expect(dialog.getByRole('region', { name: '研究概览' })).toBeVisible();
  await stages.getByRole('button', { name: /搜索完成/ }).click();
  await expect(dialog.getByRole('link', { name: '打开来源 MinIO 文档' }).first())
    .toHaveAttribute('href', 'https://min.io/docs/minio/linux/index.html');
  await expect(dialog.getByText('must-not-render')).toHaveCount(0);

  await dialog.getByRole('tab', { name: /产物/ }).click();
  await expect(dialog.getByRole('button', { name: /产品级 Artifact 阅读验收报告\.md/ }).first()).toBeVisible();
  const expand = dialog.getByRole('button', { name: '放大阅读 产品级 Artifact 阅读验收报告.md' });
  await expand.click();
  const reader = page.getByRole('dialog', { name: '产品级 Artifact 阅读验收报告.md' });
  await expect(reader).toBeVisible();
  await expect(reader.getByRole('heading', { level: 1, name: /产品级 Artifact 阅读验收/ })).toBeVisible();
  // 桌面 Reader 默认展开目录；窄屏才有“打开文档目录”按钮。
  const tocButton = reader.getByRole('button', { name: '打开文档目录' });
  if (await tocButton.count() > 0) await tocButton.click();
  await expect(reader.getByRole('navigation', { name: '文档目录' })).toBeVisible();
  await expect(reader.getByRole('region', { name: '可横向滚动的表格' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(reader).toHaveCount(0);
  await expect(expand).toBeFocused();
  await expect(dialog).toBeVisible();

  await dialog.getByRole('tab', { name: /文件/ }).click();
  await expect(dialog.getByRole('list', { name: '会话文件' })).toBeVisible();
  await expect(dialog.getByText('input.md')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: '打开检查器' })).toBeFocused();
  await expect(page.locator('.wb-composer')).toBeVisible();
  expect(consoleErrors).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('desktop-run-deeplink.png'), fullPage: true });
});

test('320px 运行深链单列无横向溢出，Esc 关闭后焦点回到打开检查器', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile');
  await page.setViewportSize({ width: 320, height: 760 });
  await page.goto(`/c/${sessionId}/runs/${runId}`);
  const dialog = page.getByRole('dialog', { name: '运行详情' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('正在回放历史运行 · 不会重新执行任务')).toBeVisible();
  await expect(page.locator('.wb-composer')).toHaveCount(0);

  await dialog.getByRole('tab', { name: /过程/ }).click();
  await expect(dialog.getByRole('navigation', { name: '研究阶段' })).toBeVisible();
  await dialog.getByRole('tab', { name: /文件/ }).click();
  await expect(dialog.getByText('input.md')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('mobile-320-run-deeplink.png'), fullPage: true });

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: '打开检查器' })).toBeFocused();
  await expect(page.locator('.wb-composer')).toBeVisible();
});
