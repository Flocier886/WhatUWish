import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ART,
  RUN_EMPTY,
  RUN_FORBIDDEN,
  RUN_TOOLS,
  SESSION_ID,
  installT36Contract,
  openSession,
} from './t36-fixture';

/**
 * T-20261209-36 W3：产物工作台 7 类型 / 8 preview kind、预览/源码、
 * 空/载入/错误/无权限，以及输入文件唯一模态。
 */
test.describe.configure({ timeout: 120_000 });

const host = (page: Page) => page.locator('.wb-inspector-panel');

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** T-40/W1 移除 aria-label 后，终答入口名称 = 文件名 … 在右侧打开（按可见文本顺序）。 */
const artifactEntryName = (name: string) => new RegExp(`${escapeRegExp(name)}[\\s\\S]*在右侧打开`);

const desktopOnly = (testInfo: { project: { name: string } }) => {
  test.skip(testInfo.project.name !== 'desktop', '产物状态矩阵在 desktop project 验收；390 另测。');
};

/** URL 是 host 的单一事实源：用深链打开产物列表/预览，独立验证类型与查看器。 */
async function openArtifacts(page: Page, artifactId?: string) {
  const query = artifactId ? `panel=artifacts&artifactId=${artifactId}` : 'panel=artifacts';
  await page.goto(`/c/${SESSION_ID}?${query}`);
  await expect(host(page)).toHaveCount(1);
  await expect(page.getByRole('tab', { name: /产物/ })).toHaveAttribute('aria-selected', 'true');
}

async function openRow(page: Page, artifactId: string) {
  await host(page).locator(`[data-artifact-row-id="${artifactId}"]`).click();
  await expect(host(page).getByTestId('artifact-viewer-shell')).toBeVisible();
}

