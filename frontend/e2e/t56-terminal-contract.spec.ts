import { expect, test } from '@playwright/test';
import { deriveRunTimeline } from '../src/domain/runtime/run-timeline';
import type { RunSummary, RuntimeEvent } from '../src/domain/runtime/types';
import {
  T56_ARTIFACT_NAME,
  T56_CANCELLED_MESSAGE,
  T56_COMPLETED_SUMMARY,
  T56_CONTINUE_TASK,
  T56_MAX_STEPS_GENERIC_MESSAGE,
  T56_MAX_STEPS_MESSAGE,
  T56_PARTIAL_TEXT,
  T56_SESSION_ID,
  T56_TASK,
  buildT56Run,
  cancelT56Run,
  installT56Fixture,
  replayOf,
  type T56FixtureOptions,
} from './t56-terminal-fixture';

/**
 * T-56 E1–E6 契约层：不依赖 Java/Python 与真实账号。
 *
 * 夹具按 Runtime Event v1 写：
 * - 失败/步数上限是 RUN_FAILED + errorCode，不是 RUN_COMPLETED；
 * - 部分结果来自 LLM_RESPONSE，不造独立 payload 字段；
 * - 失败/取消回放不伪造成功 summary。
 */
const desktopOnly = (testInfo: { project: { name: string } }) => {
  test.skip(testInfo.project.name !== 'desktop', 'E1–E6 契约语义在 desktop 验收；移动端由视觉脚本覆盖');
};

const payloadOf = (event: Record<string, unknown>) => event.payload as Record<string, unknown>;

async function startRun(page: import('@playwright/test').Page, task = T56_TASK) {
  await expect(page.getByRole('button', { name: /研究分析 Agent/ })).toBeVisible();
  await page.getByRole('textbox', { name: '消息' }).fill(task);
  await page.getByRole('button', { name: '发送消息' }).click();
}

async function installAndOpen(
  page: import('@playwright/test').Page,
  options: T56FixtureOptions = {},
) {
  const state = installT56Fixture(page, options);
  await page.goto('/');
  await expect(page.getByRole('button', { name: /研究分析 Agent/ })).toBeVisible();
  return state;
}

test('E1 运行中停止：5s 内已停止，无最终回答，步骤与部分结果保留', async ({ page }, testInfo) => {
  desktopOnly(testInfo);
  const state = await installAndOpen(page, { firstOutcome: 'running' });
  await startRun(page);
  await expect(page).toHaveURL(new RegExp(`/c/${T56_SESSION_ID}`));
  await expect(page.getByText(T56_PARTIAL_TEXT).first()).toBeVisible();
  await expect(page.getByRole('button', { name: '停止运行' })).toBeVisible();

  const clickedAt = Date.now();
  await page.getByRole('button', { name: '停止运行' }).click();
  await expect(page.getByText(/已停止/)).toBeVisible({ timeout: 5_000 });
  expect(Date.now() - clickedAt).toBeLessThanOrEqual(5_000);

  expect(state.cancelCalls).toBe(1);
  expect(state.cancelRequests).toEqual([state.runs[0].runId]);
  await expect(page.getByText('最终回答', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: '目前的结果 · 已保留' })).toContainText(T56_PARTIAL_TEXT);
  await expect(page.getByRole('button', { name: /已完成 1 步/ })).toBeVisible();
  await expect(page.getByRole('button', { name: '停止运行' })).toHaveCount(0);
  await expect(page.locator('.agent-live-status')).toHaveCount(0);
});

test('E2 取消后刷新：恢复取消态，回放只读，不自动重跑', async ({ page }, testInfo) => {
  desktopOnly(testInfo);
  const state = await installAndOpen(page, { firstOutcome: 'running' });
  await startRun(page);
  await page.getByRole('button', { name: '停止运行' }).click();
  await expect(page.getByText(/已停止/)).toBeVisible({ timeout: 5_000 });

  await page.reload();
  await expect(page).toHaveURL(new RegExp(`/c/${T56_SESSION_ID}`));
  await expect(page.getByText(/已停止/)).toBeVisible();
  await expect(page.getByText('回放 · 只读')).toBeVisible();
  await expect(page.locator('.conversation-run')).toHaveCount(1);
  await expect(page.getByText('最终回答', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: '目前的结果 · 已保留' })).toContainText(T56_PARTIAL_TEXT);
  expect(state.runCalls).toBe(1);
  expect(state.cancelCalls).toBe(1);
});

