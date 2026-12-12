import { expect, test, type Page, type Route, type TestInfo } from '@playwright/test';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * T-20261212-145 W1 真实浏览器取证：产物版本历史入口、只读预览、恢复确认。
 * 只注入契约路由，不依赖 Java/Python 服务，不读写 MySQL。
 */

const API_ORIGIN = process.env.E2E_API_ORIGIN ?? 'http://127.0.0.1:18145';
const FRONTEND_ORIGIN = process.env.T145_FRONTEND_URL ?? 'http://127.0.0.1:15145';
const EVIDENCE_DIR = fileURLToPath(new URL('../../docs/evidence/T-20261212-145/', import.meta.url));
const SHOTS_DIR = `${EVIDENCE_DIR}shots`;
mkdirSync(SHOTS_DIR, { recursive: true });

const require = createRequire(import.meta.url);
const axePath = require.resolve('axe-core/axe.min.js');

const SESSION_ID = 't145-session';
const AGENT_ID = 't145-agent';
const RUN_ID = 't145-run';
const ART_ID = 't145-art-versioned';
const OCCURRED_AT = '2026-12-12T10:00:00.000Z';

const VERSION = {
  v1: 'ver-1-a1a1a1a1a1a1',
  v2: 'ver-2-b2b2b2b2b2b2',
  v3: 'ver-cur-c3c3c3c3c3c3',
  restored: 'ver-cur-a1a1a1a1a1a1',
} as const;

function versionItem(id: string, index: number, current: boolean, size: number) {
  return {
    versionId: id,
    index,
    createdAt: `2026-12-12T09:0${Math.min(index, 9)}:00.000Z`,
    size,
    ...(current ? { sourceToolName: 'workspace_write' } : {}),
    current,
  };
}

function versionsFor(current: 'v3' | 'v1') {
  if (current === 'v1') {
    return [
      versionItem(VERSION.v1, 1, false, 100),
      versionItem(VERSION.v2, 2, false, 110),
      versionItem(VERSION.v3, 3, false, 120),
      versionItem(VERSION.restored, 4, true, 100),
    ];
  }
  return [
    versionItem(VERSION.v1, 1, false, 100),
    versionItem(VERSION.v2, 2, false, 110),
    versionItem(VERSION.v3, 3, true, 120),
  ];
}

function artifactView(current: 'v3' | 'v1', includeVersionReadModel = true) {
  const versions = versionsFor(current);
  return {
    schemaVersion: 'artifact.view.v1',
    artifactId: ART_ID,
    reference: `artifact:${ART_ID}`,
    name: '研究报告.md',
    artifactType: 'report',
    mimeType: 'text/markdown',
    size: current === 'v1' ? 100 : 120,
    summary: '产物版本历史取证',
    visibility: 'VISIBLE',
    primary: true,
    relativePath: 'outputs/report.md',
    access: { state: 'AVAILABLE', missingReason: null, missingMessage: null },
    preview: { kind: 'markdown', schemaVersion: 'v1' },
    capabilities: { preview: true, download: true },
    provenance: {
      sourceType: 'tool_output', sourceName: 'workspace_write',
      toolInvocationId: 't145-tool', toolCallId: 't145-call', stepNo: 1, stage: 'workspace_write',
    },
    // 真实 RuntimeEventMapper.fromLive 不在 ARTIFACT_CREATED 视图里附版本读模型；
    // 主旅程必须靠 /versions 静默发现入口。
    ...(includeVersionReadModel ? {
      versionCount: versions.length,
      currentVersionId: current === 'v1' ? VERSION.restored : VERSION.v3,
      versions,
    } : {}),
  };
}

function artifactPayload(current: 'v3' | 'v1') {
  const view = artifactView(current, false);
  return {
    artifactId: ART_ID,
    reference: `artifact:${ART_ID}`,
    name: '研究报告.md',
    artifactType: 'report',
    mimeType: 'text/markdown',
    size: current === 'v1' ? 100 : 120,
    visibility: 'VISIBLE',
    accessState: 'AVAILABLE',
    previewSupported: true,
    downloadSupported: true,
    preview: { kind: 'markdown', schemaVersion: 'v1' },
    sourceToolInvocationId: 't145-tool',
    sourceStage: 'workspace_write',
    view,
  };
}

