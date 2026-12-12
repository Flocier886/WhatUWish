import { expect, test, type Page, type Route, type TestInfo } from '@playwright/test';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * T-20261212-140 W1 契约取证：真实前端 + 契约路由，不启动 Java/Python，不写 MySQL。
 * 覆盖 code、多文件 diff、解析失败降级、1440/390 无横向溢出与 axe serious/critical=0。
 */

const API_ORIGIN = process.env.E2E_API_ORIGIN ?? 'http://127.0.0.1:18140';
const FRONTEND_ORIGIN = process.env.T140_FRONTEND_URL ?? 'http://127.0.0.1:15140';
const EVIDENCE_DIR = fileURLToPath(new URL('../../docs/evidence/T-20261212-140/', import.meta.url));
const SHOTS_DIR = `${EVIDENCE_DIR}shots`;
mkdirSync(SHOTS_DIR, { recursive: true });

const require = createRequire(import.meta.url);
const axePath = require.resolve('axe-core/axe.min.js');

const SESSION_ID = 't140-session';
const AGENT_ID = 't140-agent';
const RUN_ID = 't140-run';
const OCCURRED_AT = '2026-12-12T10:00:00.000Z';

const ART = {
  code: 't140-art-code',
  diff: 't140-art-diff',
  broken: 't140-art-broken',
} as const;

const CODE_TEXT = [
  '// T-140 代码产物',
  'const answer: number = 42;',
  'export function summarize(items: string[]): string {',
  '  return items.join(" + ");',
  '}',
].join('\n');

const DIFF_TEXT = [
  '--- a/src/main.ts',
  '+++ b/src/main.ts',
  '@@ -1,3 +1,3 @@',
  ' const a = 1;',
  '-const b = 2;',
  '+const b = 3;',
  ' const c = 4;',
  '--- a/docs/readme.md',
  '+++ b/docs/readme.md',
  '@@ -1 +1,2 @@',
  ' # Readme',
  '+new line from T-140',
].join('\n');

const BROKEN_TEXT = '这不是 unified diff，只是一段说明文本。';

interface ArtifactSpec {
  artifactId: string;
  name: string;
  kind: 'code' | 'text';
  size: number;
  params?: Record<string, unknown>;
}

const ARTIFACTS: ArtifactSpec[] = [
  { artifactId: ART.code, name: 'main.ts', kind: 'code', size: Buffer.byteLength(CODE_TEXT), params: { language: 'ts' } },
  { artifactId: ART.diff, name: 'changes.diff', kind: 'text', size: Buffer.byteLength(DIFF_TEXT) },
  { artifactId: ART.broken, name: 'broken.diff', kind: 'text', size: Buffer.byteLength(BROKEN_TEXT) },
];

function artifactPayload(spec: ArtifactSpec) {
  return {
    artifactId: spec.artifactId,
    reference: `artifact:${spec.artifactId}`,
    name: spec.name,
    artifactType: 'file',
    mimeType: 'text/plain',
    size: spec.size,
    visibility: 'VISIBLE',
    accessState: 'AVAILABLE',
    previewSupported: true,
    downloadSupported: true,
    preview: { kind: spec.kind, schemaVersion: 'v1', ...(spec.params ? { params: spec.params } : {}) },
    sourceToolInvocationId: 't140-tool',
    sourceStage: 'workspace_write',
    view: {
      schemaVersion: 'v1',
      artifactId: spec.artifactId,
      reference: `artifact:${spec.artifactId}`,
      name: spec.name,
      artifactType: 'file',
      mimeType: 'text/plain',
      size: spec.size,
      visibility: 'VISIBLE',
      primary: spec.artifactId === ART.code,
      relativePath: `outputs/${spec.name}`,
      access: { state: 'AVAILABLE', missingReason: null, missingMessage: null },
      preview: { kind: spec.kind, schemaVersion: 'v1', ...(spec.params ? { params: spec.params } : {}) },
      capabilities: { preview: true, download: true },
      provenance: {
        sourceType: 'workspace_write', sourceName: 'workspace_write',
        toolInvocationId: 't140-tool', toolCallId: 't140-call', stepNo: 1, stage: 'workspace_write',
      },
    },
  };
}

