import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  installMainJourneyContract,
  MAIN_JOURNEY_TASK,
  MAIN_SESSION_ID,
  MAIN_ARTIFACT_NAME,
} from './main-journey-fixture';

/**
 * 主旅程视觉基线（契约层，无真实账号/后端）。
 *
 * - 固定 1440×900 / 390×844 两个视口与固定 fixture 数据；
 * - 截图关闭随机动画（animations: disabled + reducedMotion: reduce）；
 * - 输出到 docs/evidence/T-20261201-21/visual/<viewport>/，文件名包含视口宽度；
 * - 本脚本只生成基线，不做自动像素比对（跨平台字体差异见测试文档 §风险）。
 */
const evidenceRoot = fileURLToPath(new URL('../../docs/evidence/T-20261201-21/visual', import.meta.url));

/** 自动打开与手动点击交叉时只重试一次；不使用固定 sleep。 */
async function ensureInspectorOpen(page: Page) {
  const host = page.locator('.wb-inspector-panel');
  const trigger = page.locator('button[aria-pressed][aria-label*="检查器"]').first();
  await expect(trigger).toBeVisible();
  // 运行中由产品自动打开过程；不要点 trigger（会把刚打开的 host 关掉）。
  const activeRun = await page.getByRole('button', { name: '停止运行' }).isVisible().catch(() => false);
  if (activeRun) {
    await expect(host).toBeVisible();
    return;
  }
  if (await trigger.getAttribute('aria-pressed') !== 'true') await trigger.click();
  if (!(await host.isVisible().catch(() => false))) {
    if (await trigger.getAttribute('aria-pressed') !== 'true') await trigger.click();
  }
  await expect(host).toBeVisible();
}

/** 运行中：唯一 host 产物 tab 是产物入口；断言后关闭，继续原视觉链路。 */
async function expectArtifactInHost(page: Page) {
  await ensureInspectorOpen(page);
  await page.getByRole('tab', { name: /产物/ }).click();
  await expect(page.locator('.wb-inspector-panel [aria-label="产物列表"]')).toContainText(MAIN_ARTIFACT_NAME);
  await page.keyboard.press('Escape');
  await expect(page.locator('.wb-inspector-panel')).toHaveCount(0);
}

async function capture(page: Page, viewportName: string, state: string, testInfo: TestInfo): Promise<void> {
  const dir = `${evidenceRoot}/${viewportName}`;
  mkdirSync(dir, { recursive: true });
  await testInfo.attach(`${viewportName}-${state}`, {
    body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
    contentType: 'image/png',
  });
  await page.screenshot({
    path: `${dir}/${viewportName}-${state}.png`,
    fullPage: true,
    animations: 'disabled',
  });
}

async function runMainJourney(page: Page, viewportName: string, testInfo: TestInfo): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  installMainJourneyContract(page);

  await page.goto('/');
  await expect(page.getByRole('button', { name: /研究分析 Agent/ })).toBeVisible();
  await capture(page, viewportName, '01-home', testInfo);

  await page.getByRole('textbox', { name: '消息' }).fill(MAIN_JOURNEY_TASK);
  await page.getByRole('button', { name: '发送消息' }).click();
  await expect(page).toHaveURL(new RegExp(`/c/${MAIN_SESSION_ID}`));
  // 会话正文与检查器“模型步骤”可能同时出现同一句 LLM 文本；断言限定在会话滚动区，
  // 避免 strict mode 命中检查器里的过程副本。
  await expect(page.getByTestId('conversation-scroll').getByText('正在核对主旅程的输入、运行状态与产物。')).toBeVisible();
  await expectArtifactInHost(page);
  await capture(page, viewportName, '02-streaming', testInfo);

  await page.getByRole('button', { name: '停止运行' }).click();
  await expect(page.getByText(/已停止/)).toBeVisible({ timeout: 15_000 });
  await capture(page, viewportName, '03-stopped', testInfo);

  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if (viewportName === '390x844') {
    // 移动端：过程可能已自动展开；按 aria-expanded 判断，不依赖“展开/收起”文案。
    // 工具行进入唯一 host 的 Sheet（旧“查看写入文件明细”入口已删除）。
    const processToggle = page.locator('[data-run-summary]');
    if (await processToggle.getAttribute('aria-expanded') !== 'true') await processToggle.click();
    await page.getByRole('button', { name: /写入文件.*主旅程验收报告\.md/ }).click();
    await expect(page.getByRole('dialog', { name: '运行详情' })).toBeVisible();
    await capture(page, viewportName, '04-workspace', testInfo);
  } else {
    await page.getByRole('button', { name: '打开检查器' }).click();
    await expect(page.getByRole('dialog', { name: '运行详情' })).toBeVisible();
    await capture(page, viewportName, '04-inspector', testInfo);
  }
}

test('视觉基线 1440×900：主旅程 首页 → 流式 → 停止 → 检查器', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', '1440 基线与 desktop project 绑定');
  await page.setViewportSize({ width: 1440, height: 900 });
  await runMainJourney(page, '1440x900', testInfo);
});

test('视觉基线 390×844：主旅程 首页 → 流式 → 停止 → 检查器', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', '390 基线与 mobile project 绑定');
  await page.setViewportSize({ width: 390, height: 844 });
  await runMainJourney(page, '390x844', testInfo);
});