function event(sequence: number, eventType: string, payload: Record<string, unknown>) {
  return {
    schemaVersion: 'v1',
    eventId: `${RUN_ID}-event-${sequence}`,
    sequence,
    eventType,
    occurredAt: OCCURRED_AT,
    sessionId: SESSION_ID,
    runId: RUN_ID,
    requestId: `${RUN_ID}-request`,
    agentId: AGENT_ID,
    payload,
  };
}

function replay(current: 'v3' | 'v1') {
  return {
    runId: RUN_ID, sessionId: SESSION_ID, requestId: `${RUN_ID}-request`, agentId: AGENT_ID,
    task: '生成可迭代的研究报告。', status: 'COMPLETED', startedAt: OCCURRED_AT, finishedAt: OCCURRED_AT,
    historical: true, summary: '产物已生成。',
    events: [
      event(1, 'RUN_STARTED', { status: 'RUNNING', task: '生成可迭代的研究报告。' }),
      event(2, 'ARTIFACT_CREATED', artifactPayload(current)),
      event(3, 'RUN_COMPLETED', {
        status: 'COMPLETED', summary: '产物已生成。', artifactIds: [ART_ID], primaryArtifactId: ART_ID,
      }),
    ],
  };
}

const CURRENT_TEXT = {
  v3: '# 当前版本 v3\n\n这是当前生效的内容。',
  v1: '# 当前版本 v1\n\n已恢复到最初版本。',
} as const;

const HISTORY_TEXT = {
  [VERSION.v1]: '# 历史版本 v1\n\n这是最初的内容。',
  [VERSION.v2]: '# 历史版本 v2\n\n这是中间版本。',
  [VERSION.v3]: '# 历史版本 v3\n\n这是上一版内容。',
} as const;

interface ContractState {
  current: 'v3' | 'v1';
  listCalls: number;
  restoreCalls: Array<{ versionId: string; method: string }>;
  previewRequests: Record<string, number>;
  contentRequests: string[];
}

function envelope(data: unknown) {
  return JSON.stringify({ code: '0000', data });
}