test('E3 达到步数上限：终态失败，出现可继续文案，部分结果保留', async ({ page }, testInfo) => {
  desktopOnly(testInfo);
  await installAndOpen(page, { firstOutcome: 'max-steps' });
  await startRun(page);

  const alert = page.getByRole('alert').filter({ hasText: /步数上限/ });
  await expect(alert).toBeVisible();
  await expect(alert).toContainText('已达到本次运行步数上限');
  await expect(alert).toContainText(/发送“继续”可接着做/);
  await expect(page.getByText('最终回答', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/已停止/)).toHaveCount(0);
  await expect(page.getByRole('region', { name: '目前的结果 · 已保留' })).toContainText(T56_PARTIAL_TEXT);
  await expect(page.getByRole('button', { name: /已完成 1 步/ })).toBeVisible();
});

/**
 * W1-2 回归门：即使后端 errorMessage 是通用文案，只要 errorCode=MAX_STEPS_REACHED，
 * 前端仍必须给出“步数上限 + 可继续”分支，不能依赖错误文案碰巧包含“继续”。
 * 当前 ConversationStream 只渲染 terminal.summary，测试按预期失败；转 W1。
 */
test('W1-2 通用 errorMessage + MAX_STEPS_REACHED 仍出现可继续分支', async ({ page }, testInfo) => {
  desktopOnly(testInfo);
  await installAndOpen(page, {
    firstOutcome: 'max-steps',
    maxStepErrorMessage: T56_MAX_STEPS_GENERIC_MESSAGE,
  });
  await startRun(page);
  // 夹具显式传入不含“继续/步数上限”的通用 errorMessage；分支必须由 errorCode 决定。
  const alert = page.getByRole('alert').filter({ hasText: /步数上限/ });
  await expect(alert).toBeVisible();
  await expect(alert).toContainText('已达到本次运行步数上限');
  await expect(alert).toContainText(/发送“继续”可接着做/);
});

test('E4 上限后发送“继续”：新 Run 产生，旧 Run 不重复最终答案', async ({ page }, testInfo) => {
  desktopOnly(testInfo);
  const state = await installAndOpen(page, { firstOutcome: 'max-steps', secondOutcome: 'completed' });
  await startRun(page);
  const stepLimitAlert = page.getByRole('alert').filter({ hasText: /步数上限/ });
  await expect(stepLimitAlert).toBeVisible();
  await expect(page.getByRole('textbox', { name: '消息' })).toBeEnabled();

  await startRun(page, T56_CONTINUE_TASK);
  await expect(page.locator('.conversation-run')).toHaveCount(2);
  expect(state.runCalls).toBe(2);
  await expect(page.getByText(T56_COMPLETED_SUMMARY)).toBeVisible();
  await expect(page.getByText('最终回答', { exact: true })).toHaveCount(1);
  // 旧 Run 的失败终态仍在，不被新 Run 的成功回答覆盖。
  await expect(stepLimitAlert).toBeVisible();
  await expect(page.getByText(T56_CONTINUE_TASK, { exact: true })).toBeVisible();
});

