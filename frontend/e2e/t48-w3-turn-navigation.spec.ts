import { expect, test, type Locator, type Page } from '@playwright/test';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import {
  installLongConversationFixture, T48_AGENT_ID, T48_SESSION_30, T48_SESSION_100, t48RunId,
} from './t48-w3-turn-fixture';

const EVIDENCE_DIR = path.resolve(process.cwd(), '..', 'docs', 'evidence', 'T-20261210-48');
const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');

function ensureEvidenceDir(): void {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
}

async function waitForVirtualConversation(page: Page, expectedTurns: number): Promise<void> {
  await expect(page.getByRole('region', { name: '当前会话消息' })).toBeVisible();
  await expect(page.getByTestId('conversation-turn-virtual')).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(`打开逐轮导航，共 ${expectedTurns} 轮`) })).toBeVisible();
  await expect.poll(async () => page.locator('[data-turn-anchor]').count()).toBeGreaterThan(0);
}

/** 等平滑滚动真正停稳，再截图/断言落点；避免截到动画中途。 */
async function waitForTurnScrollSettled(page: Page, target: Locator): Promise<void> {
  const scroll = page.getByTestId('conversation-scroll');
  let previous = Number.NaN;
  await expect.poll(async () => {
    const top = await scroll.evaluate((element) => element.scrollTop);
    const stable = Number.isFinite(previous) && Math.abs(top - previous) <= 1;
    previous = top;
    return stable;
  }, { timeout: 5_000, intervals: [100] }).toBe(true);
  await expect(target).toBeInViewport({ ratio: 0.2 });
  const scrollBox = await scroll.boundingBox();
  const targetBox = await target.boundingBox();
  expect(scrollBox).not.toBeNull();
  expect(targetBox).not.toBeNull();
  if (scrollBox && targetBox) {
    expect(targetBox.y).toBeGreaterThanOrEqual(scrollBox.y - 1);
    expect(targetBox.y).toBeLessThan(scrollBox.y + scrollBox.height);
  }
}

