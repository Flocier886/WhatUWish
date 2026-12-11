import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import {
  installMainJourneyContract,
  MAIN_ARTIFACT_NAME,
  MAIN_ARTIFACT_PREVIEW_TEXT,
  MAIN_JOURNEY_TASK,
  MAIN_SESSION_ID,
} from './main-journey-fixture';

/**
 * 主旅程契约层（默认运行，不需要账号/后端）。
 *
 * 覆盖：新建对话不产生空会话；首页发送 → /c/:id → 流式 → 停止 → “已停止”
 * → 刷新恢复 → 产物；完成路径 → 刷新恢复 → 检查器；发送失败保留草稿。
 * 仅 desktop project 运行：窄屏主旅程需要在真实设备矩阵下单独验收。
 */
const desktopOnly = (testInfo: { project: { name: string } }, why: string) => {
  test.skip(testInfo.project.name !== 'desktop', why);
};

/** 证据截图落仓库 docs/evidence，随 Wave 收口一起审核。 */
const evidence = (name: string) => fileURLToPath(new URL(`../../docs/evidence/T-20261211-110/w3/${name}`, import.meta.url));

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * 终答文件入口：T-33/T-34 后主对话只保留一行类型化入口。
 * T-40/W1 移除了 aria-label，accessible name 由可见文本按 DOM 顺序组成：
 * `<文件名> · <类型/大小> · 在右侧打开`。
 */
const terminalArtifactEntry = (page: Page) =>
  page.getByRole('button', { name: new RegExp(`${escapeRegExp(MAIN_ARTIFACT_NAME)}[\\s\\S]*在右侧打开`) });

/**
 * 自动打开与手动点击会交叉：先按 aria-pressed 判断，点击后若 host 仍不可见，
 * 说明点击落到了刚被自动打开的 trigger（反而关闭），只重试一次。
 * 不使用固定 sleep。
 */
async function ensureInspectorOpen(page: Page) {
  const host = page.locator('.wb-inspector-panel');
  const trigger = page.locator('button[aria-pressed][aria-label*="检查器"]').first();
  await expect(trigger).toBeVisible();
  // 运行中由产品自动打开过程；此时不要点 trigger（会把刚打开的 host 关掉），
  // 直接等待 host 出现。非运行态才手动打开。
  const activeRun = await page.getByRole('button', { name: '停止运行' }).isVisible().catch(() => false);
  if (activeRun) {
    await expect(host).toBeVisible();
    return host;
  }
  if (await trigger.getAttribute('aria-pressed') !== 'true') await trigger.click();
  if (!(await host.isVisible().catch(() => false))) {
    if (await trigger.getAttribute('aria-pressed') !== 'true') await trigger.click();
  }
  await expect(host).toBeVisible();
  return host;
}

/** 运行中/停止后：产物从唯一 host 的产物 tab 进入。 */
async function expectArtifactInHost(page: Page) {
  await ensureInspectorOpen(page);
  await page.getByRole('tab', { name: /产物/ }).click();
  await expect(page.getByRole('tab', { name: /产物/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.wb-inspector-panel [aria-label="产物列表"]')).toContainText(MAIN_ARTIFACT_NAME);
  await page.keyboard.press('Escape');
  await expect(page.locator('.wb-inspector-panel')).toHaveCount(0);
}

test('新建对话回到首页，且不创建服务端空会话', async ({ page }, testInfo) => {
  desktopOnly(testInfo, '栏位重建入口只在 desktop project 验收');
  const state = installMainJourneyContract(page);
  await page.goto('/');
  await expect(page.getByRole('button', { name: /研究分析 Agent/ })).toBeVisible();

  await page.getByRole('button', { name: '新建对话' }).first().click();
  await expect(page).toHaveURL(/\/$/);
  expect(state.createSessionCalls).toBe(0);

  // 旧 /new 入口也必须回到首页输入区，不能借道签发文件会话。
  await page.goto('/new');
  await expect(page).toHaveURL(/\/$/);
  expect(state.createSessionCalls).toBe(0);
  await expect(page.getByRole('textbox', { name: '消息' })).toBeVisible();
});

test('首页发送 → /c/:id → 流式 → 停止 → 已停止 → 刷新恢复 → 产物', async ({ page }, testInfo) => {
  desktopOnly(testInfo, '主旅程停止链路只在 desktop project 验收');
  const state = installMainJourneyContract(page);
  await page.goto('/');
  await expect(page.getByRole('button', { name: /研究分析 Agent/ })).toBeVisible();

  await page.getByRole('textbox', { name: '消息' }).fill(MAIN_JOURNEY_TASK);
  await page.getByRole('button', { name: '发送消息' }).click();

  await expect(page).toHaveURL(new RegExp(`/c/${MAIN_SESSION_ID}`));
  expect(state.createSessionCalls).toBe(1);
  expect(state.runCalls).toBe(1);
  // 会话正文与检查器“模型步骤”可能同时出现同一句 LLM 文本；断言限定在会话滚动区，
  // 避免 strict mode 命中检查器里的过程副本。
  await expect(page.getByTestId('conversation-scroll').getByText('正在核对主旅程的输入、运行状态与产物。')).toBeVisible();
  await expect(page.getByRole('button', { name: '停止运行' })).toBeVisible();
  // 运行中产物入口是唯一 host 的产物 tab；主对话不再渲染旧内联产物 region。
  await expectArtifactInHost(page);
  await page.screenshot({ path: evidence('contract-streaming.png'), fullPage: true });

  await page.getByRole('button', { name: '停止运行' }).click();
  await expect(page.getByText(/已停止/)).toBeVisible({ timeout: 15_000 });
  expect(state.cancelCalls).toBe(1);
  // 停止后不得再出现流式进度或“发送/停止”二选一的活跃入口。
  await expect(page.getByRole('button', { name: '停止运行' })).toHaveCount(0);
  await expect(page.locator('.agent-live-status')).toHaveCount(0);

  await page.reload();
  await expect(page).toHaveURL(new RegExp(`/c/${MAIN_SESSION_ID}`));
  await expect(page.getByText(/已停止/)).toBeVisible();
  // 刷新恢复只重建一条 Run，不重复发送。
  await expect(page.locator('.conversation-run')).toHaveCount(1);
  expect(state.runCalls).toBe(1);
  // 停止后的终答文件入口仍可回到同一产物。
  await expect(terminalArtifactEntry(page)).toBeVisible();
  await terminalArtifactEntry(page).click();
  await expect(page.getByRole('dialog', { name: '运行详情' })).toBeVisible();
  await expect(page.getByRole('tab', { name: /产物/ })).toHaveAttribute('aria-selected', 'true');
  // 预览必须进入 READY 并渲染真实内容；404/不可用分支不得被当成通过。
  await expect(page.getByTestId('artifact-reader-scroll-root')).toContainText(MAIN_ARTIFACT_PREVIEW_TEXT);
  await expect(page.getByTestId('artifact-viewer-shell')).not.toContainText('这个文件不存在或已被删除');
  await expect(page.getByTestId('artifact-viewer-shell')).toContainText(MAIN_ARTIFACT_NAME);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: '运行详情' })).toHaveCount(0);

  await page.getByRole('button', { name: '打开检查器' }).click();
  await expect(page.getByRole('dialog', { name: '运行详情' })).toBeVisible();
  await page.screenshot({ path: evidence('contract-cancelled-refresh-inspector.png'), fullPage: true });
});

