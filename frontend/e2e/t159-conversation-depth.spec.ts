import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  installT159Contract,
  T159_SESSION_ID,
  T159_TASK,
  t159Event,
  type T159Event,
} from './t159-fixture';

/**
 * T-20261213-159 对话深度契约层 E2E。
 *
 * 覆盖 T-156（TOOL_ARGS_DELTA 草稿行、脱敏、展开/检查器、STARTED 收敛、
 * 乱序/重复、解析失败、刷新无幽灵草稿）与 T-158（durationMs、步骤、收起摘要、
 * 回放无动画、缺失不伪造），以及 1440/390 无横向溢出与 axe serious/critical=0。
 *
 * live 用例以 `RUN_WAITING_USER_INPUT` 作为 SSE 结束帧：它是终态（连接正常关闭），
 * 但 reducer 只对 COMPLETED/FAILED/CANCELLED 清理参数草稿，因此草稿仍可断言。
 */
const require = createRequire(import.meta.url);
const axePath = require.resolve('axe-core/axe.min.js');
const EVIDENCE_DIR = fileURLToPath(new URL('../../docs/evidence/T-20261213-159/', import.meta.url));
const SHOTS_DIR = `${EVIDENCE_DIR}shots`;
mkdirSync(SHOTS_DIR, { recursive: true });

const DRAFT_CALL_ID = 't159-call-draft';
const DRAFT_LLM_ID = 't159-llm-draft';
const STARTED_TOOL_ID = 't159-tool-started';
const OUT_OF_ORDER_CALL_ID = 't159-call-ordered';
const INVALID_CALL_ID = 't159-call-invalid';
const REASONING_LLM_ID = 't159-llm-reasoning';
const NO_DURATION_LLM_ID = 't159-llm-no-duration';
const REPLAY_LLM_ID = 't159-llm-replay';

const MASKED_STORAGE = 's3://private-bucket/secret-key';
const MASKED_TOKEN = 'supersecrettoken123456';
const MASKED_ARGS_CHUNK_1 = '{"path":"outputs/report.md","storageKey":"s3://private-bucket/secret-key",';
const MASKED_ARGS_CHUNK_2 = '"authorization":"Bearer supersecrettoken123456"}';

const REASONING_TEXT = [
  '# 分析',
  '',
  '先读取 **输入文件** 并核对其中的约束。',
  '',
  '- 第一项',
  '- 第二项',
  '',
  '最后一条是纯文本总结，没有格式标记。',
].join('\n');

function liveEvents(events: T159Event[]): T159Event[] {
  return [t159Event(1, 'RUN_STARTED', { status: 'RUNNING', task: T159_TASK }), ...events];
}

function delta(sequence: number, chunkIndex: number, argumentsDelta: string, toolCallId = DRAFT_CALL_ID): T159Event {
  return t159Event(sequence, 'TOOL_ARGS_DELTA', {
    llmInvocationId: DRAFT_LLM_ID,
    stepNo: 1,
    toolCallId,
    toolName: 'workspace_write',
    argumentsDelta,
    chunkIndex,
  });
}

function waiting(sequence: number): T159Event {
  return t159Event(sequence, 'RUN_WAITING_USER_INPUT', { status: 'WAITING_USER_INPUT' });
}

function started(sequence: number): T159Event {
  return t159Event(sequence, 'TOOL_STARTED', {
    toolInvocationId: STARTED_TOOL_ID,
    // 必须与参数草稿的 toolCallId 一致，否则 STARTED 无法收敛该草稿。
    toolCallId: DRAFT_CALL_ID,
    parentLlmInvocationId: DRAFT_LLM_ID,
    stepNo: 1,
    toolName: 'workspace_write',
    status: 'RUNNING',
    association: 'PERSISTED',
    argumentsSummary: '{"path":"outputs/report.md"}',
  });
}

async function sendTask(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('button', { name: /研究分析 Agent/ })).toBeVisible();
  await page.getByRole('textbox', { name: '消息' }).fill(T159_TASK);
  await page.getByRole('button', { name: '发送消息' }).click();
  await expect(page).toHaveURL(new RegExp(`/c/${T159_SESSION_ID}`));
}

function runArticle(page: Page): Locator {
  return page.locator('article.conversation-run').first();
}

function processList(page: Page): Locator {
  return runArticle(page).locator('ol[aria-label="执行步骤"]');
}