test.describe('T-20261210-48 长会话逐轮导航 + 虚拟化', () => {
  test.beforeEach(async ({ page }) => {
    await installLongConversationFixture(page);
  });

  test('30 轮：首屏窗口化、导航跳转、焦点与回底', async ({ page }, testInfo) => {
    ensureEvidenceDir();
    const project = testInfo.project.name;
    await page.goto(`/c/${T48_SESSION_30}`);
    await waitForVirtualConversation(page, 30);

    // 首屏 DOM：30 轮只挂载视口附近的行，且默认停在最新一轮。
    const mounted = await page.locator('[data-turn-anchor]').count();
    expect(mounted).toBeGreaterThan(0);
    expect(mounted).toBeLessThan(30);
    expect(await page.locator('.conversation-run').count()).toBe(mounted);
    await page.screenshot({ path: path.join(EVIDENCE_DIR, `${project}-30-initial.png`), fullPage: false });

    // 导航入口：打开后列出 30 条摘要，当前轮高亮，摘要含时间与状态。
    const toggle = page.getByRole('button', { name: /打开逐轮导航，共 30 轮，当前第 30 轮/ });
    await toggle.click();
    const panel = page.getByRole('dialog', { name: '逐轮导航' });
    await expect(panel).toBeVisible();
    await expect(panel.locator('[data-turn-nav-item]')).toHaveCount(30);
    await expect(panel.locator('[data-turn-nav-item][aria-current="true"]')).toHaveCount(1);
    await expect(panel.locator('[data-turn-nav-item]').first()).toContainText('第 1 轮');
    await expect(panel.locator('[data-turn-nav-item]').first().locator('time')).toBeVisible();
    await page.screenshot({ path: path.join(EVIDENCE_DIR, `${project}-30-nav-open.png`), fullPage: false });

    // axe：只审新增导航入口与面板，serious/critical 不允许出现。
    await page.addScriptTag({ path: axePath });
    const axeViolations = await page.evaluate(async () => {
      const target = document.querySelector('[data-testid="conversation-turn-navigator"]');
      if (!target) return [{ id: 'missing-navigator', impact: 'critical', targets: [] as string[][] }];
      const result = await (window as unknown as {
        axe: { run: (context: Element, options: unknown) => Promise<{ violations: Array<{ id: string; impact: string | null; nodes: Array<{ target: string[] }> }> }> };
      }).axe.run(target, {
        resultTypes: ['violations'],
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
      });
      return result.violations
        .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
        .map((violation) => ({
          id: violation.id,
          impact: violation.impact,
          targets: violation.nodes.map((node) => node.target),
        }));
    });
    fs.writeFileSync(
      path.join(EVIDENCE_DIR, `${project}-axe-turn-navigator.json`),
      `${JSON.stringify({ project, axeVersion: '4.14.1', seriousOrCritical: axeViolations }, null, 2)}\n`,
    );
    expect(axeViolations).toEqual([]);

    // 窄屏：面板不遮挡输入区。
    if (project === 'mobile') {
      const panelBox = await panel.boundingBox();
      const composerBox = await page.locator('.chat-composer-shell').boundingBox();
      expect(panelBox).not.toBeNull();
      expect(composerBox).not.toBeNull();
      if (panelBox && composerBox) expect(panelBox.y + panelBox.height).toBeLessThanOrEqual(composerBox.y + 1);
      await page.screenshot({ path: path.join(EVIDENCE_DIR, 'mobile-30-nav-open.png'), fullPage: false });
    }

    // 点第 1 轮：滚动并由目标轮接管焦点；虚拟窗口仍只保留视口附近的行。
    await panel.locator('[data-turn-nav-item]').first().click();
    const firstTurn = page.locator(`[data-turn-key="${t48RunId(T48_SESSION_30, 0)}"]`);
    await expect(firstTurn).toBeFocused();
    await expect(page.getByRole('button', { name: /打开逐轮导航，共 30 轮，当前第 1 轮/ })).toBeVisible();
    expect(await page.locator('[data-turn-anchor]').count()).toBeLessThan(30);
    await waitForTurnScrollSettled(page, firstTurn);
    await page.screenshot({ path: path.join(EVIDENCE_DIR, `${project}-30-after-jump.png`), fullPage: false });

    // 虚拟化后交互不回归：过程可展开、工具行可打开检查器、产物入口仍在。
    const firstRun = page.locator(`[data-run-id="${t48RunId(T48_SESSION_30, 0)}"]`);
    await firstRun.getByRole('button', { name: /展开运行过程/ }).click();
    const toolRow = firstRun.locator('[data-testid^="tool-step-"]').first();
    await expect(toolRow).toBeVisible();
    await toolRow.click();
    const inspector = page.getByRole('dialog', { name: '运行详情' });
    await expect(inspector).toBeVisible();
    await inspector.getByRole('button', { name: /关闭/ }).first().click();
    await expect(firstRun.getByRole('button', { name: /在右侧打开/ })).toBeVisible();

    // 回到顶部/底部稳定：滚到底后当前轮重新变为最后一轮。
    await page.getByTestId('conversation-scroll').evaluate((element) => {
      element.scrollTo({ top: element.scrollHeight });
    });
    await expect(page.getByRole('button', { name: /打开逐轮导航，共 30 轮，当前第 30 轮/ })).toBeVisible();
    await page.screenshot({ path: path.join(EVIDENCE_DIR, `${project}-30-back-to-bottom.png`), fullPage: false });
  });

  test('100 轮首屏 DOM 与总轮数无关', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', '性能证据只在 desktop 视口采集');
    ensureEvidenceDir();

    const measure = async (sessionId: string, expectedTurns: number) => {
      await page.goto(`/c/${sessionId}`);
      await waitForVirtualConversation(page, expectedTurns);
      // 等窗口化测量稳定后再计数。
      await page.waitForTimeout(300);
      return page.evaluate(() => ({
        totalDomNodes: document.querySelectorAll('*').length,
        mountedTurns: document.querySelectorAll('[data-turn-anchor]').length,
        conversationRuns: document.querySelectorAll('.conversation-run').length,
        virtualized: Boolean(document.querySelector('[data-testid="conversation-turn-virtual"]')),
      }));
    };

    const thirty = await measure(T48_SESSION_30, 30);
    const hundred = await measure(T48_SESSION_100, 100);
    const evidence = { viewport: page.viewportSize(), thirty, hundred };
    fs.writeFileSync(path.join(EVIDENCE_DIR, 'dom-node-counts.json'), `${JSON.stringify(evidence, null, 2)}\n`);

    expect(thirty.virtualized).toBe(true);
    expect(hundred.virtualized).toBe(true);
    expect(thirty.mountedTurns).toBeLessThan(30);
    expect(hundred.mountedTurns).toBeLessThan(30);
    // 总 DOM 不随 100 轮增长：允许窗口化测量带来的小幅波动，但不得接近 100/30 倍。
    expect(hundred.totalDomNodes).toBeLessThan(thirty.totalDomNodes * 1.5);
  });

  test('reduced-motion 下点选跳转不使用平滑滚动', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', '动效偏好在桌面主对话验收');
    ensureEvidenceDir();

    await page.addInitScript(() => {
      const original = Element.prototype.scrollTo;
      const host = window as unknown as { __t48ScrollBehaviors: string[] };
      host.__t48ScrollBehaviors = [];
      Element.prototype.scrollTo = function scrollTo(
        this: Element, optionsOrX?: ScrollToOptions | number, y?: number,
      ) {
        const behavior = typeof optionsOrX === 'object' && optionsOrX !== null ? optionsOrX.behavior : undefined;
        if (behavior) host.__t48ScrollBehaviors.push(behavior);
        return typeof optionsOrX === 'object'
          ? Reflect.apply(original, this, [optionsOrX])
          : Reflect.apply(original, this, [optionsOrX, y]);
      } as typeof Element.prototype.scrollTo;
    });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`/c/${T48_SESSION_30}`);
    await waitForVirtualConversation(page, 30);

    await page.getByRole('button', { name: /打开逐轮导航/ }).click();
    await page.evaluate(() => {
      (window as unknown as { __t48ScrollBehaviors: string[] }).__t48ScrollBehaviors = [];
    });
    await page.getByRole('dialog', { name: '逐轮导航' }).locator('[data-turn-nav-item]').first().click();
    await expect(page.locator(`[data-turn-key="${t48RunId(T48_SESSION_30, 0)}"]`)).toBeFocused();
    const behaviors = await page.evaluate(
      () => (window as unknown as { __t48ScrollBehaviors: string[] }).__t48ScrollBehaviors,
    );
    expect(behaviors.length).toBeGreaterThan(0);
    expect(behaviors.every((behavior) => behavior === 'auto')).toBe(true);
  });

  test('流式期间上翻不跳底，回底恢复跟随', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', '实时流式跟进只在桌面主对话验收');
    ensureEvidenceDir();

    // 浏览器内接管 /run POST：按 80ms 节奏持续发布 delta，真实驱动流式跟随逻辑。
    await page.addInitScript(({ agentId }) => {
      const originalFetch = window.fetch.bind(window);
      window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (init?.method === 'POST' && url.includes('/api/v1/runtime-events/run')) {
          const body = JSON.parse(String(init.body ?? '{}')) as { sessionId: string; message: string; aiAgentId: string };
          const runId = 't48-live-run';
          const requestId = 't48-live-request';
          const encoder = new TextEncoder();
          let sequence = 0;
          let chunkIndex = 0;
          let timer = 0;
          const emit = (controller: ReadableStreamDefaultController<Uint8Array>, eventType: string, payload: Record<string, unknown>) => {
            sequence += 1;
            const event = {
              schemaVersion: 'v1', eventId: `t48-live-${sequence}`, sequence, eventType,
              occurredAt: new Date().toISOString(), sessionId: body.sessionId, runId, requestId,
              agentId: body.aiAgentId || agentId, payload,
            };
            controller.enqueue(encoder.encode(`event: runtime-event\ndata: ${JSON.stringify(event)}\n\n`));
          };
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              emit(controller, 'RUN_STARTED', { status: 'RUNNING', task: body.message });
              timer = window.setInterval(() => {
                chunkIndex += 1;
                emit(controller, 'LLM_STREAM_DELTA', {
                  schemaVersion: 'llm.stream_delta.v1', llmInvocationId: 't48-live-llm',
                  stepNo: 1, scene: 'react_tool_ask', channel: 'content', chunkIndex,
                  text: `流式第 ${chunkIndex} 段。`,
                });
                if (chunkIndex >= 50) {
                  window.clearInterval(timer);
                  emit(controller, 'LLM_RESPONSE', {
                    llmInvocationId: 't48-live-llm', stepNo: 1, toolCallCount: 0,
                    text: '流式回答已经完成。',
                  });
                  emit(controller, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '流式回答已经完成。' });
                  controller.close();
                }
              }, 80);
            },
            cancel() { window.clearInterval(timer); },
          });
          return new Response(stream, {
            status: 200,
            headers: {
              'Content-Type': 'text/event-stream', 'X-Run-Id': runId, 'X-Request-Id': requestId,
            },
          });
        }
        return originalFetch(input, init);
      };
    }, { agentId: T48_AGENT_ID });

    await page.goto(`/c/${T48_SESSION_30}`);
    await waitForVirtualConversation(page, 30);

    await page.getByRole('textbox', { name: '消息' }).fill('请持续输出一段流式回答。');
    await page.getByRole('button', { name: '发送消息' }).click();
    await expect(page.getByRole('button', { name: /打开逐轮导航，共 31 轮/ })).toBeVisible();
    await expect(page.getByText('流式第 2 段', { exact: false })).toBeVisible();

    const scroll = page.getByTestId('conversation-scroll');
    // 上翻到较早轮：自动跟随必须暂停。
    await scroll.evaluate((element) => { element.scrollTo({ top: Math.max(0, element.scrollTop - 700) }); });
    const beforeText = await page.locator('[data-run-id="t48-live-run"]').textContent();
    const beforeTop = await scroll.evaluate((element) => element.scrollTop);
    await page.waitForTimeout(700);
    const afterMetrics = await scroll.evaluate((element) => ({
      top: element.scrollTop,
      bottomGap: element.scrollHeight - element.scrollTop - element.clientHeight,
    }));
    const afterText = await page.locator('[data-run-id="t48-live-run"]').textContent();
    expect(afterText?.length).toBeGreaterThan(beforeText?.length ?? 0);
    // 上翻期间只允许测高带来的极小位移，不得被流式增长拉回底部。
    expect(Math.abs(afterMetrics.top - beforeTop)).toBeLessThanOrEqual(16);
    expect(afterMetrics.bottomGap).toBeGreaterThan(300);
    await expect(page.getByRole('button', { name: '回到最新' })).toBeVisible();

    // 运行中打开导航不打断流；Esc 关闭。
    const navToggle = page.getByRole('button', { name: /打开逐轮导航，共 31 轮/ });
    await navToggle.click();
    await expect(page.getByRole('dialog', { name: '逐轮导航' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: '逐轮导航' })).toHaveCount(0);

    // “回到最新”恢复跟随。
    await page.getByRole('button', { name: '回到最新' }).click();
    await expect.poll(async () => scroll.evaluate(
      (element) => element.scrollHeight - element.scrollTop - element.clientHeight,
    )).toBeLessThan(8);
    await page.screenshot({ path: path.join(EVIDENCE_DIR, 'desktop-streaming-return-latest.png'), fullPage: false });
  });

  test('历史升序加载后再发新消息：导航顺序、当前轮与画面一致', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', '排序回归只在桌面采集截图');
    ensureEvidenceDir();

    // 历史会话由 RUNS_LOADED 后插（升序）；这里再发一条消息触发 RUN_CREATED 前插，
    // 复现“id 数组顺序与画面顺序相反”的缺陷条件。
    await page.addInitScript(({ agentId }) => {
      const originalFetch = window.fetch.bind(window);
      window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (init?.method === 'POST' && url.includes('/api/v1/runtime-events/run')) {
          const body = JSON.parse(String(init.body ?? '{}')) as { sessionId: string; message: string; aiAgentId: string };
          const runId = 't48-new-run';
          const requestId = 't48-new-request';
          const encoder = new TextEncoder();
          let sequence = 0;
          const emit = (controller: ReadableStreamDefaultController<Uint8Array>, eventType: string, payload: Record<string, unknown>) => {
            sequence += 1;
            const event = {
              schemaVersion: 'v1', eventId: `t48-new-${sequence}`, sequence, eventType,
              occurredAt: new Date().toISOString(), sessionId: body.sessionId, runId, requestId,
              agentId: body.aiAgentId || agentId, payload,
            };
            controller.enqueue(encoder.encode(`event: runtime-event\ndata: ${JSON.stringify(event)}\n\n`));
          };
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              emit(controller, 'RUN_STARTED', { status: 'RUNNING', task: body.message });
              emit(controller, 'LLM_RESPONSE', {
                llmInvocationId: 't48-new-llm', stepNo: 1, toolCallCount: 0,
                text: '新消息已经处理完成。',
              });
              emit(controller, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '新消息已经处理完成。' });
              controller.close();
            },
          });
          return new Response(stream, {
            status: 200,
            headers: {
              'Content-Type': 'text/event-stream', 'X-Run-Id': runId, 'X-Request-Id': requestId,
            },
          });
        }
        return originalFetch(input, init);
      };
    }, { agentId: T48_AGENT_ID });

    await page.goto(`/c/${T48_SESSION_30}`);
    await waitForVirtualConversation(page, 30);

    await page.getByRole('textbox', { name: '消息' }).fill('历史会话里再发一条新消息。');
    await page.getByRole('button', { name: '发送消息' }).click();

    // 贴底时当前轮必须是新 Run（31），而不是 id 数组头部/尾部混用后的最旧一轮。
    const latestToggle = page.getByRole('button', { name: /打开逐轮导航，共 31 轮，当前第 31 轮/ });
    await expect(latestToggle).toBeVisible();
    const anchors = page.locator('[data-turn-anchor]');
    await expect.poll(async () => anchors.last().getAttribute('data-turn-key')).toBe('t48-new-run');
    await expect(page.locator('[data-run-id="t48-new-run"]')).toBeVisible();

    // 新 Run 会自动打开运行详情；先关闭，避免证据截图混入无关面板。
    const inspector = page.getByRole('dialog', { name: '运行详情' });
    if (await inspector.isVisible().catch(() => false)) {
      await inspector.getByRole('button', { name: /关闭/ }).first().click();
    }
    await expect(inspector).toHaveCount(0);

    // 导航顺序与画面一致：第 1 项最旧，最后一项是新 Run。
    await latestToggle.click();
    const panel = page.getByRole('dialog', { name: '逐轮导航' });
    const items = panel.locator('[data-turn-nav-item]');
    await expect(items).toHaveCount(31);
    await expect(items.first()).toContainText('第 1 轮');
    await expect(items.nth(29)).toContainText('第 30 轮');
    await expect(items.nth(30)).toContainText('历史会话里再发一条新消息');
    await expect(items.nth(30)).toHaveAttribute('aria-current', 'true');
    await page.screenshot({ path: path.join(EVIDENCE_DIR, 'desktop-30-history-then-new-message.png'), fullPage: false });

    // 点第一项必须落到最旧一轮，而不是新 Run。
    await items.first().click();
    const firstTurn = page.locator(`[data-turn-key="${t48RunId(T48_SESSION_30, 0)}"]`);
    await expect(firstTurn).toBeFocused();
    await expect(page.getByRole('button', { name: /打开逐轮导航，共 31 轮，当前第 1 轮/ })).toBeVisible();
    await waitForTurnScrollSettled(page, firstTurn);

    // 回底后当前轮恢复为新 Run。
    await page.getByTestId('conversation-scroll').evaluate((element) => {
      element.scrollTo({ top: element.scrollHeight });
    });
    await expect(page.getByRole('button', { name: /打开逐轮导航，共 31 轮，当前第 31 轮/ })).toBeVisible();
  });
});