test('流式结束路径：完成后刷新恢复，产物与检查器仍在', async ({ page }, testInfo) => {
  desktopOnly(testInfo, '完成路径只在 desktop project 验收');
  const state = installMainJourneyContract(page, { terminalOn: 'completed' });
  await page.goto('/');
  await expect(page.getByRole('button', { name: /研究分析 Agent/ })).toBeVisible();

  await page.getByRole('textbox', { name: '消息' }).fill(MAIN_JOURNEY_TASK);
  await page.getByRole('button', { name: '发送消息' }).click();

  await expect(page).toHaveURL(new RegExp(`/c/${MAIN_SESSION_ID}`));
  await expect(page.getByTestId('final-answer')).toBeVisible();
  // 同一段终答摘要也会出现在检查器的“模型步骤”里，断言限定终答容器。
  await expect(page.getByTestId('final-answer')).toContainText('主旅程已经完成：输入、工具调用与产物均可在同一会话回看。');
  // 单产物终答入口：直接打开唯一 host 的产物 tab 与查看器。
  await expect(terminalArtifactEntry(page)).toBeVisible();
  await terminalArtifactEntry(page).click();
  await expect(page.getByRole('dialog', { name: '运行详情' })).toBeVisible();
  await expect(page.getByRole('tab', { name: /产物/ })).toHaveAttribute('aria-selected', 'true');
  // 预览必须进入 READY 并渲染真实内容；404/不可用分支不得被当成通过。
  await expect(page.getByTestId('artifact-reader-scroll-root')).toContainText(MAIN_ARTIFACT_PREVIEW_TEXT);
  await expect(page.getByTestId('artifact-viewer-shell')).not.toContainText('这个文件不存在或已被删除');
  await expect(page.getByTestId('artifact-viewer-shell')).toContainText(MAIN_ARTIFACT_NAME);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: '运行详情' })).toHaveCount(0);
  await page.getByRole('button', { name: '打开检查器' }).click();
  await expect(page.getByRole('dialog', { name: '运行详情' })).toBeVisible();
  await page.getByRole('dialog', { name: '运行详情' })
    .getByRole('button', { name: '关闭运行详情' }).click();
  await expect(page.getByRole('dialog', { name: '运行详情' })).toHaveCount(0);

  await page.reload();
  await expect(page.locator('.conversation-run')).toHaveCount(1);
  await expect(page.getByTestId('final-answer')).toBeVisible();
  await expect(terminalArtifactEntry(page)).toBeVisible();
  await page.getByRole('button', { name: '打开检查器' }).click();
  await expect(page.getByRole('dialog', { name: '运行详情' })).toBeVisible();
  await page.screenshot({ path: evidence('contract-completed-refresh-inspector.png'), fullPage: true });
  expect(state.runCalls).toBe(1);
});

test('发送接口失败时保留草稿与可读错误，不伪造成功', async ({ page }, testInfo) => {
  desktopOnly(testInfo, '错误态只在 desktop project 验收');
  const state = installMainJourneyContract(page, { failRun: true });
  await page.goto('/');
  await expect(page.getByRole('button', { name: /研究分析 Agent/ })).toBeVisible();

  await page.getByRole('textbox', { name: '消息' }).fill(MAIN_JOURNEY_TASK);
  await page.getByRole('button', { name: '发送消息' }).click();

  await expect(page.getByRole('alert').filter({ hasText: '发送失败，消息和附件已保留，请重试。' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: '消息' })).toHaveValue(MAIN_JOURNEY_TASK);
  await expect(page).toHaveURL(/\/$/);
  expect(state.runCalls).toBe(1);
  await expect(page.locator('.conversation-run')).toHaveCount(0);
});