function event(sequence: number, eventType: string, payload: Record<string, unknown>) {
  return {
    schemaVersion: 'v1', eventId: `${RUN_ID}-event-${sequence}`, sequence, eventType, occurredAt: OCCURRED_AT,
    sessionId: SESSION_ID, runId: RUN_ID, requestId: `${RUN_ID}-request`, agentId: AGENT_ID, payload,
  };
}

const REPLAY = {
  runId: RUN_ID, sessionId: SESSION_ID, requestId: `${RUN_ID}-request`, agentId: AGENT_ID,
  task: '审阅代码与补丁。', status: 'COMPLETED', startedAt: OCCURRED_AT, finishedAt: OCCURRED_AT,
  historical: true, summary: '代码与补丁已生成。',
  events: [
    event(1, 'RUN_STARTED', { status: 'RUNNING', task: '审阅代码与补丁。' }),
    ...ARTIFACTS.map((spec, index) => event(index + 2, 'ARTIFACT_CREATED', artifactPayload(spec))),
    event(ARTIFACTS.length + 2, 'RUN_COMPLETED', {
      status: 'COMPLETED', summary: '代码与补丁已生成。',
      artifactIds: ARTIFACTS.map((spec) => spec.artifactId), primaryArtifactId: ART.code,
    }),
  ],
};

function installContract(page: Page) {
  const cors = (route: Route) => {
    const origin = route.request().headers().origin ?? FRONTEND_ORIGIN;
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
    const envelope = (data: unknown, status = 200) => route.fulfill({
      status, contentType: 'application/json', headers, body: JSON.stringify({ code: '0000', data }),
    });

    if (path === '/api/auth/refresh' && method === 'POST') {
      return envelope({
        accessToken: 't140-token', expiresIn: 3600,
        account: { userId: 't140-user', loginName: 't140', nickname: 'T-140', role: 'USER' },
      });
    }
    if (path.endsWith('/runtime-events/agents')) return envelope([{ agentId: AGENT_ID, displayName: '研究分析 Agent', available: true }]);
    if (path.endsWith('/runtime-events/sessions') && method === 'GET') {
      return envelope([{ sessionId: SESSION_ID, title: 'T-140 富代码与 diff', updatedAt: OCCURRED_AT, runCount: 1 }]);
    }
    if (/\/runtime-events\/sessions\/[^/]+$/u.test(path) && method === 'GET') {
      return envelope({
        session: { sessionId: SESSION_ID, title: 'T-140 富代码与 diff', updatedAt: OCCURRED_AT, runCount: 1 },
        replays: [REPLAY], hasMore: false,
      });
    }
    if (/\/runtime-events\/runs\/[^/]+$/u.test(path) && method === 'GET') return envelope(REPLAY);
    if (/\/runtime-events\/sessions\/[^/]+\/desktop-controls$/u.test(path)) return envelope([]);
    if (/\/conversation-files\/sessions\/[^/]+\/files$/u.test(path) && method === 'GET') return envelope([]);
    if (path.endsWith('/browser/status')) return envelope({ connected: false });
    if (path.endsWith('/agent-browser/status')) return envelope({ exists: false });

    const match = path.match(/\/artifacts\/runs\/[^/]+\/([^/]+)\/(preview|download)$/u);
    if (match) {
      const artifactId = decodeURIComponent(match[1]);
      if (match[2] === 'download') {
        return route.fulfill({ status: 200, contentType: 'text/plain', headers, body: 'download' });
      }
      if (artifactId === ART.code) return route.fulfill({ status: 200, contentType: 'text/plain; charset=utf-8', headers, body: CODE_TEXT });
      if (artifactId === ART.diff) return route.fulfill({ status: 200, contentType: 'text/x-diff; charset=utf-8', headers, body: DIFF_TEXT });
      if (artifactId === ART.broken) return route.fulfill({ status: 200, contentType: 'text/plain; charset=utf-8', headers, body: BROKEN_TEXT });
    }
    return route.fulfill({ status: 404, headers, body: '' });
  });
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
  writeFileSync(`${EVIDENCE_DIR}/axe-${testInfo.project.name}-${state}.json`, JSON.stringify({
    state,
    seriousOrCritical: relevant.map((violation) => ({
      id: violation.id, impact: violation.impact, help: violation.help,
      targets: violation.nodes.map((node) => node.target),
    })),
  }, null, 2), 'utf8');
  expect(relevant, `${state} 存在 serious/critical axe 违规`).toEqual([]);
}

