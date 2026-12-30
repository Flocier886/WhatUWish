import { expect, test, type Page, type Route, type TestInfo } from '@playwright/test';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  buildNarratedProcessFixture, buildOldReplayNoStepFixture, buildSilent65ProcessFixture,
  type ProcessFixture,
} from '../src/domain/runtime/__fixtures__/t515-process-flow-fixture';

/**
 * T-20261229-515 过程流可读性（方向 C）真实浏览器 E2E。
 * 真实前端 + Vite，契约层拦截后端 API；不使用真实账号/数据库/模型，不写 MySQL。
 *
 * 覆盖：65 步模型沉默回放（默认/展开/失败聚合定位/只看失败/跳到终答/键盘焦点）、
 * 有正文与思考的 8 步夹具、390 触控/溢出/axe、无 stepNo 旧回放降级。
 */

test.describe.configure({ timeout: 120_000 });

const require = createRequire(import.meta.url);
const axePath = require.resolve('axe-core/axe.min.js');
const evidenceDir = fileURLToPath(new URL('../../docs/evidence/T-20261229-515/', import.meta.url));
mkdirSync(evidenceDir, { recursive: true });

const API_ORIGIN = process.env.E2E_API_ORIGIN ?? 'http://127.0.0.1:8091';
const AGENT_ID = 'agent-t515';
const SESSION_SILENT = 't515-session-silent65';
const SESSION_NARRATED = 't515-session-narrated';
const SESSION_LEGACY = 't515-session-legacy';
const OBSERVATION_MARKER = '内部观察结果不应展示';

const silent65 = buildSilent65ProcessFixture({
  sessionId: SESSION_SILENT, runId: 't515-run-silent65', agentId: AGENT_ID, task: '沉默 65 步：整理 B 站「Java 虚拟线程」教程。',
});
const narrated = buildNarratedProcessFixture({
  sessionId: SESSION_NARRATED, runId: 't515-run-narrated', agentId: AGENT_ID, task: '有正文与思考：整理 B 站视频信息并写入文件。',
});
const legacy = buildOldReplayNoStepFixture({
  sessionId: SESSION_LEGACY, runId: 't515-run-legacy', agentId: AGENT_ID,
});

interface Scenario { fixture: ProcessFixture; title: string; updatedAt: string }
const SCENARIOS: Record<string, Scenario> = {
  [SESSION_SILENT]: { fixture: silent65, title: 'T-515 沉默 65 步回放', updatedAt: silent65.run.startedAt ?? '' },
  [SESSION_NARRATED]: { fixture: narrated, title: 'T-515 正文思考 8 步', updatedAt: narrated.run.startedAt ?? '' },
  [SESSION_LEGACY]: { fixture: legacy, title: 'T-515 旧回放无 stepNo', updatedAt: legacy.run.startedAt ?? '' },
};

function sessionOf(sessionId: string) {
  const scenario = SCENARIOS[sessionId]!;
  return { sessionId, title: scenario.title, updatedAt: scenario.updatedAt, runCount: 1 };
}

function wireReplay(fixture: ProcessFixture) {
  return {
    runId: fixture.run.runId,
    sessionId: fixture.run.sessionId,
    requestId: fixture.run.requestId,
    agentId: fixture.run.agentId,
    task: fixture.run.task,
    status: fixture.run.status,
    startedAt: fixture.run.startedAt,
    finishedAt: fixture.run.finishedAt,
    summary: fixture.run.summary,
    historical: true,
    dataIncomplete: false,
    events: fixture.events,
  };
}

