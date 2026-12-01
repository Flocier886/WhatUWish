import { expect, test } from '@playwright/test';

/**
 * 主旅程真实层：真实登录 → 首页发送低成本任务 → 流式结束 → 刷新恢复 → 打开检查器。
 *
 * 账号只从环境变量读取，不入库：
 *   E2E_LOGIN_NAME / E2E_PASSWORD（必填）
 *   E2E_TASK（可选，默认一句低成本任务）
 * 变量缺失时显式 skip，handoff 记为 NOT_RUN。
 */
const loginName = process.env.E2E_LOGIN_NAME;
const password = process.env.E2E_PASSWORD;
const task = process.env.E2E_TASK ?? '请用一句话介绍你自己，不需要调用任何工具。';

test('真实主旅程：登录 → 发送 → 结束 → 刷新恢复 → 检查器', async ({ page }) => {
  test.skip(!loginName || !password, '缺少 E2E_LOGIN_NAME/E2E_PASSWORD，真实主旅程记为 NOT_RUN。');
  test.setTimeout(180_000);

  await page.goto('/login');
  await page.locator('input[name="loginName"]').fill(loginName!);
  await page.locator('input[name="password"]').fill(password!);
  await page.locator('button[type="submit"]').click();
  await expect(page).not.toHaveURL(/\/login/);
  await expect(page.getByRole('textbox', { name: '消息' })).toBeVisible();

  await page.getByRole('textbox', { name: '消息' }).fill(task);
  await page.getByRole('button', { name: '发送消息' }).click();
  await expect(page).toHaveURL(/\/c\/[^/]+/);
  await expect(page.locator('.conversation-run')).toHaveCount(1);

  // 真实模型耗时不可控：等到明确终态（完成或停止），不以固定延时冒充结束。
  await expect(page.locator('.answer-finalized, .agent-cancelled-status').first()).toBeVisible({ timeout: 150_000 });
  const urlAfterRun = page.url();

  await page.reload();
  await expect(page).toHaveURL(urlAfterRun);
  await expect(page.getByText(task, { exact: true })).toBeVisible();
  await expect(page.locator('.conversation-run')).toHaveCount(1);

  await page.getByRole('button', { name: '打开检查器' }).click();
  await expect(page.getByRole('complementary', { name: '检查器' })).toBeVisible();
});