async function openArtifacts(page: Page) {
  await page.goto(`/c/${SESSION_ID}?panel=artifacts`);
  const host = page.locator('.wb-inspector-panel');
  await host.waitFor();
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

async function overflow(page: Page, host: ReturnType<Page['locator']>) {
  const pageOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const hostOverflow = await host.evaluate((element) => element.scrollWidth - element.clientWidth);
  return { pageOverflow, hostOverflow };
}

test.describe.configure({ timeout: 120_000 });

test('富代码与 diff：行号/折叠/降级 + 无横向溢出 + axe', async ({ page }, testInfo) => {
  installContract(page);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: FRONTEND_ORIGIN });
  const host = await openArtifacts(page);
  const metrics: Record<string, unknown> = { viewport: testInfo.project.name };

  // code：行号、语言、大小提示、换行与复制
  let viewer = await openRow(host, ART.code);
  const code = viewer.getByTestId('code-renderer');
  await expect(code).toBeVisible();
  await expect(code.getByRole('region', { name: '代码内容' })).toContainText('const answer');
  await expect(code.getByText('ts', { exact: true })).toBeVisible();
  await expect(code.getByText(/\d+ 行/)).toBeVisible();
  await code.getByRole('button', { name: /自动换行/ }).click();
  await expect(code.getByRole('button', { name: /取消换行/ })).toBeVisible();
  await code.getByRole('button', { name: '复制', exact: true }).click();
  await expect(code.getByText('已复制')).toBeVisible();
  metrics.code = await overflow(page, host);
  await page.screenshot({ path: `${SHOTS_DIR}/${testInfo.project.name}-code.png` });
  await audit(page, 'code', testInfo);

  // 多文件 diff：文件导航 + hunk 折叠 + add/del
  await backToList(host);
  viewer = await openRow(host, ART.diff);
  const diff = viewer.getByTestId('diff-renderer');
  await expect(diff).toBeVisible();
  await expect(diff.getByRole('navigation', { name: 'diff 文件导航' })).toBeVisible();
  await expect(diff.getByText('const b = 3;')).toBeVisible();
  await expect(diff.getByText('new line from T-140')).toBeVisible();
  const hunkToggle = diff.getByRole('button', { name: /收起 src\/main\.ts 第 1 段/ });
  await hunkToggle.click();
  await expect(diff.getByRole('button', { name: /展开 src\/main\.ts 第 1 段/ })).toBeVisible();
  await diff.getByRole('button', { name: /展开 src\/main\.ts 第 1 段/ }).click();
  await expect(diff.getByText('const b = 2;')).toBeVisible();
  metrics.diff = await overflow(page, host);
  await page.screenshot({ path: `${SHOTS_DIR}/${testInfo.project.name}-diff.png` });
  await audit(page, 'diff', testInfo);

  // 解析失败：降级为文本并提示，不白屏
  await backToList(host);
  viewer = await openRow(host, ART.broken);
  await expect(viewer.getByText(/无法解析为 unified diff/)).toBeVisible();
  await expect(viewer.getByText(BROKEN_TEXT)).toBeVisible();
  metrics.brokenDiff = await overflow(page, host);
  await page.screenshot({ path: `${SHOTS_DIR}/${testInfo.project.name}-broken-diff.png` });
  await audit(page, 'broken-diff', testInfo);

  expect((metrics.code as { pageOverflow: number }).pageOverflow).toBeLessThanOrEqual(1);
  expect((metrics.code as { hostOverflow: number }).hostOverflow).toBeLessThanOrEqual(1);
  expect((metrics.diff as { pageOverflow: number }).pageOverflow).toBeLessThanOrEqual(1);
  expect((metrics.diff as { hostOverflow: number }).hostOverflow).toBeLessThanOrEqual(1);
  expect((metrics.brokenDiff as { pageOverflow: number }).pageOverflow).toBeLessThanOrEqual(1);
  expect((metrics.brokenDiff as { hostOverflow: number }).hostOverflow).toBeLessThanOrEqual(1);
  writeFileSync(`${EVIDENCE_DIR}/metrics-${testInfo.project.name}.json`, JSON.stringify(metrics, null, 2), 'utf8');
});