function installT515Contract(page: Page) {
  const cors = (route: Route) => {
    const origin = route.request().headers().origin ?? 'http://127.0.0.1:15215';
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization,Content-Type,Accept',
      'Access-Control-Expose-Headers': 'X-Run-Id, X-Request-Id',
    };
  };
  void page.route(`${API_ORIGIN}/api/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const headers = cors(route);
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const json = (data: unknown, status = 200) => route.fulfill({
      status, contentType: 'application/json', headers, body: JSON.stringify({ code: '0000', data }),
    });
    if (path === '/api/auth/refresh' && method === 'POST') {
      return json({
        accessToken: 't515-token', expiresIn: 3600,
        account: { userId: 't515-user', loginName: 't515', nickname: 'T515', role: 'USER' },
      });
    }
    if (path.endsWith('/runtime-events/agents')) {
      return json([{ agentId: AGENT_ID, displayName: '研究分析 Agent', available: true }]);
    }
    if (path.endsWith('/runtime-events/sessions') && method === 'GET') {
      return json(Object.keys(SCENARIOS).map((sessionId) => sessionOf(sessionId)));
    }
    if (path.endsWith('/conversation-files/sessions') && method === 'POST') {
      return json({ sessionId: SESSION_SILENT, token: 't515-file-token', expiresAt: '2027-01-01T00:00:00.000Z' });
    }
    const runSummaryMatch = path.match(/\/runtime-events\/sessions\/([^/]+)\/runs$/);
    if (runSummaryMatch && method === 'GET') {
      const sessionId = decodeURIComponent(runSummaryMatch[1]!);
      const scenario = SCENARIOS[sessionId];
      if (scenario) {
        return json({
          session: sessionOf(sessionId),
          runs: [wireReplay(scenario.fixture)],
          hasMore: false,
        });
      }
    }
    const runMatch = path.match(/\/runtime-events\/runs\/([^/]+)$/);
    if (runMatch && method === 'GET') {
      const runId = decodeURIComponent(runMatch[1]!);
      const scenario = Object.values(SCENARIOS).find((item) => item.fixture.run.runId === runId);
      if (scenario) return json(wireReplay(scenario.fixture));
    }
    if (/\/runtime-events\/(sessions|runs)\/[^/]+\/user-inputs$/.test(path) && method === 'GET') return json([]);
    if (/\/runtime-events\/sessions\/[^/]+\/desktop-controls$/.test(path)) return json([]);
    const detailMatch = path.match(/\/runtime-events\/sessions\/([^/]+)$/);
    if (detailMatch && method === 'GET') {
      const sessionId = decodeURIComponent(detailMatch[1]!);
      const scenario = SCENARIOS[sessionId];
      if (scenario) {
        return json({
          session: sessionOf(sessionId),
          replays: [wireReplay(scenario.fixture)],
          hasMore: false,
        });
      }
      return route.fulfill({ status: 404, headers, body: JSON.stringify({ code: 'NOT_FOUND', info: '会话不存在' }) });
    }
    if (/\/conversation-files\/sessions\/[^/]+\/files$/.test(path) && method === 'GET') return json([]);
    if (path.endsWith('/browser/status')) return json({ connected: false });
    if (path.endsWith('/agent-browser/status')) return json({ exists: false });
    return route.fulfill({ status: 404, headers, body: '' });
  });
}

function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console.error: ${message.text()} @ ${message.location().url}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`http ${response.status()}: ${response.url()}`);
  });
  return errors;
}

interface AxeViolation {
  id: string;
  impact: string | null;
  help: string;
  helpUrl: string;
  nodes: Array<{ target: string[]; html: string; failureSummary?: string }>;
}
interface AxeResult { violations: AxeViolation[] }

async function audit(page: Page, state: string, testInfo: TestInfo) {
  await page.addScriptTag({ path: axePath });
  const result = await page.evaluate(async () =>
    (window as unknown as {
      axe: { run: (context: Document, options: unknown) => Promise<AxeResult> };
    }).axe.run(document, {
      resultTypes: ['violations'],
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    }),
  );
  writeFileSync(`${evidenceDir}/axe-${testInfo.project.name}-${state}.json`, JSON.stringify({
    project: testInfo.project.name,
    state,
    url: page.url(),
    axeVersion: '4.14.1',
    violationCount: result.violations.length,
    violations: result.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      help: violation.help,
      helpUrl: violation.helpUrl,
      nodes: violation.nodes.map((node) => ({
        target: node.target,
        html: node.html.slice(0, 240),
        failureSummary: node.failureSummary,
      })),
    })),
  }, null, 2), 'utf8');
  return result.violations;
}

async function openSession(page: Page, sessionId: string) {
  await page.goto(`/c/${sessionId}`);
  await expect(page.getByTestId('run-summary')).toBeVisible();
  await expect(page.getByTestId('final-answer')).toBeVisible();
}

async function scrollChatToTop(page: Page) {
  const viewport = page.viewportSize();
  await page.mouse.move((viewport?.width ?? 1440) / 2, 320);
  await page.mouse.wheel(0, -20000);
  await page.waitForTimeout(120);
}

async function summaryParts(page: Page) {
  return page.locator('[data-testid="run-summary"] [class*="summaryPart"]').evaluateAll((parts) =>
    parts.map((part) => {
      const element = part as HTMLElement;
      return {
        text: (element.textContent ?? '').trim(),
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        clipped: element.scrollWidth > element.clientWidth + 1,
      };
    }));
}

async function overflow(page: Page) {
  return page.evaluate(() => ({
    documentOverflow: document.documentElement.scrollWidth - window.innerWidth,
    processOverflow: (() => {
      const region = document.querySelector<HTMLElement>('[data-testid="process-region"]');
      return region ? region.scrollWidth - region.clientWidth : 0;
    })(),
  }));
}

async function waitNoOverflow(page: Page) {
  await expect.poll(async () => {
    const metrics = await overflow(page);
    return Math.max(metrics.documentOverflow, metrics.processOverflow);
  }).toBeLessThanOrEqual(0);
}

async function touchTargets(page: Page) {
  return page.evaluate(() => {
    const selectors = [
      '[data-testid="run-summary"]', '[data-testid="failure-agg-item"]', '[data-testid="only-failed"]',
      '[data-testid="jump-to-answer"]', '[data-testid="batch-head"]', '[data-testid="deep-think-toggle"]',
      '[data-testid="locator-item"]', '[data-testid="locator-close"]',
    ];
    const results: Array<{ selector: string; testid: string; text: string; width: number; height: number }> = [];
    for (const selector of selectors) {
      document.querySelectorAll<HTMLElement>(selector).forEach((element) => {
        const rect = element.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0 || element.closest('[hidden]')) return;
        results.push({
          selector,
          testid: element.dataset.testid ?? '',
          text: (element.innerText || element.getAttribute('aria-label') || '').trim().slice(0, 40),
          width: Math.round(rect.width * 10) / 10,
          height: Math.round(rect.height * 10) / 10,
        });
      });
    }
    return results;
  });
}

async function tabUntil(page: Page, selector: string, maxPresses = 180) {
  for (let index = 0; index < maxPresses; index += 1) {
    await page.keyboard.press('Tab');
    const matched = await page.evaluate((target) => Boolean(document.activeElement?.matches(target)), selector);
    if (matched) return;
  }
  throw new Error(`Tab ${maxPresses} 次仍未聚焦到 ${selector}`);
}

async function flowOrder(page: Page, step: number) {
  return page.evaluate((targetStep) => {
    const list = document.querySelector('ol[aria-label="过程内容"], [role="list"][aria-label="过程内容"]');
    if (!list) return [];
    return Array.from(list.children)
      .filter((child) => child.getAttribute('data-step') === String(targetStep))
      .map((child) => child.getAttribute('data-testid')
        ?? child.querySelector('[data-testid]')?.getAttribute('data-testid') ?? '');
  }, step);
}

test.describe('T-20261229-515 方向 C 过程流', () => {
  test('65 步沉默回放：默认/展开/失败定位/Esc/只看失败/跳到终答/键盘焦点/axe', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', '65 步桌面主路径在 desktop project 采集。');
    const consoleErrors = collectConsoleErrors(page);
    installT515Contract(page);
    await openSession(page, SESSION_SILENT);

    const summary = page.getByTestId('run-summary');
    await expect(summary).toContainText('已完成 65 步 · 128 个操作 · 36 个失败 · 446 s');
    await expect(summary).toHaveAttribute('data-run-state', 'completed');
    await expect(summary).toHaveAttribute('aria-expanded', 'true');
    const controls = await summary.getAttribute('aria-controls');
    expect(controls).toBeTruthy();
    await expect(page.locator(`#${controls}`)).toBeVisible();
    await expect(page.getByTestId('process-region')).toBeVisible();
    await expect(page.getByTestId('batch-head')).toHaveCount(64);
    await expect(page.locator('[data-testid="batch-head"][aria-expanded="true"]')).toHaveCount(0);
    await expect(page.locator('[data-testid^="tool-step-"]')).toHaveCount(0);
    await expect(page.getByTestId('mid-text')).toContainText('我会用已连接的浏览器搜索 B 站「Java 虚拟线程」教程');
    await expect(page.getByTestId('mid-text')).not.toContainText('说明');
    await expect(page.getByTestId('final-answer')).toContainText('已打开 B 站搜索页');
    await expect(page.getByTestId('failure-agg-item')).toHaveCount(6);
    await expect(page.getByTestId('only-failed')).toHaveText('只看失败');
    await expect(page.getByTestId('jump-to-answer')).toBeVisible();
    await expect(page.getByText('仅显示含失败的批次')).toHaveCount(0);

    const bodyText = await page.locator('body').innerText();
    expect(bodyText).not.toMatch(/第\s*\d+\s*轮/u);
    expect(bodyText).not.toMatch(/第\s*\d+\s*步/u);
    expect(bodyText).not.toContain('说明');
    expect(bodyText).not.toContain(OBSERVATION_MARKER);
    expect(bodyText).not.toMatch(/\d+\s*%/u);
    await scrollChatToTop(page);
    await waitNoOverflow(page);
    await page.screenshot({ path: `${evidenceDir}/desktop-1440-silent65-default.png` });
    const axeDefault = await audit(page, 'silent65-default', testInfo);
    expect(axeDefault.map((violation) => violation.id)).toEqual([]);

    // 展开第 1 组：两行工具行受控展开，失败行显示 T-510 原文；再收起。
    const firstHead = page.getByTestId('batch-head').first();
    await expect(firstHead).toHaveAttribute('data-batch-key', 'step-1');
    await expect(firstHead).toContainText(/^已执行 2 个操作 · 浏览网页 2 次/);
    await firstHead.click();
    await expect(firstHead).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('[data-testid^="tool-step-"]')).toHaveCount(2);
    await expect(page.locator('[data-testid^="tool-step-"]').first()).toBeVisible();
    await expect(page.locator('[class*="opError"]').first()).toContainText('OpenCLI 退出码 1');
    await page.screenshot({ path: `${evidenceDir}/desktop-1440-silent65-expanded.png` });
    await firstHead.click();
    await expect(firstHead).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('[data-testid^="tool-step-"]')).toHaveCount(0);

    // 失败原因聚合：分类计数、展开受影响批次列表、原始原因摘要与 title。
    const elementPill = page.getByRole('button', { name: '元素未找到/隐藏 ×13，查看受影响的批次' });
    await expect(page.getByRole('button', { name: '导航被拒 ×10，查看受影响的批次' })).toBeVisible();
    await expect(page.getByRole('button', { name: '选择器语法 ×5，查看受影响的批次' })).toBeVisible();
    await expect(page.getByRole('button', { name: '未知参数 ×2，查看受影响的批次' })).toBeVisible();
    await expect(page.getByRole('button', { name: '浏览器连接被替换 ×5，查看受影响的批次' })).toBeVisible();
    await expect(page.getByRole('button', { name: '其他原因 ×1，查看受影响的批次' })).toBeVisible();
    await elementPill.click();
    await expect(elementPill).toHaveAttribute('aria-expanded', 'true');
    const locator = page.getByRole('region', { name: '元素未找到/隐藏受影响的批次' });
    await expect(locator).toBeVisible();
    await expect(locator).toContainText('元素未找到/隐藏 · 13 处');
    await expect(page.getByTestId('locator-item')).toHaveCount(8);
    await expect(locator).toContainText('仅显示前 8 处，共 13 处');
    const firstLocatorItem = page.getByTestId('locator-item').first();
    await expect(firstLocatorItem).toHaveAttribute('title', /元素不存在或不可见/);
    const locateStep = Number(await firstLocatorItem.getAttribute('data-locate-step'));
    expect(locateStep).toBeGreaterThan(0);
    await page.screenshot({ path: `${evidenceDir}/desktop-1440-silent65-locator.png` });
    const axeLocator = await audit(page, 'silent65-locator', testInfo);
    expect(axeLocator.map((violation) => violation.id)).toEqual([]);

    // 选择受影响批次：定位展开 + 滚动聚焦组头 + aria-live 公告，聚合列表关闭。
    await firstLocatorItem.click();
    await expect(page.getByTestId('failure-locator')).toHaveCount(0);
    const locatedHead = page.locator(`[data-testid="batch-head"][data-batch-key="step-${locateStep}"]`);
    await expect(locatedHead).toBeVisible();
    await expect(locatedHead).toHaveAttribute('aria-expanded', 'true');
    await expect(locatedHead).toBeFocused();
    await expect(locatedHead.locator('xpath=..')).toHaveAttribute('data-located', 'true');
    await expect(page.getByTestId('loc-status')).toHaveText(`已定位到步骤 ${locateStep}`);
    await expect(page.getByTestId('loc-status')).toHaveAttribute('aria-live', 'polite');
    await expect(locatedHead.locator('xpath=..').locator('[class*="opError"]').first()).toContainText('元素不存在或不可见');
    await page.screenshot({ path: `${evidenceDir}/desktop-1440-silent65-located.png` });

    // Esc 关闭聚合列表并归还焦点。
    const navPill = page.getByRole('button', { name: '导航被拒 ×10，查看受影响的批次' });
    await navPill.click();
    await expect(page.getByRole('region', { name: '导航被拒受影响的批次' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('failure-locator')).toHaveCount(0);
    await expect(navPill).toHaveAttribute('aria-expanded', 'false');
    await expect(navPill).toBeFocused();

    // 只看失败 / 显示全部。
    const onlyFailed = page.getByTestId('only-failed');
    await onlyFailed.click();
    await expect(onlyFailed).toHaveAttribute('aria-pressed', 'true');
    await expect(onlyFailed).toHaveText('显示全部');
    await expect(page.getByText('仅显示含失败的批次')).toBeVisible();
    await expect(page.getByTestId('batch-head')).toHaveCount(36);
    await page.screenshot({ path: `${evidenceDir}/desktop-1440-silent65-only-failed.png` });
    await onlyFailed.click();
    await expect(onlyFailed).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('batch-head')).toHaveCount(64);
    await expect(page.getByText('仅显示含失败的批次')).toHaveCount(0);

    // 跳到终答：聚焦终答 section。
    await page.getByTestId('jump-to-answer').click();
    await expect(page.getByTestId('final-answer')).toBeFocused();
    await page.screenshot({ path: `${evidenceDir}/desktop-1440-silent65-jump-answer.png` });

    const localStorageKeys = await page.evaluate(() => Object.keys(window.localStorage));
    expect(localStorageKeys.filter((key) => /t515|process|batch|tool.?group/i.test(key))).toEqual([]);

    // 键盘 Tab → 组头焦点可见 → Enter 展开/收起；页面重载后内存展开态不持久化。
    await page.reload();
    await expect(page.getByTestId('run-summary')).toBeVisible();
    await expect(page.getByTestId('final-answer')).toBeVisible();
    await expect(page.getByTestId('batch-head').first()).toHaveAttribute('aria-expanded', 'false');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await tabUntil(page, '[data-testid="batch-head"]');
    const focusedHead = page.getByTestId('batch-head').first();
    await expect(focusedHead).toBeFocused();
    const focusStyle = await focusedHead.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        focusVisible: element.matches(':focus-visible'),
        outlineStyle: style.outlineStyle,
        boxShadow: style.boxShadow,
      };
    });
    expect(focusStyle.focusVisible).toBe(true);
    expect(focusStyle.outlineStyle).toBe('none');
    expect(focusStyle.boxShadow).not.toBe('none');
    await page.screenshot({ path: `${evidenceDir}/desktop-1440-keyboard-focus-batch-head.png` });
    await page.keyboard.press('Enter');
    await expect(focusedHead).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('[data-testid^="tool-step-"]')).toHaveCount(2);
    await page.keyboard.press('Enter');
    await expect(focusedHead).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('[data-testid^="tool-step-"]')).toHaveCount(0);

    // 聚合项键盘 Enter 打开、Esc 关闭归还焦点。
    await navPill.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('region', { name: '导航被拒受影响的批次' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(navPill).toBeFocused();

    writeFileSync(`${evidenceDir}/silent65-desktop.json`, JSON.stringify({
      project: testInfo.project.name,
      summary: '已完成 65 步 · 128 个操作 · 36 个失败 · 446 s',
      batchHeads: 64,
      defaultToolRows: 0,
      failureCategories: {
        导航被拒: 10, '元素未找到/隐藏': 13, 选择器语法: 5, 未知参数: 2, 浏览器连接被替换: 5, 其他原因: 1,
      },
      locateStep,
      onlyFailedBatchHeads: 36,
      focusStyle,
      localStorageKeys,
      consoleErrors,
    }, null, 2), 'utf8');
    expect(consoleErrors).toEqual([]);
  });

  test('narrated 8 步夹具：思考/正文/工具组自然穿插、顺序、展开与 axe', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'narrated 桌面状态在 desktop project 采集。');
    const consoleErrors = collectConsoleErrors(page);
    installT515Contract(page);
    await openSession(page, SESSION_NARRATED);

    await expect(page.getByTestId('run-summary')).toContainText('已完成 8 步 · 13 个操作 · 2 个失败 · 58 s');
    await expect(page.getByTestId('mid-text')).toHaveCount(7);
    await expect(page.getByTestId('deep-think')).toHaveCount(3);
    await expect(page.getByTestId('batch-head')).toHaveCount(7);
    await expect(page.locator('[data-testid="batch-head"][aria-expanded="true"]')).toHaveCount(0);
    await expect(page.locator('[data-testid^="tool-step-"]:visible')).toHaveCount(0);
    await expect(page.locator('[data-testid="deep-think-toggle"][aria-expanded="true"]')).toHaveCount(0);
    expect(await flowOrder(page, 1)).toEqual(['deep-think', 'mid-text', 'batch-head']);
    expect(await flowOrder(page, 2)).toEqual(['deep-think', 'mid-text', 'batch-head']);
    expect(await flowOrder(page, 3)).toEqual(['mid-text', 'batch-head']);
    expect(await flowOrder(page, 7)).toEqual(['mid-text', 'batch-head']);
    await expect(page.getByTestId('final-answer')).toContainText('已整理前 5 个视频的标题');
    const processText = await page.getByTestId('process-region').innerText();
    expect(processText).not.toContain('说明');
    expect(processText).not.toContain('browser');
    expect(processText).not.toContain('workspace_write');
    expect(processText).not.toContain('workspace_read');
    expect(processText).not.toContain(OBSERVATION_MARKER);
    await scrollChatToTop(page);
    await page.screenshot({ path: `${evidenceDir}/desktop-1440-narrated-default.png` });

    const firstThink = page.getByTestId('deep-think').first();
    const thinkToggle = firstThink.getByTestId('deep-think-toggle');
    await expect(thinkToggle).toContainText('深度思考 · 2.4 s');
    await thinkToggle.click();
    await expect(thinkToggle).toHaveAttribute('aria-expanded', 'true');
    const thinkBody = firstThink.getByRole('region', { name: '深度思考内容' });
    await expect(thinkBody).toContainText('先确认浏览器连接与搜索页可访问');
    await expect(page.getByTestId('mid-text').first()).not.toContainText('先确认浏览器连接与搜索页可访问');

    const step3Head = page.locator('[data-testid="batch-head"][data-batch-key="step-3"]');
    await expect(step3Head).toContainText('已执行 1 个操作 · 浏览网页 1 次 · 1 失败');
    await step3Head.click();
    await expect(step3Head).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('tool-step-t515-narr-s3-op1')).toBeVisible();
    await expect(page.getByTestId('tool-step-t515-narr-s3-op1')).toContainText('失败');
    await expect(page.getByTestId('tool-step-t515-narr-s3-op1')).toContainText('选择器语法无效');
    await expect(page.locator('[data-testid^="tool-step-"]:visible')).toHaveCount(1);
    await expect(page.locator('[class*="opError"]:visible').first()).toContainText('OpenCLI 退出码 1');
    await page.screenshot({ path: `${evidenceDir}/desktop-1440-narrated-expanded.png` });
    const axeNarrated = await audit(page, 'narrated-expanded', testInfo);
    expect(axeNarrated.map((violation) => violation.id)).toEqual([]);

    writeFileSync(`${evidenceDir}/narrated-desktop.json`, JSON.stringify({
      project: testInfo.project.name,
      summary: '已完成 8 步 · 13 个操作 · 2 个失败 · 58 s',
      midTexts: 7, deepThinks: 3, batchHeads: 7,
      step1Order: await flowOrder(page, 1),
      thinkBodyVisible: await thinkBody.isVisible(),
      consoleErrors,
    }, null, 2), 'utf8');
    expect(consoleErrors).toEqual([]);
  });

  test('旧回放无 stepNo：降级说明 + 操作列表，无组/聚合/步数，T-510 原因可见，axe', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', '旧回放桌面状态在 desktop project 采集。');
    const consoleErrors = collectConsoleErrors(page);
    installT515Contract(page);
    await openSession(page, SESSION_LEGACY);

    const summary = page.getByTestId('run-summary');
    await expect(summary).toContainText('已完成 6 个操作 · 1 个失败 · 21 s');
    await expect(summary).not.toContainText(/步|轮/u);
    await expect(page.getByTestId('process-region')).toBeVisible();
    await expect(page.getByRole('note')).toContainText('这段回放没有轮次信息，按操作列表显示');
    await expect(page.getByTestId('batch-head')).toHaveCount(0);
    await expect(page.getByTestId('failure-agg')).toHaveCount(0);
    await expect(page.getByTestId('only-failed')).toHaveCount(0);
    await expect(page.getByTestId('deep-think')).toHaveCount(0);
    await expect(page.getByTestId('tool-group')).toHaveCount(2);
    await expect(page.locator('[data-testid^="tool-step-"]:visible')).toHaveCount(0);
    const processText = await page.getByTestId('process-region').innerText();
    expect(processText).toContain('我先看一下工作区文件。');
    expect(processText).toContain('现在读取目标页面。');
    expect(processText).not.toMatch(/第\s*0\s*步/u);
    expect(processText).not.toContain(OBSERVATION_MARKER);
    await scrollChatToTop(page);
    await page.screenshot({ path: `${evidenceDir}/desktop-1440-legacy.png` });

    await page.getByTestId('tool-group').nth(1).click();
    await expect(page.locator('[data-testid^="tool-step-"]:visible')).toHaveCount(4);
    await expect(page.locator('[class*="opError"]:visible').first()).toContainText("unknown option '-f'");
    await waitNoOverflow(page);
    await page.screenshot({ path: `${evidenceDir}/desktop-1440-legacy-expanded.png` });
    const axeLegacy = await audit(page, 'legacy-expanded', testInfo);
    expect(axeLegacy.map((violation) => violation.id)).toEqual([]);

    writeFileSync(`${evidenceDir}/legacy-desktop.json`, JSON.stringify({
      project: testInfo.project.name,
      summary: '已完成 6 个操作 · 1 个失败 · 21 s',
      legacyGroups: 2,
      expandedToolRows: 4,
      consoleErrors,
    }, null, 2), 'utf8');
    expect(consoleErrors).toEqual([]);
  });

  test('390 窄屏：无横向溢出、触控 ≥40px、键盘/聚合/展开/axe（沉默 65 + narrated + 旧回放）', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', '390 状态在 mobile project 采集。');
    const consoleErrors = collectConsoleErrors(page);
    installT515Contract(page);

    // 沉默 65 步
    await openSession(page, SESSION_SILENT);
    await expect(page.getByTestId('run-summary')).toContainText('已完成 65 步 · 128 个操作 · 36 个失败 · 446 s');
    await expect(page.getByTestId('batch-head')).toHaveCount(64);
    await expect(page.locator('[data-testid^="tool-step-"]')).toHaveCount(0);
    const mobileSummaryParts = await summaryParts(page);
    expect(mobileSummaryParts.length).toBeGreaterThan(0);
    expect(mobileSummaryParts.filter((part) => part.clipped)).toEqual([]);
    await scrollChatToTop(page);
    await waitNoOverflow(page);
    const defaultTargets = await touchTargets(page);
    expect(defaultTargets.length).toBeGreaterThan(0);
    expect(defaultTargets.filter((target) => target.height < 40)).toEqual([]);
    await page.screenshot({ path: `${evidenceDir}/mobile-390-silent65-default.png` });
    const silentOverflow = await overflow(page);
    const axeMobileDefault = await audit(page, 'silent65-default', testInfo);
    expect(axeMobileDefault.map((violation) => violation.id)).toEqual([]);

    const firstHead = page.getByTestId('batch-head').first();
    await firstHead.click();
    await expect(firstHead).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('[data-testid^="tool-step-"]')).toHaveCount(2);
    await waitNoOverflow(page);
    await page.screenshot({ path: `${evidenceDir}/mobile-390-silent65-expanded.png` });
    await firstHead.click();

    const elementPill = page.getByRole('button', { name: '元素未找到/隐藏 ×13，查看受影响的批次' });
    await elementPill.click();
    const locator = page.getByRole('region', { name: '元素未找到/隐藏受影响的批次' });
    await expect(locator).toBeVisible();
    await expect(page.getByTestId('locator-item')).toHaveCount(8);
    await waitNoOverflow(page);
    const locatorTargets = await touchTargets(page);
    expect(locatorTargets.filter((target) => target.height < 40)).toEqual([]);
    expect(locatorTargets.filter((target) => target.testid === 'locator-item').length).toBe(8);
    await page.screenshot({ path: `${evidenceDir}/mobile-390-silent65-locator.png` });
    const locatorOverflow = await overflow(page);
    const axeMobileLocator = await audit(page, 'silent65-locator', testInfo);
    expect(axeMobileLocator.map((violation) => violation.id)).toEqual([]);

    const firstLocatorItem = page.getByTestId('locator-item').first();
    const locateStep = Number(await firstLocatorItem.getAttribute('data-locate-step'));
    await firstLocatorItem.click();
    await expect(page.getByTestId('failure-locator')).toHaveCount(0);
    const locatedHead = page.locator(`[data-testid="batch-head"][data-batch-key="step-${locateStep}"]`);
    await expect(locatedHead).toBeVisible();
    await expect(locatedHead).toHaveAttribute('aria-expanded', 'true');
    await expect(locatedHead).toBeFocused();
    await expect(page.getByTestId('loc-status')).toHaveText(`已定位到步骤 ${locateStep}`);
    await waitNoOverflow(page);
    await page.screenshot({ path: `${evidenceDir}/mobile-390-silent65-located.png` });

    await page.getByTestId('only-failed').click();
    await expect(page.getByTestId('only-failed')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('batch-head')).toHaveCount(36);
    await waitNoOverflow(page);
    await page.screenshot({ path: `${evidenceDir}/mobile-390-silent65-only-failed.png` });
    await page.getByTestId('only-failed').click();
    await expect(page.getByTestId('batch-head')).toHaveCount(64);

    await page.getByTestId('jump-to-answer').click();
    await expect(page.getByTestId('final-answer')).toBeFocused();
    await page.screenshot({ path: `${evidenceDir}/mobile-390-silent65-jump-answer.png` });

    // narrated 8 步
    await openSession(page, SESSION_NARRATED);
    await expect(page.getByTestId('run-summary')).toContainText('已完成 8 步 · 13 个操作 · 2 个失败 · 58 s');
    await expect(page.getByTestId('deep-think')).toHaveCount(3);
    await expect(page.getByTestId('batch-head')).toHaveCount(7);
    expect((await summaryParts(page)).filter((part) => part.clipped)).toEqual([]);
    await scrollChatToTop(page);
    await waitNoOverflow(page);
    const narratedTargets = await touchTargets(page);
    expect(narratedTargets.filter((target) => target.height < 40)).toEqual([]);
    await page.screenshot({ path: `${evidenceDir}/mobile-390-narrated-default.png` });
    const firstThinkToggle = page.getByTestId('deep-think-toggle').first();
    await firstThinkToggle.click();
    await expect(firstThinkToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('region', { name: '深度思考内容' }).first()).toBeVisible();
    await waitNoOverflow(page);
    await page.screenshot({ path: `${evidenceDir}/mobile-390-narrated-expanded.png` });
    const narratedOverflow = await overflow(page);
    const axeMobileNarrated = await audit(page, 'narrated-expanded', testInfo);
    expect(axeMobileNarrated.map((violation) => violation.id)).toEqual([]);

    // 旧回放
    await openSession(page, SESSION_LEGACY);
    await expect(page.getByTestId('run-summary')).toContainText('已完成 6 个操作 · 1 个失败 · 21 s');
    await expect(page.getByRole('note')).toContainText('这段回放没有轮次信息，按操作列表显示');
    await expect(page.getByTestId('batch-head')).toHaveCount(0);
    expect((await summaryParts(page)).filter((part) => part.clipped)).toEqual([]);
    await scrollChatToTop(page);
    await waitNoOverflow(page);
    await page.screenshot({ path: `${evidenceDir}/mobile-390-legacy.png` });
    await page.getByTestId('tool-group').nth(1).click();
    await expect(page.locator('[data-testid^="tool-step-"]:visible')).toHaveCount(4);
    await expect(page.locator('[class*="opError"]:visible').first()).toContainText("unknown option '-f'");
    await waitNoOverflow(page);
    await page.screenshot({ path: `${evidenceDir}/mobile-390-legacy-expanded.png` });
    const legacyOverflow = await overflow(page);

    writeFileSync(`${evidenceDir}/mobile-390.json`, JSON.stringify({
      project: testInfo.project.name,
      viewport: { width: 390, height: 844 },
      silent65: {
        overflow: silentOverflow,
        locatorOverflow,
        summaryParts: mobileSummaryParts,
        locateStep,
        defaultTargets,
        locatorTargets,
      },
      narrated: { overflow: narratedOverflow, targets: narratedTargets },
      legacy: { overflow: legacyOverflow },
      consoleErrors,
    }, null, 2), 'utf8');
    expect(consoleErrors).toEqual([]);
  });
});