async function expandRunProcess(page: Page): Promise<void> {
  const summary = runArticle(page).locator('[data-run-summary]');
  await expect(summary).toBeVisible();
  if (await summary.getAttribute('aria-expanded') !== 'true') await summary.click();
  await expect(processList(page)).toBeVisible();
}

interface AxeViolation {
  id: string;
  impact: string | null;
  help: string;
  nodes: Array<{ target: string[] }>;
}

async function audit(
  page: Page,
  scope: Locator | undefined,
  state: string,
  testInfo: TestInfo,
): Promise<AxeViolation[]> {
  await page.addScriptTag({ path: axePath });
  const result = scope
    ? await scope.evaluate(async (element) => {
      const axe = (window as unknown as {
        axe: { run: (context: Element, options: unknown) => Promise<{ violations: AxeViolation[] }> };
      }).axe;
      return axe.run(element, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
        resultTypes: ['violations'],
      });
    })
    : await page.evaluate(async () => {
      const axe = (window as unknown as {
        axe: { run: (context: Document, options: unknown) => Promise<{ violations: AxeViolation[] }> };
      }).axe;
      return axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
        resultTypes: ['violations'],
      });
    });
  const serious = result.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical');
  writeFileSync(`${EVIDENCE_DIR}axe-${testInfo.project.name}-${state}.json`, JSON.stringify({
    project: testInfo.project.name,
    state,
    scope: scope ? 'conversation-run.or.inspector' : 'document',
    url: page.url(),
    seriousOrCritical: serious.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      help: violation.help,
      targets: violation.nodes.map((node) => node.target),
    })),
    allViolations: result.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      targets: violation.nodes.map((node) => node.target),
    })),
  }, null, 2), 'utf8');
  return serious;
}

async function expectNoOverflow(
  page: Page,
  state: string,
  testInfo: TestInfo,
  containers: Array<{ name: string; locator: Locator }>,
): Promise<void> {
  const pageOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const measured: Array<{ name: string; overflow: number }> = [];
  for (const container of containers) {
    measured.push({
      name: container.name,
      overflow: await container.locator.evaluate((element) => element.scrollWidth - element.clientWidth),
    });
  }
  writeFileSync(`${EVIDENCE_DIR}overflow-${testInfo.project.name}-${state}.json`, JSON.stringify({
    project: testInfo.project.name,
    state,
    viewport: page.viewportSize(),
    pageOverflow,
    containers: measured,
  }, null, 2), 'utf8');
  expect(pageOverflow, `${state} 页面横向溢出`).toBeLessThanOrEqual(1);
  measured.forEach((item) => {
    expect(item.overflow, `${state} ${item.name} 横向溢出`).toBeLessThanOrEqual(1);
  });
}

async function shot(page: Page, name: string, testInfo: TestInfo): Promise<void> {
  await page.screenshot({ path: `${SHOTS_DIR}/${testInfo.project.name}-${name}.png`, fullPage: true });
}

test.describe.configure({ timeout: 120_000 });

