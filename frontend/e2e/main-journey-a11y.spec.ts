import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  installMainJourneyContract,
  MAIN_JOURNEY_TASK,
  MAIN_SESSION_ID,
  MAIN_ARTIFACT_NAME,
} from './main-journey-fixture';

/**
 * 主旅程可访问性门（契约层，无真实账号/后端）。
 *
 * - axe-core 版本锁定在 package.json（4.14.1），与本轮证据一致；
 * - 每个状态输出完整 violations 到 docs/evidence/T-20261201-21/axe/；
 * - 只对新增 serious/critical 失败：既有外壳违规登记在 a11y-baseline.json，
 *   数量与位置不允许增加，也不在本脚本内降低规则等级。
 */
const require = createRequire(import.meta.url);
const axePath = require.resolve('axe-core/axe.min.js');
const evidenceDir = fileURLToPath(new URL('../../docs/evidence/T-20261201-21/axe', import.meta.url));
const baselinePath = fileURLToPath(new URL('./a11y-baseline.json', import.meta.url));

const BASELINE: Record<string, string[]> = JSON.parse(readFileSync(baselinePath, 'utf8'));
const SEVERITIES = new Set(['serious', 'critical']);

interface AxeViolation {
  id: string;
  impact: string | null;
  help: string;
  helpUrl: string;
  nodes: Array<{ target: string[]; html: string; failureSummary?: string }>;
}

interface AxeResult {
  violations: AxeViolation[];
}

/**
 * CSS Module 哈希会随构建变化（如 `._active_1bjxx_31`），基线只保留稳定的语义类名。
 */
const normalizeTarget = (target: string): string =>
  target.replace(/_([A-Za-z][A-Za-z0-9-]*)_[a-z0-9]+_\d+/g, '_$1');

/** 基线粒度到 rule + 目标选择器：既有目标可继续存在，新增目标/规则立即失败。 */
const violationKeys = (violations: AxeViolation[]): string[] =>
  violations.flatMap((violation) =>
    violation.nodes.map((node) => `${violation.id}::${normalizeTarget(node.target.join(' '))}`),
  );

async function audit(page: Page, state: string, testInfo: TestInfo): Promise<AxeViolation[]> {
  await page.addScriptTag({ path: axePath });
  const result = await page.evaluate(async () =>
    (window as unknown as {
      axe: { run: (context: Document, options: unknown) => Promise<AxeResult> };
    }).axe.run(document, {
      resultTypes: ['violations'],
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    }),
  );
  const relevant = result.violations.filter((violation) => violation.impact && SEVERITIES.has(violation.impact));

  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(
    `${evidenceDir}/${testInfo.project.name}-${state}.json`,
    JSON.stringify({
      project: testInfo.project.name,
      state,
      url: page.url(),
      axeVersion: '4.14.1',
      seriousOrCritical: relevant.map((violation) => ({
        id: violation.id,
        impact: violation.impact,
        help: violation.help,
        helpUrl: violation.helpUrl,
        targets: violation.nodes.map((node) => node.target),
      })),
      allViolations: result.violations.map((violation) => ({
        id: violation.id,
        impact: violation.impact,
        help: violation.help,
        targets: violation.nodes.map((node) => node.target),
      })),
    }, null, 2),
    'utf8',
  );
  return relevant;
}

/**
 * 检查器有 180ms 的 `wb-slide-in` 入场动画（opacity 0 → 1）。
 * Playwright 在 opacity: 0 时也可能判定 visible；若立即审计，axe 的
 * color-contrast 会对半透明中间态像素采样，误报 dd / 按钮对比度。
 * 等 `.wb-inspector-panel` 计算透明度稳定到 1 后再审计；不使用固定 sleep。
 */
async function waitForInspectorSettled(page: Page): Promise<void> {
  await expect(page.locator('.wb-inspector-panel')).toHaveCSS('opacity', '1');
}