function installContract(page: Page): ContractState {
  const state: ContractState = {
    current: 'v3', listCalls: 0, restoreCalls: [], previewRequests: {}, contentRequests: [],
  };

  const cors = (route: Route) => {
    const origin = route.request().headers().origin ?? FRONTEND_ORIGIN;
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization,Content-Type,Accept',
      'Access-Control-Expose-Headers': 'X-Run-Id, X-Request-Id, X-Trace-Id',
    };
  };

  void page.route(`${API_ORIGIN}/api/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const method = request.method();
    const headers = cors(route);
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const json = (data: unknown, status = 200) => route.fulfill({
      status, contentType: 'application/json', headers, body: envelope(data),
    });

    if (pathname === '/api/auth/refresh' && method === 'POST') {
      return json({
        accessToken: 't145-contract-token', expiresIn: 3600,
        account: { userId: 't145-user', loginName: 't145', nickname: 'T-145 契约用户', role: 'USER' },
      });
    }
    if (pathname === '/api/v1/runtime-events/agents') {
      return json([{ agentId: AGENT_ID, displayName: '研究分析 Agent', available: true }]);
    }
    if (pathname === '/api/v1/runtime-events/sessions' && method === 'GET') {
      return json([{ sessionId: SESSION_ID, title: 'T-145 产物版本历史', updatedAt: OCCURRED_AT, runCount: 1 }]);
    }
    if (new RegExp(`^/api/v1/runtime-events/sessions/${SESSION_ID}$`).test(pathname) && method === 'GET') {
      return json({
        session: { sessionId: SESSION_ID, title: 'T-145 产物版本历史', updatedAt: OCCURRED_AT, runCount: 1 },
        replays: [replay(state.current)], hasMore: false,
      });
    }
    if (new RegExp(`^/api/v1/runtime-events/runs/${RUN_ID}$`).test(pathname) && method === 'GET') {
      return json(replay(state.current));
    }
    if (/\/runtime-events\/sessions\/[^/]+\/desktop-controls$/.test(pathname)) return json([]);
    if (/\/runtime-events\/sessions\/[^/]+\/user-inputs$/.test(pathname)) return json([]);
    if (/\/runtime-events\/runs\/[^/]+\/user-inputs$/.test(pathname)) return json([]);
    if (/\/conversation-files\/sessions\/[^/]+\/files$/.test(pathname) && method === 'GET') return json([]);
    if (pathname.endsWith('/browser/status')) return json({ connected: false });
    if (pathname.endsWith('/agent-browser/status')) return json({ exists: false });

    const base = `/api/v1/artifacts/runs/${RUN_ID}/${ART_ID}`;
    if (pathname === `${base}/versions` && method === 'GET') {
      state.listCalls += 1;
      const versions = versionsFor(state.current);
      return json({
        artifactId: ART_ID,
        currentVersionId: state.current === 'v3' ? VERSION.v3 : VERSION.restored,
        versionCount: versions.length,
        versions,
      });
    }

    const versionPreview = pathname.match(new RegExp(`^${base}/versions/([^/]+)/(preview|download)$`));
    if (versionPreview) {
      const versionId = decodeURIComponent(versionPreview[1]);
      state.contentRequests.push(`${versionPreview[2]} ${versionId}`);
      if (versionPreview[2] === 'download') {
        return route.fulfill({ status: 200, contentType: 'text/markdown', headers, body: '# old download' });
      }
      state.previewRequests[versionId] = (state.previewRequests[versionId] ?? 0) + 1;
      const text = HISTORY_TEXT[versionId as keyof typeof HISTORY_TEXT] ?? '# 历史版本\n\n未知版本。';
      return route.fulfill({ status: 200, contentType: 'text/markdown; charset=utf-8', headers, body: text });
    }

    const restoreMatch = pathname.match(new RegExp(`^${base}/versions/([^/]+)/restore$`));
    if (restoreMatch && method === 'POST') {
      const versionId = decodeURIComponent(restoreMatch[1]);
      state.restoreCalls.push({ versionId, method });
      if (versionId !== VERSION.v1) {
        return route.fulfill({
          status: 409, contentType: 'application/json', headers,
          body: JSON.stringify({
            code: 'VERSION_STALE', info: '版本已变化，请刷新后查看',
            error: { code: 'CONFLICT', message: '版本已变化，请刷新后查看', retryable: false, action: 'REFRESH' },
          }),
        });
      }
      state.current = 'v1';
      return json(artifactView('v1'));
    }

    if (pathname === `${base}/preview` && method === 'GET') {
      state.contentRequests.push('current preview');
      return route.fulfill({
        status: 200, contentType: 'text/markdown; charset=utf-8', headers, body: CURRENT_TEXT[state.current],
      });
    }
    if (pathname === `${base}/download` && method === 'GET') {
      state.contentRequests.push('current download');
      return route.fulfill({ status: 200, contentType: 'text/markdown', headers, body: 'current download' });
    }

    return route.fulfill({ status: 404, headers, body: '' });
  });

  return state;
}

interface AxeViolation {
  id: string;
  impact: string | null;
  help: string;
  nodes: Array<{ target: string[]; html: string }>;
}

async function audit(page: Page, state: string, testInfo: TestInfo) {
  await page.addScriptTag({ path: axePath });
  const result = await page.evaluate(async () => {
    const host = document.querySelector('.wb-inspector-panel');
    const axe = (window as unknown as {
      axe: { run: (context: Element | Document, options: unknown) => Promise<{ violations: AxeViolation[] }> };
    }).axe;
    return axe.run(host ?? document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
      resultTypes: ['violations'],
    });
  });
  const relevant = result.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical');
  writeFileSync(`${EVIDENCE_DIR}axe-${testInfo.project.name}-${state}.json`, JSON.stringify({
    state,
    seriousOrCritical: relevant.map((violation) => ({
      id: violation.id, impact: violation.impact, help: violation.help,
      targets: violation.nodes.map((node) => node.target),
    })),
    all: result.violations.map((violation) => ({
      id: violation.id, impact: violation.impact, help: violation.help,
      targets: violation.nodes.map((node) => node.target),
    })),
  }, null, 2), 'utf8');
  expect(relevant, `${state} 存在 serious/critical axe 违规`).toEqual([]);
}

async function openViewer(page: Page) {
  await page.goto(`/c/${SESSION_ID}?panel=artifacts`);
  const host = page.locator('.wb-inspector-panel');
  await host.waitFor();
  await host.locator(`[data-artifact-row-id="${ART_ID}"]`).click();
  const viewer = host.getByTestId('artifact-viewer-shell');
  await viewer.waitFor();
  await expect(viewer.getByRole('heading', { name: '当前版本 v3' })).toBeVisible();
  return viewer;
}

test.describe.configure({ timeout: 120_000 });

test('产物版本历史：入口、只读预览、恢复确认与刷新', async ({ page }, testInfo) => {
  const state = installContract(page);
  const viewer = await openViewer(page);
  // 事件视图不带版本字段；入口由挂载后的静默 /versions 探测驱动。
  const discoveryListCalls = state.listCalls;
  expect(discoveryListCalls).toBeGreaterThanOrEqual(1);

  const trigger = viewer.getByTestId('artifact-version-trigger');
  await expect(trigger).toHaveAttribute('aria-label', '版本历史，共 3 个版本');
  await trigger.click();
  const panel = viewer.getByTestId('artifact-version-history');
  await expect(panel).toBeVisible();
  const list = panel.getByRole('list', { name: '版本列表' });
  await expect(list.getByRole('listitem')).toHaveCount(3);
  await expect(list.getByRole('listitem').nth(2)).toContainText('当前');
  expect(state.listCalls).toBeGreaterThanOrEqual(1);

  await page.screenshot({ path: `${SHOTS_DIR}/${testInfo.project.name}-history-list.png` });
  await audit(page, 'history-list', testInfo);

  await list.getByRole('button', { name: /版本 1/ }).click();
  const banner = viewer.getByTestId('artifact-history-banner');
  await expect(banner).toContainText('历史版本 · 只读');
  await expect(viewer.getByRole('heading', { name: '历史版本 v1' })).toBeVisible();
  await expect(viewer.getByRole('button', { name: '源码' })).toHaveCount(0);
  expect(state.previewRequests[VERSION.v1]).toBeGreaterThan(0);

  await page.screenshot({ path: `${SHOTS_DIR}/${testInfo.project.name}-history-preview.png` });
  await audit(page, 'history-preview', testInfo);

  const restoreButton = viewer.getByRole('button', { name: '恢复此版本' });
  await restoreButton.click();
  const dialog = page.getByRole('dialog', { name: '恢复到此版本？' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('当前版本会进入历史，不会删除');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(restoreButton).toBeFocused();

  await restoreButton.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '恢复此版本' }).click();
  await expect.poll(() => state.restoreCalls.length).toBe(1);
  expect(state.restoreCalls[0]).toEqual({ versionId: VERSION.v1, method: 'POST' });
  await expect(viewer.getByRole('heading', { name: '当前版本 v1' })).toBeVisible();

  await trigger.click();
  await expect(panel).toBeVisible();
  await expect(list.getByRole('listitem')).toHaveCount(4);
  await expect(list.getByRole('listitem').nth(3)).toContainText('版本 4');
  await expect(list.getByRole('listitem').nth(3)).toContainText('当前');
  await page.screenshot({ path: `${SHOTS_DIR}/${testInfo.project.name}-restored-list.png` });

  await panel.getByRole('button', { name: '关闭版本历史' }).click();
  await expect(panel).toHaveCount(0);
  await expect(viewer.getByRole('heading', { name: '当前版本 v1' })).toBeVisible();
  await page.screenshot({ path: `${SHOTS_DIR}/${testInfo.project.name}-restored.png` });
  await audit(page, 'restored', testInfo);

  const pageOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(pageOverflow).toBeLessThanOrEqual(1);
  const hostOverflow = await page.locator('.wb-inspector-panel').evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(hostOverflow).toBeLessThanOrEqual(1);

  writeFileSync(`${EVIDENCE_DIR}network-log-${testInfo.project.name}.json`, JSON.stringify({
    viewport: testInfo.project.name,
    discoveryListCalls,
    finalListCalls: state.listCalls,
    restoreCalls: state.restoreCalls,
    previewRequests: state.previewRequests,
    contentRequests: state.contentRequests,
    pageOverflow,
    hostOverflow,
  }, null, 2), 'utf8');
});