test('8 preview kind → 7 类型、文本预览/源码、二进制只预览', async ({ page }, testInfo) => {
  desktopOnly(testInfo);
  installT36Contract(page);
  await openSession(page);

  // 主产物入口进入产物 tab，再打开 Markdown 预览/源码。
  await page.getByRole('button', { name: artifactEntryName('竞品调研报告.md') }).click();
  await expect(host(page)).toHaveCount(1);
  await expect(page.getByTestId('inspector-scrim')).toHaveCount(0);
  expect(await host(page).evaluate((element) => getComputedStyle(element).position)).not.toBe('fixed');
  await expect(page.getByRole('tab', { name: /产物/ })).toHaveAttribute('aria-selected', 'true');
  await expect(host(page).getByTestId('artifact-viewer-shell')).toContainText('竞品调研报告.md');
  await expect(host(page).getByRole('group', { name: '查看方式' })).toBeVisible();
  await host(page).getByRole('button', { name: '源码', exact: true }).click();
  await expect(host(page).getByRole('button', { name: '源码', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(host(page).getByTestId('artifact-viewer-shell')).toContainText('# 竞品调研报告');
  await host(page).getByRole('button', { name: '预览', exact: true }).click();
  await expect(host(page).getByRole('button', { name: '预览', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(host(page).getByTestId('artifact-viewer-shell')).not.toContainText('# 竞品调研报告');

  // 8 个 preview kind 收敛到 7 个展示类型（html-slides → html）。
  await openArtifacts(page);
  const expectedTypes: Array<[string, string]> = [
    [ART.markdown, 'markdown'],
    [ART.html, 'html'],
    [ART.slides, 'html'],
    [ART.image, 'image'],
    [ART.pdf, 'pdf'],
    [ART.docx, 'docx'],
    [ART.sheet, 'spreadsheet'],
    [ART.text, 'text'],
  ];
  for (const [artifactId, type] of expectedTypes) {
    const row = host(page).locator(`[data-artifact-row-id="${artifactId}"]`);
    await expect(row).toBeVisible();
    await expect(row.locator(`[data-artifact-type="${type}"]`)).toHaveCount(1);
  }

  // 文本类均可切源码；源码复用同一内容 API，不是第八个 renderer。
  for (const [artifactId, expected] of [
    [ART.text, '来源清单一'],
    [ART.sheet, '基础版,99'],
    [ART.html, '<!doctype html>'],
    [ART.slides, '竞品演示'],
  ] as Array<[string, string]>) {
    await openArtifacts(page, artifactId);
    await expect(host(page).getByTestId('artifact-viewer-shell')).toBeVisible();
    await host(page).getByRole('button', { name: '源码', exact: true }).click();
    await expect(host(page).getByRole('button', { name: '源码', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(host(page).getByTestId('artifact-viewer-shell')).toContainText(expected);
  }

  // 二进制只预览：无“源码”切换。
  for (const artifactId of [ART.image, ART.pdf, ART.docx]) {
    await openArtifacts(page, artifactId);
    await expect(host(page).getByTestId('artifact-viewer-shell')).toBeVisible();
    await expect(host(page).getByRole('button', { name: '源码', exact: true })).toHaveCount(0);
    await expect(host(page).getByRole('group', { name: '查看方式' })).toHaveCount(0);
  }

  // 预览载入/错误：文本成功，错误产物给出可重试错误。
  await openArtifacts(page, ART.text);
  await expect(host(page).getByTestId('artifact-reader-scroll-root')).toContainText('来源清单');
  await openArtifacts(page, ART.error);
  await expect(host(page).getByRole('alert')).toContainText('预览服务暂时不可用，请稍后重试。');
  await expect(host(page).getByRole('button', { name: '重试' })).toBeVisible();
});

/**
 * T-38 回归（T-36 发现，已修复）：
 * 产物预览页点击“全部产物”后 URL 已去掉 artifactId，但 host 仍停留在同一产物，
 * 用户无法回到列表。期望：回到产物列表并把焦点还给原文件行。
 */
test('P1 “全部产物”应回到产物列表', async ({ page }, testInfo) => {
  desktopOnly(testInfo);
  installT36Contract(page);
  await openSession(page);
  await page.getByRole('button', { name: artifactEntryName('竞品调研报告.md') }).click();
  await expect(host(page)).toHaveCount(1);
  await expect(page.getByTestId('inspector-scrim')).toHaveCount(0);
  expect(await host(page).evaluate((element) => getComputedStyle(element).position)).not.toBe('fixed');
  await host(page).getByRole('button', { name: '全部产物' }).click();
  const evidence = (name: string) => process.env.E2E_T36_EVIDENCE_DIR
    ? `${process.env.E2E_T36_EVIDENCE_DIR}/${name}`
    : fileURLToPath(new URL(`../../docs/evidence/T-20261209-36/${name}`, import.meta.url));
  const snapshot = {
    url: page.url(),
    listCount: await host(page).locator('[aria-label="产物列表"]').count(),
    viewerCount: await host(page).getByTestId('artifact-viewer-shell').count(),
    panelText: (await host(page).innerText()).slice(0, 400),
  };
  mkdirSync(evidence('shots'), { recursive: true });
  await page.screenshot({ path: evidence('shots/p1-artifact-back-to-all.png'), fullPage: true });
  writeFileSync(evidence('p1-artifact-back-to-all.json'), JSON.stringify(snapshot, null, 2), 'utf8');
  await testInfo.attach('p1-artifact-back-to-all.json', { body: JSON.stringify(snapshot, null, 2), contentType: 'application/json' });
  await expect(page).toHaveURL(/panel=artifacts(?!.*artifactId)/);
  await expect(host(page).locator('[aria-label="产物列表"]')).toBeVisible();
});

test('空产物、无权限与预览载入态', async ({ page }, testInfo) => {
  desktopOnly(testInfo);
  const state = installT36Contract(page, { onlyRuns: [RUN_EMPTY], delayPreview: { artifactId: ART.text, ms: 1200 } });
  await page.goto(`/c/${SESSION_ID}`);
  await page.getByText('直接回答，不产生产物。').first().waitFor();
  await page.getByRole('button', { name: '打开检查器' }).click();
  await expect(host(page)).toHaveCount(1);
  await page.getByRole('tab', { name: /产物/ }).click();
  await expect(host(page)).toContainText('这次运行没有产物。');
  await page.keyboard.press('Escape');
  expect(state.runCalls).toBe(0);
});

test('无权限产物', async ({ page }, testInfo) => {
  desktopOnly(testInfo);
  installT36Contract(page, { onlyRuns: [RUN_FORBIDDEN] });
  await page.goto(`/c/${SESSION_ID}`);
  await page.getByText('打开受限产物。').first().waitFor();
  // 当前会话文件卡对不可访问产物降级为“文件信息不可用”；从唯一 host 产物列表打开受限产物验证查看器错误出口。
  await expect(page.getByTestId('terminal-attachment-unavailable')).toContainText('文件信息不可用');
  await page.getByRole('button', { name: '打开检查器' }).click();
  await page.getByRole('tab', { name: /产物/ }).click();
  await expect(host(page)).toHaveCount(1);
  await host(page).locator(`[data-artifact-row-id="${ART.forbidden}"]`).click();
  await expect(host(page)).toContainText('无权限');
  await expect(host(page)).toContainText('当前账号无权查看这个文件');
  await expect(host(page).getByTestId('artifact-viewer-shell')).toBeVisible();
  await expect(host(page).getByTestId('artifact-viewer-shell')).toContainText('受限报告.md');
  await expect(host(page).getByRole('button', { name: '源码', exact: true })).toHaveCount(0);
  await expect(host(page).getByRole('group', { name: '查看方式' })).toHaveCount(0);
  await page.keyboard.press('Escape');
});

test('预览载入态可见（独立 Run）', async ({ page }, testInfo) => {
  desktopOnly(testInfo);
  installT36Contract(page, { onlyRuns: ['t36-run-multi'], delayPreview: { artifactId: ART.multiA, ms: 1200 } });
  await page.goto(`/c/${SESSION_ID}`);
  await page.getByText('交付两个文件，但没有主产物。').first().waitFor();
  // 当前会话文件卡直接以“在右侧打开”进入查看器（无旧的“查看产物 N 个文件”入口）。
  await page.getByRole('button', { name: artifactEntryName('多产物甲.md') }).click();
  await expect(host(page)).toHaveCount(1);
  await expect(host(page).locator('[data-testid="artifact-reader-scroll-root"] [role="status"]')).toContainText('正在加载产物…');
  await expect(host(page).getByTestId('artifact-reader-scroll-root')).toContainText('多产物甲', { timeout: 5000 });
});

test('输入文件仍是唯一模态，不打开 host', async ({ page }, testInfo) => {
  desktopOnly(testInfo);
  installT36Contract(page);
  await openSession(page);

  const input = page.locator(`[data-run-id="${RUN_TOOLS}"]`).getByRole('button', { name: /需求说明\.md/ });
  await input.click();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('需求说明.md');
  await expect(dialog.getByRole('heading', { name: '需求说明', exact: true })).toBeVisible();
  await expect(host(page)).toHaveCount(0);

  // 再次点击只复用同一个文件模态，不叠出产物查看器。
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await input.click();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(host(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
});

test('390：产物列表与源码无横向溢出', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', '390 验收在 mobile project 运行。');
  installT36Contract(page);
  await page.goto(`/c/${SESSION_ID}?panel=artifacts`);
  await expect(host(page)).toHaveCount(1);
  const panelWidth = await host(page).evaluate((element) => element.getBoundingClientRect().width);
  expect(panelWidth).toBe(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  const mobileViewer = host(page).getByTestId('artifact-viewer-shell');
  await host(page).locator(`[data-artifact-row-id="${ART.markdown}"]`).click();
  await expect(mobileViewer).toBeVisible();
  const sourceToggle = host(page).getByRole('button', { name: '源码', exact: true });
  await sourceToggle.click();
  await expect(sourceToggle).toHaveAttribute('aria-pressed', 'true');
  await expect(mobileViewer).toContainText('# 竞品调研报告');
  const sourceOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(sourceOverflow).toBeLessThanOrEqual(0);
});
