import { expect, test } from '@playwright/test';

/**
 * 主旅程真实层：真实登录 → 首页发送低成本任务 → 流式结束 → 刷新恢复 → 打开检查器。
 *
 * 账号只从环境变量读取，不入库：
 *   E2E_LOGIN_NAME / E2E_PASSWORD（必填）
 *   E2E_TASK（可选，默认一句低成本任务）
 * 变量缺失时显式 skip 并输出 BLOCKED 原因，handoff 记为 BLOCKED。
 */
const loginName = process.env.E2E_LOGIN_NAME;
const password = process.env.E2E_PASSWORD;
const task = process.env.E2E_TASK ?? '请用一句话介绍你自己，不需要调用任何工具。';

test('真实主旅程：登录 → 发送 → 结束 → 刷新恢复 → 检查器', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', '真实主旅程只在 desktop project 验收；移动端由视觉基线覆盖');
  test.skip(!loginName || !password, 'BLOCKED：缺少 E2E_LOGIN_NAME/E2E_PASSWORD，真实主旅程未执行。');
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
  // 完成态以“最终回答” region 为准；停止态以运行摘要中的“已停止”为准，二者都是当前终态契约。
  const terminal = page.getByRole('region', { name: '最终回答' })
    .or(page.locator('[data-run-summary]').filter({ hasText: '已停止' }));
  await expect(terminal.first()).toBeVisible({ timeout: 150_000 });
  const urlAfterRun = page.url();

  await page.reload();
  await expect(page).toHaveURL(urlAfterRun);
  // 侧栏历史里可能有同名标题；只在当前会话消息区断言任务文本。
  const conversation = page.getByRole('region', { name: '当前会话消息' });
  await expect(conversation.getByText(task, { exact: true }).first()).toBeVisible();
  await expect(page.locator('.conversation-run')).toHaveCount(1);

  await page.getByRole('button', { name: '打开检查器' }).click();
  await expect(page.getByRole('dialog', { name: '运行详情' })).toBeVisible();
});