test('T-156 草稿行：累计参数、脱敏、展开与检查器入口', async ({ page }, testInfo) => {
  installT159Contract(page, {
    liveEvents: liveEvents([
      delta(2, 1, MASKED_ARGS_CHUNK_1),
      delta(3, 2, MASKED_ARGS_CHUNK_2),
      waiting(4),
    ]),
  });

  await sendTask(page);
  const row = page.getByTestId(`tool-args-draft-${DRAFT_CALL_ID}`);
  await expect(row).toBeVisible();
  await expect(row).toContainText('准备调用 workspace_write');
  await expect(row).toContainText('参数已就绪');
  await expect(row).toContainText('[已隐藏]');
  await expect(page.locator('[data-testid^="tool-step-"]')).toHaveCount(0);

  // 两帧累计后的单行预览同时包含前后两段；原值不得出现在 DOM。
  const rowText = await row.innerText();
  expect(rowText).toContain('"path":"outputs/report.md"');
  expect(rowText).toContain('"authorization":"[已隐藏]"');
  await expect(page.locator('body')).not.toContainText(MASKED_STORAGE);
  await expect(page.locator('body')).not.toContainText(MASKED_TOKEN);

  await row.click();
  const preview = page.getByTestId(`tool-args-preview-${DRAFT_CALL_ID}`);
  await expect(preview).toBeVisible();
  await expect(preview).toContainText('[已隐藏]');
  await expect(preview).toContainText('"path":"outputs/report.md"');
  await expect(preview).not.toContainText(MASKED_STORAGE);
  await expect(preview).not.toContainText(MASKED_TOKEN);

  // 先在草稿行可见（且未被检查器 modal aria-hidden）时审计会话行。
  const runViolations = await audit(page, runArticle(page), 'draft-run', testInfo);

  // 检查器入口：同一份脱敏参数；R1 的 target 不依赖 RuntimeOperation。
  await page.getByRole('button', { name: /在检查器中查看 准备调用 workspace_write/ }).click();
  const host = page.locator('.wb-inspector-panel');
  await expect(host).toBeVisible();
  const panel = host.getByTestId('tool-args-draft-panel');
  await expect(panel).toBeVisible();
  const panelText = host.getByTestId('tool-args-draft-panel-text');
  await expect(panelText).toContainText('[已隐藏]');
  await expect(panelText).toContainText('"path":"outputs/report.md"');
  await expect(panelText).not.toContainText(MASKED_STORAGE);
  await expect(panelText).not.toContainText(MASKED_TOKEN);
  await expect(panel).not.toContainText('成功');

  await expectNoOverflow(page, 'draft', testInfo, [
    { name: 'conversation-run', locator: runArticle(page) },
    { name: 'process-list', locator: processList(page) },
    { name: 'inspector', locator: host },
  ]);
  const inspectorViolations = await audit(page, host, 'draft-inspector', testInfo);
  await shot(page, 'draft-masked-inspector', testInfo);
  // 两条断言都在证据落盘之后；草稿行若命中 label-in-name，按生产缺陷 BLOCKED 记录。
  expect(inspectorViolations, 'draft-inspector 存在 serious/critical axe 违规').toEqual([]);
  expect(runViolations, 'draft-run 存在 serious/critical axe 违规').toEqual([]);
});

test('T-156 TOOL_STARTED 收敛：草稿消失且只保留一条正式工具行', async ({ page }, testInfo) => {
  installT159Contract(page, {
    liveEvents: liveEvents([
      delta(2, 1, MASKED_ARGS_CHUNK_1),
      delta(3, 2, MASKED_ARGS_CHUNK_2),
      started(4),
      waiting(5),
    ]),
  });

  await sendTask(page);
  await expect(processList(page)).toBeVisible();
  await expect(page.locator('[data-testid^="tool-args-draft-"]')).toHaveCount(0);
  await expect(page.getByText('准备调用 workspace_write')).toHaveCount(0);
  await expect(page.locator('[data-testid^="tool-step-"]')).toHaveCount(1);
  await expect(runArticle(page).getByText('写入文件 report.md')).toBeVisible();

  await expectNoOverflow(page, 'started', testInfo, [
    { name: 'conversation-run', locator: runArticle(page) },
    { name: 'process-list', locator: processList(page) },
  ]);
  await shot(page, 'started-converged', testInfo);
});

test('T-156 乱序与重复帧：文本恰好一次，不重复字符', async ({ page }, testInfo) => {
  // 事件 sequence 2 先到、1 后到、随后重复 sequence 2；chunkIndex 仍按 1→2 拼接。
  installT159Contract(page, {
    liveEvents: [
      t159Event(3, 'RUN_STARTED', { status: 'RUNNING', task: T159_TASK }),
      delta(2, 1, '{"path":"out', OUT_OF_ORDER_CALL_ID),
      delta(1, 2, 'puts/a.txt"}', OUT_OF_ORDER_CALL_ID),
      delta(2, 2, 'puts/a.txt"}', OUT_OF_ORDER_CALL_ID),
      waiting(4),
    ],
  });

  await sendTask(page);
  const row = page.getByTestId(`tool-args-draft-${OUT_OF_ORDER_CALL_ID}`);
  await expect(row).toBeVisible();
  await expect(row).toContainText('参数已就绪');
  const text = await row.innerText();
  expect(text).toContain('{"path":"outputs/a.txt"}');
  expect((text.match(/outputs\/a\.txt/gu) ?? []).length).toBe(1);
  expect(text).not.toContain('{"path":"out{');

  await expectNoOverflow(page, 'out-of-order', testInfo, [
    { name: 'conversation-run', locator: runArticle(page) },
    { name: 'process-list', locator: processList(page) },
  ]);
  await shot(page, 'out-of-order', testInfo);
});