function assertNoNewViolations(state: string, violations: AxeViolation[]) {
  const allowed = new Set(BASELINE[state] ?? []);
  const added = violationKeys(violations)
    .filter((key) => !allowed.has(key))
    .sort();
  expect(added, `${state} 新增 serious/critical 违规（已登记基线 ${allowed.size} 条）`).toEqual([]);
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 终答入口 accessible name 由可见文本组成：文件名 … 在右侧打开。 */
const terminalArtifactEntry = (page: Page) =>
  page.getByRole('button', { name: new RegExp(`${escapeRegExp(MAIN_ARTIFACT_NAME)}[\\s\\S]*在右侧打开`) });

/** 自动打开与手动点击交叉时只重试一次；不使用固定 sleep。 */
async function ensureInspectorOpen(page: Page) {
  const host = page.locator('.wb-inspector-panel');
  const trigger = page.locator('button[aria-pressed][aria-label*="检查器"]').first();
  await expect(trigger).toBeVisible();
  // 运行中由产品自动打开过程；不要点 trigger（会把刚打开的 host 关掉）。
  const activeRun = await page.getByRole('button', { name: '停止运行' }).isVisible().catch(() => false);
  if (activeRun) {
    await expect(host).toBeVisible();
    return host;
  }
  if (await trigger.getAttribute('aria-pressed') !== 'true') {
    await trigger.click();
    // 点击后等待 aria-pressed/面板状态落定；不要在 React 提交前再次检查并二次点击，
    // 否则第二次点击可能命中已打开态而执行 closeInspector，把刚打开的检查器关掉。
    await expect(trigger).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(host).toBeVisible();
  return host;
}

async function closeInspector(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.locator('.wb-inspector-panel')).toHaveCount(0);
}

/** 运行中：从唯一 host 产物 tab 进入列表，断言后关闭继续原链路。 */
async function expectArtifactInHost(page: Page) {
  await ensureInspectorOpen(page);
  await page.getByRole('tab', { name: /产物/ }).click();
  await expect(page.locator('.wb-inspector-panel [aria-label="产物列表"]')).toContainText(MAIN_ARTIFACT_NAME);
  await closeInspector(page);
}

test.describe('主旅程 a11y（契约层）', () => {
  test('首页 → 流式 → 停止 → 检查器：serious/critical 不新增', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'a11y 基线在 desktop 1440×900 采集；移动端由视觉脚本覆盖');
    installMainJourneyContract(page);

    await page.goto('/');
    await expect(page.getByRole('button', { name: /研究分析 Agent/ })).toBeVisible();
    assertNoNewViolations('home', await audit(page, 'home', testInfo));

    await page.getByRole('textbox', { name: '消息' }).fill(MAIN_JOURNEY_TASK);
    await page.getByRole('button', { name: '发送消息' }).click();
    await expect(page).toHaveURL(new RegExp(`/c/${MAIN_SESSION_ID}`));
    // 会话正文与检查器“模型步骤”可能同时出现同一句 LLM 文本；断言限定在会话滚动区，
    // 避免 strict mode 命中检查器里的过程副本。
    await expect(page.getByTestId('conversation-scroll').getByText('正在核对主旅程的输入、运行状态与产物。')).toBeVisible();
    await expectArtifactInHost(page);
    assertNoNewViolations('streaming', await audit(page, 'streaming', testInfo));

    await page.getByRole('button', { name: '停止运行' }).click();
    await expect(page.getByText(/已停止/)).toBeVisible({ timeout: 15_000 });
    assertNoNewViolations('stopped', await audit(page, 'stopped', testInfo));

    await ensureInspectorOpen(page);
    await waitForInspectorSettled(page);
    assertNoNewViolations('inspector', await audit(page, 'inspector', testInfo));
  });

  test('完成态 → 刷新恢复 → 检查器：serious/critical 不新增', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'a11y 基线在 desktop 1440×900 采集；移动端由视觉脚本覆盖');
    installMainJourneyContract(page, { terminalOn: 'completed' });

    await page.goto('/');
    await expect(page.getByRole('button', { name: /研究分析 Agent/ })).toBeVisible();
    await page.getByRole('textbox', { name: '消息' }).fill(MAIN_JOURNEY_TASK);
    await page.getByRole('button', { name: '发送消息' }).click();
    await expect(page.getByTestId('final-answer')).toBeVisible();
    assertNoNewViolations('completed', await audit(page, 'completed', testInfo));

    await page.reload();
    await expect(page.locator('.conversation-run')).toHaveCount(1);
    await expect(page.getByTestId('final-answer')).toBeVisible();
    await expect(terminalArtifactEntry(page)).toBeVisible();
    await terminalArtifactEntry(page).click();
    await expect(page.getByRole('dialog', { name: '运行详情' })).toBeVisible();
    await expect(page.getByTestId('artifact-viewer-shell')).toContainText(MAIN_ARTIFACT_NAME);
    await closeInspector(page);
    assertNoNewViolations('replay', await audit(page, 'replay', testInfo));

    await ensureInspectorOpen(page);
    await waitForInspectorSettled(page);
    assertNoNewViolations('replay-inspector', await audit(page, 'replay-inspector', testInfo));
  });
});
