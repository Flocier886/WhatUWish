import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import {
  installMainJourneyContract,
  MAIN_ARTIFACT_NAME,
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
const evidence = (name: string) => fileURLToPath(new URL(`../../docs/evidence/T-20261130-07/${name}`, import.meta.url));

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
  await expect(page.getByText('正在核对主旅程的输入、运行状态与产物。')).toBeVisible();
  await expect(page.getByRole('button', { name: '停止运行' })).toBeVisible();
  await expect(page.getByRole('region', { name: '关联产物' })).toContainText(MAIN_ARTIFACT_NAME);
  await page.screenshot({ path: evidence('contract-streaming.png'), fullPage: true });

  await page.getByRole('button', { name: '停止运行' }).click();
  await expect(page.getByText('已停止', { exact: true })).toBeVisible({ timeout: 15_000 });
  expect(state.cancelCalls).toBe(1);
  // 停止后不得再出现流式进度或“发送/停止”二选一的活跃入口。
  await expect(page.getByRole('button', { name: '停止运行' })).toHaveCount(0);
  await expect(page.locator('.agent-live-status')).toHaveCount(0);

  await page.reload();
  await expect(page).toHaveURL(new RegExp(`/c/${MAIN_SESSION_ID}`));
  await expect(page.getByText('已停止', { exact: true })).toBeVisible();
  // 刷新恢复只重建一条 Run，不重复发送。
  await expect(page.locator('.conversation-run')).toHaveCount(1);
  expect(state.runCalls).toBe(1);
  await expect(page.getByRole('region', { name: '关联产物' })).toContainText(MAIN_ARTIFACT_NAME);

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
  await expect(page.getByText('回答已整理完成')).toBeVisible();
  await expect(page.getByText('主旅程已经完成：输入、工具调用与产物均可在同一会话回看。')).toBeVisible();
  await expect(page.getByRole('region', { name: '关联产物' })).toContainText(MAIN_ARTIFACT_NAME);
  await page.getByRole('button', { name: '打开检查器' }).click();
  await expect(page.getByRole('dialog', { name: '运行详情' })).toBeVisible();
  await page.getByRole('dialog', { name: '运行详情' })
    .getByRole('button', { name: '关闭运行详情' }).click();
  await expect(page.getByRole('dialog', { name: '运行详情' })).toHaveCount(0);

  await page.reload();
  await expect(page.locator('.conversation-run')).toHaveCount(1);
  await expect(page.getByText('回答已整理完成')).toBeVisible();
  await expect(page.getByRole('region', { name: '关联产物' })).toContainText(MAIN_ARTIFACT_NAME);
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
