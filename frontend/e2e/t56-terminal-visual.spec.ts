import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  T56_COMPLETED_SUMMARY,
  T56_CONTINUE_TASK,
  T56_PARTIAL_TEXT,
  T56_SESSION_ID,
  T56_TASK,
  installT56Fixture,
  type T56FixtureOptions,
} from './t56-terminal-fixture';

/**
 * T-56 视觉证据：1440×900 与 390×844 覆盖取消、步数上限、继续、回放。
 * 只截图，不做跨平台像素比对；输出到 docs/evidence/T-20261204-56/visual/<viewport>/。
 */
const evidenceRoot = fileURLToPath(new URL('../../docs/evidence/T-20261204-56/visual', import.meta.url));

function viewportOf(testInfo: TestInfo): { name: string; width: number; height: number } {
  return testInfo.project.name === 'mobile'
    ? { name: '390x844', width: 390, height: 844 }
    : { name: '1440x900', width: 1440, height: 900 };
}

async function capture(page: Page, viewportName: string, state: string, testInfo: TestInfo): Promise<void> {
  const dir = `${evidenceRoot}/${viewportName}`;
  mkdirSync(dir, { recursive: true });
  await testInfo.attach(`${viewportName}-${state}`, {
    body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
    contentType: 'image/png',
  });
  await page.screenshot({ path: `${dir}/${viewportName}-${state}.png`, fullPage: true, animations: 'disabled' });
}

/** 视口截图：用于审核移动端“顶部”和“新 Run”实际首屏，不替代 fullPage 证据。 */
async function captureViewport(page: Page, viewportName: string, state: string, testInfo: TestInfo): Promise<void> {
  const dir = `${evidenceRoot}/${viewportName}`;
  mkdirSync(dir, { recursive: true });
  await testInfo.attach(`${viewportName}-${state}-viewport`, {
    body: await page.screenshot({ animations: 'disabled' }),
    contentType: 'image/png',
  });
  await page.screenshot({ path: `${dir}/${viewportName}-${state}.png`, animations: 'disabled' });
}

async function scrollToTop(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    document.querySelector('.conversation-stream')?.scrollTo(0, 0);
  });
}

async function openWithFixture(page: Page, options: T56FixtureOptions) {
  const state = installT56Fixture(page, options);
  await page.goto('/');
  await expect(page.getByRole('button', { name: /研究分析 Agent/ })).toBeVisible();
  return state;
}

async function send(page: Page, task = T56_TASK) {
  await page.getByRole('textbox', { name: '消息' }).fill(task);
  await page.getByRole('button', { name: '发送消息' }).click();
  await expect(page).toHaveURL(new RegExp(`/c/${T56_SESSION_ID}`));
}

async function stop(page: Page) {
  await expect(page.getByRole('button', { name: '停止运行' })).toBeVisible();
  await page.getByRole('button', { name: '停止运行' }).click();
  await expect(page.getByText(/已停止/)).toBeVisible({ timeout: 5_000 });
}

test.describe('T-56 视觉证据', () => {
  test('取消：运行中 → 已停止', async ({ page }, testInfo) => {
    const viewport = viewportOf(testInfo);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openWithFixture(page, { firstOutcome: 'running' });
    await send(page);
    await expect(page.getByText(T56_PARTIAL_TEXT).first()).toBeVisible();
    await stop(page);
    await capture(page, viewport.name, '01-cancelled', testInfo);
  });

  test('步数上限：失败终态 + 部分结果', async ({ page }, testInfo) => {
    const viewport = viewportOf(testInfo);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openWithFixture(page, { firstOutcome: 'max-steps' });
    await send(page);
    await expect(page.getByRole('alert').filter({ hasText: /步数上限/ })).toBeVisible();
    await expect(page.getByText(/已达到本次运行步数上限/)).toBeVisible();
    await capture(page, viewport.name, '02-max-steps', testInfo);
    await scrollToTop(page);
    await captureViewport(page, viewport.name, '02-max-steps-top', testInfo);
  });

  test('继续：旧失败 Run + 新完成 Run', async ({ page }, testInfo) => {
    const viewport = viewportOf(testInfo);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openWithFixture(page, { firstOutcome: 'max-steps', secondOutcome: 'completed' });
    await send(page);
    await expect(page.getByRole('alert').filter({ hasText: /步数上限/ })).toBeVisible();
    await send(page, T56_CONTINUE_TASK);
    await expect(page.locator('.conversation-run')).toHaveCount(2);
    await expect(page.getByText(T56_COMPLETED_SUMMARY)).toBeVisible();
    await capture(page, viewport.name, '03-continued', testInfo);
    await page.locator('.conversation-run').nth(1).scrollIntoViewIfNeeded();
    await captureViewport(page, viewport.name, '03-continued-new-run', testInfo);
  });

  test('回放：失败 Run 刷新后只读', async ({ page }, testInfo) => {
    const viewport = viewportOf(testInfo);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openWithFixture(page, { firstOutcome: 'failed' });
    await send(page);
    await expect(page.getByRole('alert').filter({ hasText: '运行没有完成' })).toBeVisible();
    await page.reload();
    await expect(page.getByText('回放 · 只读')).toBeVisible();
    await expect(page.getByText('最终回答', { exact: true })).toHaveCount(0);
    await capture(page, viewport.name, '04-failed-replay', testInfo);
  });
});