test('E5 失败 Run 回放：不显示成功终态，产物入口不伪造', async ({ page }, testInfo) => {
  desktopOnly(testInfo);
  await installAndOpen(page, { firstOutcome: 'failed' });
  await startRun(page);
  await expect(page.getByRole('alert').filter({ hasText: '运行没有完成' })).toBeVisible();

  await page.reload();
  await expect(page.locator('.conversation-run')).toHaveCount(1);
  await expect(page.getByText('回放 · 只读')).toBeVisible();
  await expect(page.getByText('最终回答', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('alert').filter({ hasText: '运行没有完成' })).toBeVisible();
  await expect(page.getByText(T56_ARTIFACT_NAME)).toHaveCount(0);
  await expect(page.getByRole('region', { name: '关联产物' })).toHaveCount(0);
});

test('E5 取消 Run 回放：保留取消态与部分结果，不变成完成', async ({ page }, testInfo) => {
  desktopOnly(testInfo);
  await installAndOpen(page, { firstOutcome: 'running' });
  await startRun(page);
  await page.getByRole('button', { name: '停止运行' }).click();
  await expect(page.getByText(/已停止/)).toBeVisible({ timeout: 5_000 });

  await page.reload();
  await expect(page.getByText(/已停止/)).toBeVisible();
  await expect(page.getByText('回放 · 只读')).toBeVisible();
  await expect(page.getByText('最终回答', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: '目前的结果 · 已保留' })).toContainText(T56_PARTIAL_TEXT);
  // 取消前真实产生的产物可以显示，但必须具备显式 ARTIFACT_CREATED 来源。
  await expect(page.getByText(T56_ARTIFACT_NAME).first()).toBeVisible();
});

test('E6 契约夹具包含 errorCode / CANCELLED / 部分结果 / 失败回放字段', async () => {
  const failed = buildT56Run('failed');
  const maxSteps = buildT56Run('max-steps');
  const cancelled = buildT56Run('completed');
  cancelT56Run(cancelled);

  const failedTerminal = failed.events.at(-1)!;
  expect(failedTerminal.eventType).toBe('RUN_FAILED');
  expect(payloadOf(failedTerminal)).toMatchObject({ status: 'FAILED', errorCode: 'TOOL_TIMEOUT' });

  const maxStepsTerminal = maxSteps.events.at(-1)!;
  expect(maxStepsTerminal.eventType).toBe('RUN_FAILED');
  expect(payloadOf(maxStepsTerminal)).toMatchObject({
    status: 'FAILED',
    errorCode: 'MAX_STEPS_REACHED',
    errorMessage: T56_MAX_STEPS_MESSAGE,
  });
  // 失败终态不携带成功 summary；部分结果必须来自 LLM_RESPONSE。
  expect(payloadOf(maxStepsTerminal)).not.toHaveProperty('summary');
  expect(maxSteps.events.some((event) => event.eventType === 'LLM_RESPONSE'
    && payloadOf(event).text === T56_PARTIAL_TEXT)).toBe(true);

  const cancelledTerminal = cancelled.events.at(-1)!;
  expect(cancelledTerminal.eventType).toBe('RUN_CANCELLED');
  expect(payloadOf(cancelledTerminal)).toMatchObject({ status: 'CANCELLED', message: T56_CANCELLED_MESSAGE });

  const failedReplay = replayOf(maxSteps);
  expect(failedReplay).toMatchObject({ status: 'FAILED', errorCode: 'MAX_STEPS_REACHED' });
  expect(failedReplay.errorMessage).toContain('可接着做');
  expect(failedReplay.summary).toBeUndefined();
  expect(replayOf(cancelled)).toMatchObject({ status: 'CANCELLED' });
  expect(replayOf(cancelled).summary).toBeUndefined();
});

/**
 * W1-1 回归门：前端终态投影必须保留 RUN_FAILED.errorCode。
 * 当前 `run-timeline.ts` 只返回 status/summary/artifactIds，测试按预期失败；
 * 保留失败断言，转 W1 返工，不降级为通用文案。
 */
test('W1-1 终态投影保留 RUN_FAILED.errorCode', async ({}, testInfo) => {
  desktopOnly(testInfo);
  const fixtureRun = buildT56Run('max-steps');
  const run: RunSummary = {
    runId: fixtureRun.runId,
    requestId: fixtureRun.requestId,
    sessionId: fixtureRun.sessionId,
    agentId: fixtureRun.agentId,
    task: fixtureRun.task,
    status: 'FAILED',
    startedAt: new Date(fixtureRun.startedMs).toISOString(),
    finishedAt: fixtureRun.finishedAt,
  };
  const terminal = deriveRunTimeline(fixtureRun.events as unknown as RuntimeEvent[], run).terminal as
    | (NonNullable<ReturnType<typeof deriveRunTimeline>['terminal']> & { errorCode?: string })
    | null;
  expect(terminal?.errorCode).toBe('MAX_STEPS_REACHED');
});