test('T-156 解析失败：显示格式错误且不出现成功态', async ({ page }, testInfo) => {
  installT159Contract(page, {
    liveEvents: liveEvents([
      delta(2, 1, '{"path":}', INVALID_CALL_ID),
      waiting(3),
    ]),
  });

  await sendTask(page);
  const row = page.getByTestId(`tool-args-draft-${INVALID_CALL_ID}`);
  await expect(row).toBeVisible();
  await expect(row).toHaveAttribute('data-state', 'INVALID');
  await expect(row).toContainText('参数不完整或格式错误');

  await row.click();
  const preview = page.getByTestId(`tool-args-preview-${INVALID_CALL_ID}`);
  await expect(preview).toBeVisible();
  await expect(preview.getByRole('alert')).toContainText('参数不完整或格式错误，执行尚未开始。');
  await expect(preview).not.toContainText('参数已就绪');
  await expect(runArticle(page)).not.toContainText('执行成功');

  await expectNoOverflow(page, 'invalid', testInfo, [
    { name: 'conversation-run', locator: runArticle(page) },
    { name: 'process-list', locator: processList(page) },
  ]);
  await shot(page, 'parse-failure', testInfo);
});

test('T-156 刷新收敛：回放不产生幽灵草稿，以 TOOL_STARTED 收敛', async ({ page }, testInfo) => {
  const contract = installT159Contract(page, {
    liveEvents: liveEvents([
      delta(2, 1, MASKED_ARGS_CHUNK_1),
      delta(3, 2, MASKED_ARGS_CHUNK_2),
      waiting(4),
    ]),
    replay: {
      status: 'COMPLETED',
      task: T159_TASK,
      summary: '参数草稿回放收敛。',
      events: [
        t159Event(1, 'RUN_STARTED', { status: 'RUNNING', task: T159_TASK }),
        t159Event(2, 'TOOL_STARTED', {
          toolInvocationId: STARTED_TOOL_ID,
          toolCallId: DRAFT_CALL_ID,
          parentLlmInvocationId: DRAFT_LLM_ID,
          stepNo: 1,
          toolName: 'workspace_write',
          status: 'RUNNING',
          association: 'PERSISTED',
          argumentsSummary: '{"path":"outputs/report.md"}',
        }),
        t159Event(3, 'TOOL_RESULT', {
          toolInvocationId: STARTED_TOOL_ID,
          toolCallId: DRAFT_CALL_ID,
          parentLlmInvocationId: DRAFT_LLM_ID,
          stepNo: 1,
          toolName: 'workspace_write',
          status: 'SUCCEEDED',
          association: 'PERSISTED',
          argumentsSummary: '{"path":"outputs/report.md"}',
          observation: '写入完成。',
        }),
        t159Event(4, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '参数草稿回放收敛。' }),
      ],
    },
  });

  await sendTask(page);
  await expect(page.getByTestId(`tool-args-draft-${DRAFT_CALL_ID}`)).toBeVisible();

  // 刷新后仅剩回放；live-only 参数草稿不得重建。
  contract.serveReplay = true;
  await page.reload();
  await expect(runArticle(page)).toBeVisible();
  await expect(page.getByText('回放 · 只读')).toBeVisible();
  await expect(page.locator('[data-testid^="tool-args-draft-"]')).toHaveCount(0);
  await expandRunProcess(page);
  await expect(page.locator('[data-testid^="tool-step-"]')).toHaveCount(1);
  await expect(runArticle(page).getByText('写入文件 report.md')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(MASKED_TOKEN);

  await expectNoOverflow(page, 'refresh-replay', testInfo, [
    { name: 'conversation-run', locator: runArticle(page) },
    { name: 'process-list', locator: processList(page) },
  ]);
  await shot(page, 'refresh-no-ghost', testInfo);
});

