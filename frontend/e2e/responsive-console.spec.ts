import { expect, test } from '@playwright/test';
import { installDemoRuntimeFixture } from './demo-runtime-fixture';

test.beforeEach(async ({ page }) => { await installDemoRuntimeFixture(page); });

test('桌面与移动端会话工作区没有横向溢出并可打开会话导航', async ({ page }, testInfo) => {
  await page.goto('/');
  expect(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth)).toBe(true);
  if (testInfo.project.name === 'mobile') {
    await page.getByRole('button', { name: '打开会话导航' }).click();
    await expect(page.getByRole('dialog', { name: '会话导航' })).toBeVisible();
    await page.getByRole('button', { name: '关闭会话导航', exact: true }).click();
  } else {
    // A-v2 固定 264px 左导航，不再提供收起/展开；桌面端直接验证导航与阅读区同时可用。
    await expect(page.getByRole('navigation', { name: '会话列表' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: '消息' })).toBeVisible();
  }
  await page.screenshot({ path: testInfo.outputPath(`${testInfo.project.name}-session-workspace.png`), fullPage: true });
});
