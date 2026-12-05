import { expect, test, type Page } from '@playwright/test';

/**
 * T-56 E1–E5 真实层：真实 Java 18093 + 真实前端 15174。
 *
 * 账号只从环境变量读取，不入库：
 *   T56_LOGIN_NAME / T56_PASSWORD（优先）
 *   E2E_LOGIN_NAME / E2E_PASSWORD（兼容旧约定）
 * 变量缺失或 T56_REAL!=1 时显式 skip，handoff 记 BLOCKED。
 *
 * 不用固定延时冒充终态；停止链路以“点击后 5s 内出现已停止”为准。
 * 模型/工具不确定的步骤以注释记录观察到的事实，不把未观察到写成 PASS。
 *
 * 步数预算由服务端唯一决定（D-026），不再通过 UI 设置：
 *   E3/E4/E5 需要后端以 REACTOR_AGENT_REACT_MAX_STEP=1 启动，并设置 T56_SMALL_BUDGET=1；
 *   未满足时显式 BLOCKED，而不是改用户可见控件。
 */
const enabled = process.env.T56_REAL === '1';
const loginName = process.env.T56_LOGIN_NAME ?? process.env.E2E_LOGIN_NAME;
const password = process.env.T56_PASSWORD ?? process.env.E2E_PASSWORD;
const smallBudget = process.env.T56_SMALL_BUDGET === '1';

const STOP_TASK = process.env.T56_STOP_TASK
  ?? '请先调用一个可用工具查看当前工作区，再用两句话总结你看到的内容。';
const MAX_STEPS_TASK = process.env.T56_MAX_STEPS_TASK
  ?? '必须先调用工具，不要直接回答。请调用可用工具查看工作区文件，再给出完整结论。';

const blockedReason = !enabled
  ? 'BLOCKED：T56_REAL!=1，真实层未启用。'
  : !loginName || !password
    ? 'BLOCKED：缺少 T56_LOGIN_NAME/T56_PASSWORD 或 E2E_LOGIN_NAME/E2E_PASSWORD。'
    : '';
const smallBudgetReason = smallBudget
  ? ''
  : 'BLOCKED：后端未以 REACTOR_AGENT_REACT_MAX_STEP=1 启动（T56_SMALL_BUDGET!=1），真实小预算用例跳过。';

test.describe.configure({ mode: 'serial' });

async function login(page: Page): Promise<void> {
  await page.goto('/login');
  await page.locator('input[name="loginName"]').fill(loginName!);
  await page.locator('input[name="password"]').fill(password!);
  await page.locator('button[type="submit"]').click();
  await expect(page).not.toHaveURL(/\/login/);
  await expect(page.getByRole('textbox', { name: '消息' })).toBeVisible();
}

async function send(page: Page, task: string): Promise<void> {
  await page.getByRole('textbox', { name: '消息' }).fill(task);
  await page.getByRole('button', { name: '发送消息' }).click();
  await expect(page).toHaveURL(/\/c\/[^/]+/);
}

/** 收集 POST /runtime-events/run 的请求体，断言默认发送不携带 maxStep。 */
function captureRunBodies(page: Page): Record<string, unknown>[] {
  const bodies: Record<string, unknown>[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'POST' || !request.url().includes('/runtime-events/run')) return;
    try { bodies.push(JSON.parse(request.postData() ?? '{}')); } catch { bodies.push({}); }
  });
  return bodies;
}

/** 等到一次工具步骤或终态；返回是否观察到步骤。 */
async function waitForFirstStepOrTerminal(page: Page, timeout = 45_000): Promise<boolean> {
  const steps = page.locator('ol[aria-label="执行步骤"]');
  // 不使用 [data-testid=final-answer]：该容器在运行中也会渲染，会把“仍在运行”误判成终态。
  const terminal = page.locator('.answer-finalized, .agent-cancelled-status');
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await steps.isVisible().catch(() => false)) return true;
    if (await terminal.first().isVisible().catch(() => false)) return false;
    await page.waitForTimeout(500);
  }
  return false;
}

async function stopAndExpectCancelled(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: '停止运行' })).toBeVisible();
  const clickedAt = Date.now();
  await page.getByRole('button', { name: '停止运行' }).click();
  await expect(page.getByText(/已停止/)).toBeVisible({ timeout: 5_000 });
  expect(Date.now() - clickedAt).toBeLessThanOrEqual(5_000);
}

const stepLimitAlert = (page: Page) => page.getByRole('alert').filter({ hasText: /步数上限/ });
const genericFailureAlert = (page: Page) => page.getByRole('alert').filter({ hasText: '运行没有完成' });

async function produceFailedRun(page: Page): Promise<void> {
  await send(page, MAX_STEPS_TASK);
  await expect(stepLimitAlert(page)).toBeVisible({ timeout: 150_000 });
}

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', '真实层只在 desktop 验收；移动端由视觉证据覆盖');
  test.skip(Boolean(blockedReason), blockedReason);
  test.setTimeout(240_000);
  await login(page);
});

