import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ART, SESSION_ID, installT134Contract } from './t134-fixture';

const PHASE = process.env.T404_PHASE ?? 'after';
const evidenceDir = process.env.T404_EVIDENCE_DIR ?? fileURLToPath(new URL(`../../docs/evidence/T-20261218-404`, import.meta.url));
const shot = (name: string) => `${evidenceDir}/W4C-${PHASE}-${name}.png`;

async function openArtifacts(page: Page) {
  await page.goto(`/c/${SESSION_ID}?panel=artifacts`);
  const host = page.locator('.wb-inspector-panel');
  await host.waitFor();
  await expect(host.getByRole('searchbox', { name: '搜索产物名称' })).toBeVisible();
  return host;
}

async function openRow(host: ReturnType<Page['locator']>, id: string) {
  await host.locator(`[data-artifact-row-id="${id}"]`).click();
  const viewer = host.getByTestId('artifact-viewer-shell');
  await viewer.waitFor();
  return viewer;
}

async function backToList(host: ReturnType<Page['locator']>) {
  await host.getByRole('button', { name: '全部产物', exact: true }).click();
  await expect(host.getByRole('searchbox', { name: '搜索产物名称' })).toBeVisible();
}

test.describe.configure({ timeout: 180_000 });

test('desktop evidence', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop only');
  installT134Contract(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  mkdirSync(evidenceDir, { recursive: true });
  const host = await openArtifacts(page);
  await page.waitForTimeout(250);
  const composer = await page.locator('.wb-composer-box').boundingBox();
  const entry = await page.locator('[data-artifact-id]').first().boundingBox();
  expect(Math.abs(composer!.x - entry!.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(composer!.width - entry!.width)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: shot('1440-list') });

  for (const id of [ART.markdown, ART.svg, ART.json, ART.code]) {
    await openRow(host, id);
    await page.waitForTimeout(120);
    await backToList(host);
  }
  await page.waitForTimeout(250);
  await page.screenshot({ path: shot('1440-list-open') });

  const sortTrigger = host.getByRole('combobox', { name: '排序方式' });
  await sortTrigger.click();
  await host.getByRole('option', { name: '按大小' }).click();
  await sortTrigger.click();
  await expect(host.getByRole('option', { name: '按大小' })).toHaveAttribute('aria-selected', 'true');
  await page.screenshot({ path: shot('1440-sort-open') });
  await page.keyboard.press('Escape');

  await host.getByRole('button', { name: /已打开 4 个产物/ }).click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: shot('1440-list-switcher') });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);

  await openRow(host, ART.code);
  await expect(host.getByTestId('artifact-viewer-shell').getByText(/T-134 代码产物/).first()).toBeVisible();
  await page.screenshot({ path: shot('1440-viewer') });
  await host.getByRole('button', { name: /已打开 4 个产物/ }).click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: shot('1440-switcher') });
});

test('mobile evidence', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'mobile only');
  installT134Contract(page);
  mkdirSync(evidenceDir, { recursive: true });
  const host = await openArtifacts(page);
  await page.waitForTimeout(250);
  await page.screenshot({ path: shot('390-list') });

  for (const id of [ART.markdown, ART.svg, ART.json]) {
    await openRow(host, id);
    await page.waitForTimeout(120);
    await backToList(host);
  }
  await page.waitForTimeout(200);
  await page.screenshot({ path: shot('390-list-open') });
  await host.getByRole('button', { name: /已打开 3 个产物/ }).click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: shot('390-list-switcher') });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  await openRow(host, ART.code);
  await expect(host.getByTestId('artifact-viewer-shell').getByText(/T-134 代码产物/).first()).toBeVisible();
  const pane = host.getByTestId('artifact-viewer-shell');
  const back = pane.getByRole('button', { name: '全部产物', exact: true });
  const header = back.locator('xpath=ancestor::header[1]');
  expect((await header.boundingBox())!.height).toBeLessThanOrEqual(54);
  await expect(header.locator('[data-artifact-document-title]')).toBeVisible();
  await expect(header.getByRole('button', { name: /上一个产物/ })).toHaveCount(0);
  await page.screenshot({ path: shot('390-viewer') });
  await host.getByRole('button', { name: /已打开 4 个产物/ }).click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: shot('390-switcher') });
  await page.getByRole('dialog', { name: '已打开的产物' }).getByRole('button', { name: /^研究报告/ }).click();
  await expect(pane.locator('[data-artifact-document-title]')).toHaveText('研究报告.md');
  await back.focus();
  await page.keyboard.press('Enter');
  await expect(host.getByRole('searchbox', { name: '搜索产物名称' })).toBeVisible();
});