test('T-158 思考时长与收起摘要：12.3 s、stepNo、展开正文', async ({ page }, testInfo) => {
  installT159Contract(page, {
    liveEvents: liveEvents([
      t159Event(2, 'LLM_REASONING', {
        llmInvocationId: REASONING_LLM_ID,
        stepNo: 1,
        scene: 'react-think',
        text: REASONING_TEXT,
        durationMs: 12300,
      }),
      waiting(3),
    ]),
  });

  await sendTask(page);
  const section = runArticle(page).locator('section[aria-label="深度思考"]');
  await expect(section).toBeVisible();
  const toggle = section.getByRole('button');
  await expect(toggle).toContainText('第 1 步 · 深度思考 · 思考 12.3 s');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');

  const summary = section.getByTestId('reasoning-summary');
  await expect(summary).toBeVisible();
  await expect(summary).toHaveText('最后一条是纯文本总结，没有格式标记。');
  const summaryText = (await summary.innerText()).trim();
  expect(Array.from(summaryText).length).toBeLessThanOrEqual(88);
  expect(summaryText).not.toMatch(/[#*`>]/u);
  // 收起态不渲染正文。
  await expect(section).not.toContainText('先读取');

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(section).toContainText('先读取');
  await expect(section).toContainText('输入文件');
  await expect(section).toContainText('第一项');
  await expect(page.getByTestId('stream-cursor')).toHaveCount(0);

  await expectNoOverflow(page, 'reasoning-expanded', testInfo, [
    { name: 'conversation-run', locator: runArticle(page) },
    { name: 'process-list', locator: processList(page) },
  ]);
  const violations = await audit(page, runArticle(page), 'reasoning-expanded', testInfo);
  await shot(page, 'reasoning-expanded', testInfo);
  expect(violations, 'reasoning-expanded 存在 serious/critical axe 违规').toEqual([]);
});

test('T-158 缺失 durationMs：不伪造秒数，步骤仍来自事件 stepNo', async ({ page }, testInfo) => {
  installT159Contract(page, {
    liveEvents: liveEvents([
      t159Event(2, 'LLM_REASONING', {
        llmInvocationId: NO_DURATION_LLM_ID,
        stepNo: 2,
        scene: 'react-think',
        text: '只有思考正文，没有时长。',
      }),
      waiting(3),
    ]),
  });

  await sendTask(page);
  const section = runArticle(page).locator('section[aria-label="深度思考"]');
  await expect(section).toBeVisible();
  const toggle = section.getByRole('button');
  const title = (await toggle.innerText()).trim();
  expect(title).toContain('第 2 步 · 深度思考 · 已完成');
  expect(title).not.toMatch(/思考\s*\d/u);
  expect(title).not.toContain('—');

  await expectNoOverflow(page, 'reasoning-no-duration', testInfo, [
    { name: 'conversation-run', locator: runArticle(page) },
    { name: 'process-list', locator: processList(page) },
  ]);
  await shot(page, 'reasoning-no-duration', testInfo);
});

test('T-158 回放不重放动画：时长可见且无 stream-cursor', async ({ page }, testInfo) => {
  installT159Contract(page, {
    serveReplay: true,
    replay: {
      status: 'COMPLETED',
      task: T159_TASK,
      summary: '思考回放完成。',
      events: [
        t159Event(1, 'RUN_STARTED', { status: 'RUNNING', task: T159_TASK }),
        t159Event(2, 'LLM_REASONING', {
          llmInvocationId: REPLAY_LLM_ID,
          stepNo: 1,
          scene: 'react-think',
          text: REASONING_TEXT,
          durationMs: 12300,
        }),
        t159Event(3, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '思考回放完成。' }),
      ],
    },
  });

  await page.goto(`/c/${T159_SESSION_ID}`);
  await expect(runArticle(page)).toBeVisible();
  await expect(page.getByText('回放 · 只读')).toBeVisible();
  await expandRunProcess(page);

  const section = runArticle(page).locator('section[aria-label="深度思考"]');
  await expect(section).toBeVisible();
  const toggle = section.getByRole('button');
  await expect(toggle).toContainText('第 1 步 · 深度思考 · 思考 12.3 s');
  await expect(page.getByTestId('stream-cursor')).toHaveCount(0);

  const animation = await section.evaluate((element) => {
    const styles = getComputedStyle(element);
    return { name: styles.animationName, duration: styles.animationDuration };
  });
  writeFileSync(`${EVIDENCE_DIR}replay-animation-${testInfo.project.name}.json`, JSON.stringify({
    project: testInfo.project.name,
    url: page.url(),
    animation,
    streamCursorCount: await page.getByTestId('stream-cursor').count(),
  }, null, 2), 'utf8');
  expect(animation.name).toBe('none');

  await expectNoOverflow(page, 'reasoning-replay', testInfo, [
    { name: 'conversation-run', locator: runArticle(page) },
    { name: 'process-list', locator: processList(page) },
  ]);
  await shot(page, 'reasoning-replay', testInfo);
});