test('E1 真实停止：点击后 5s 内已停止，不出现最终回答', async ({ page }) => {
  const bodies = captureRunBodies(page);
  await send(page, STOP_TASK);
  // 默认发送由服务端决定预算：请求体不得携带 maxStep。
  expect(bodies[0]).not.toHaveProperty('maxStep');
  // 给模型一次工具调用的机会；即使等到超时，也仍在运行态点击停止。
  const sawStep = await waitForFirstStepOrTerminal(page, 60_000);
  await stopAndExpectCancelled(page);

  await expect(page.getByText('最终回答', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '停止运行' })).toHaveCount(0);
  if (sawStep) {
    await expect(page.getByRole('button', { name: /已完成 \d+ 步/ })).toBeVisible();
  } else {
    test.info().annotations.push({ type: 'NOTE', description: '取消前未观察到工具步骤；步骤保留在契约层 E1 验证。' });
  }
});

test('E2 真实取消后刷新：回放只读，不自动重跑', async ({ page }) => {
  let runRequests = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/runtime-events/run')) runRequests += 1;
  });
  await send(page, STOP_TASK);
  await waitForFirstStepOrTerminal(page, 10_000);
  await stopAndExpectCancelled(page);
  const urlAfterRun = page.url();
  const runRequestsBeforeReload = runRequests;
  if (runRequestsBeforeReload !== 1) {
    test.info().annotations.push({
      type: 'NOTE',
      description: `发送阶段观察到 ${runRequestsBeforeReload} 次 POST /run；刷新前已固定，用于判断刷新是否自动重跑。`,
    });
  }

  await page.reload();
  await expect(page).toHaveURL(urlAfterRun);
  await expect(page.getByText('回放 · 只读')).toBeVisible();
  await expect(page.locator('.conversation-run')).toHaveCount(1);
  await expect(page.getByText('最终回答', { exact: true })).toHaveCount(0);
  // 只断言刷新没有新增 /run；发送阶段是否重复提交由 NOTE 记录，不混入“刷新重跑”。
  expect(runRequests).toBe(runRequestsBeforeReload);
});

test('E3 真实步数上限：终态失败并出现可继续文案', async ({ page }) => {
  test.skip(Boolean(smallBudgetReason), smallBudgetReason);
  await send(page, MAX_STEPS_TASK);

  await expect(stepLimitAlert(page)).toBeVisible({ timeout: 150_000 });
  await expect(stepLimitAlert(page)).toContainText(/已达到本次运行步数上限|MAX_STEPS_REACHED/);
  // UI 失败块使用固定文案，不重复预算数字；预算数字由 DB error_message 与摘要步数验证。
  await expect(stepLimitAlert(page)).toContainText(/可接着做|可继续/);
  await expect(page.getByText('最终回答', { exact: true })).toHaveCount(0);
  // 预算 1 时摘要必须与后端 stepNo 同口径，显示“已完成 1 步”。
  await expect(page.getByRole('button', { name: /已完成 1 步/ })).toBeVisible();
});

test('E4 真实上限后“继续”：新 Run 产生，旧 Run 不重复最终答案', async ({ page }) => {
  test.skip(Boolean(smallBudgetReason), smallBudgetReason);
  const bodies = captureRunBodies(page);
  await produceFailedRun(page);
  await expect(page.locator('.conversation-run')).toHaveCount(1);

  await send(page, '继续');
  // “继续”仍是普通发送：预算沿用服务端值，请求体不携带 maxStep。
  expect(bodies).toHaveLength(2);
  expect(bodies[1]).not.toHaveProperty('maxStep');
  await expect(page.locator('.conversation-run')).toHaveCount(2, { timeout: 30_000 });

  // 新 Run 可能完成，也可能再次明确失败；两种都接受，但不允许旧 Run 变成成功。
  const finalAnswer = page.getByText('最终回答', { exact: true });
  const failureAlerts = async () => (await stepLimitAlert(page).count()) + (await genericFailureAlert(page).count());
  await expect.poll(async () => (await finalAnswer.count()) > 0 || (await failureAlerts()) >= 2, {
    timeout: 150_000,
    message: '第二个 Run 未进入明确终态',
  }).toBe(true);
  expect(await finalAnswer.count()).toBeLessThanOrEqual(1);
  expect(await failureAlerts()).toBeGreaterThanOrEqual(1);
});

test('E5 真实失败 Run 回放：不显示成功终态', async ({ page }) => {
  test.skip(Boolean(smallBudgetReason), smallBudgetReason);
  await produceFailedRun(page);
  await page.reload();
  await expect(page.getByText('回放 · 只读')).toBeVisible();
  await expect(page.locator('.conversation-run')).toHaveCount(1);
  await expect(page.getByText('最终回答', { exact: true })).toHaveCount(0);
  await expect(stepLimitAlert(page)).toBeVisible();
  // 回放摘要同样按 stepNo 显示 1 步。
  await expect(page.getByRole('button', { name: /已完成 1 步/ })).toBeVisible();
});
