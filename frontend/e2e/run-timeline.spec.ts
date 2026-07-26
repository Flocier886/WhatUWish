import { expect, test } from '@playwright/test';

test('用户可在会话消息流内展开工具活动', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('执行 Agent').selectOption('research-react-agent');
  await page.getByRole('textbox', { name: '消息' }).fill('整理本周课程反馈');
  await page.getByRole('button', { name: '发送消息' }).click();
  const latestToolActivity = page.getByText('已使用 skill_list_directory_tool', { exact: true }).last();
  await expect(latestToolActivity).toBeVisible({ timeout: 8_000 });
  await latestToolActivity.click();
  await expect(page.getByText(/找到 3 份可用输入/).last()).toBeVisible();
  await expect(page.locator('.desktop-detail')).toHaveCount(0);
});
