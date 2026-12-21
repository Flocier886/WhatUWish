import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ART, RUN_ID, SESSION_ID, installT134Contract } from './t134-fixture';

/**
 * T-20261212-134 W1：产物工作区深度（会话内浏览器 + 单查看器 + 预览家族）。
 *
 * 契约夹具拦截后端 HTTP；断言搜索/facet/树/打开列表切换器、SVG/视频/音频/JSON/代码/3D、
 * 超限不请求、切回不重复下载、统一错误出口、390 无横向溢出与 axe serious/critical=0。
 */
test.describe.configure({ timeout: 180_000 });

// 系统 Chrome 的 headless 模式默认可能禁用 WebGL；3D 预览使用 SwiftShader 软件渲染。
test.use({
  launchOptions: {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  },
});

const require = createRequire(import.meta.url);
const axePath = require.resolve('axe-core/axe.min.js');
const evidenceDir = process.env.E2E_T134_EVIDENCE_DIR
  ?? fileURLToPath(new URL('../../docs/evidence/T-20261212-134', import.meta.url));

interface AxeViolation {
  id: string;
  impact: string | null;
  help: string;
  nodes: Array<{ target: string[]; html: string }>;
}

async function auditHost(page: Page, state: string, testInfo: TestInfo) {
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
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(`${evidenceDir}/axe-${testInfo.project.name}-${state}.json`, JSON.stringify({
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

async function openArtifacts(page: Page) {
  await page.goto(`/c/${SESSION_ID}?panel=artifacts`);
  const host = page.locator('.wb-inspector-panel');
  await host.waitFor();
  await expect(host.getByRole('searchbox', { name: '搜索产物名称' })).toBeVisible();
  return host;
}

async function clearFilters(host: ReturnType<Page['locator']>) {
  const clear = host.getByRole('button', { name: /清除筛选/ });
  if (await clear.count()) await clear.first().click();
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

test('会话内产物浏览器、六类预览与统一查看器（1440）', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', '主流程在 desktop project 验证。');
  const state = installT134Contract(page);
  const contentRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/v1/artifacts/')) contentRequests.push(request.url());
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  const host = await openArtifacts(page);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });

  await expect(host.getByRole('status').filter({ hasText: '共 8 个产物' })).toBeVisible();
  await expect(host.locator(`[data-artifact-row-id="${ART.markdown}"]`)).toContainText('主产物');
  await mkdirSync(evidenceDir, { recursive: true });
  await page.screenshot({ path: `${evidenceDir}/1440-list.png` });
  await auditHost(page, '1440-list', testInfo);

  // Tab 顺序应与可见工具栏一致，排序菜单 Escape 只收菜单，不关闭宿主。
  const search = host.getByRole('searchbox', { name: '搜索产物名称' });
  await search.focus();
  for (const name of ['列表', '路径树']) {
    await page.keyboard.press('Tab');
    await expect(host.getByRole('button', { name, exact: true })).toBeFocused();
  }
  await page.keyboard.press('Tab');
  const sort = host.getByRole('combobox', { name: '排序方式' });
  await expect(sort).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(host.getByRole('option', { name: '默认顺序' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');
  await expect(sort).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Tab');
  await expect(host.getByRole('button', { name: '全部', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(host.getByRole('button', { name: '全部', exact: true })).toHaveAttribute('aria-pressed', 'true');

  // 名称搜索 + 清除
  await search.fill('架构');
  await expect(host.getByRole('status').filter({ hasText: '匹配 1 / 8 个产物' })).toBeVisible();
  await expect(host.locator(`[data-artifact-row-id="${ART.svg}"]`)).toBeVisible();
  await expect(host.locator(`[data-artifact-row-id="${ART.markdown}"]`)).toHaveCount(0);
  await clearFilters(host);
  await expect(host.getByRole('status').filter({ hasText: '共 8 个产物' })).toBeVisible();

  // 类型 facet
  await host.getByRole('button', { name: '图片', exact: true }).click();
  await expect(host.getByRole('status').filter({ hasText: '匹配 1 / 8 个产物' })).toBeVisible();
  await expect(host.locator(`[data-artifact-row-id="${ART.svg}"]`)).toBeVisible();
  await host.getByRole('button', { name: '媒体', exact: true }).click();
  await expect(host.getByRole('status').filter({ hasText: '匹配 3 / 8 个产物' })).toBeVisible();
  await expect(host.locator(`[data-artifact-row-id="${ART.huge}"]`)).toBeVisible();
  await clearFilters(host);

  // 排序：按名称 A→Z 与纯函数结果一致，再恢复默认
  const rowNames = await host.locator('[data-artifact-row-id] strong').allTextContents();
  await host.getByRole('combobox', { name: '排序方式' }).click();
  await host.getByRole('option', { name: '按名称' }).click();
  await expect.poll(async () => host.locator('[data-artifact-row-id] strong').allTextContents())
    .toEqual([...rowNames].sort((left, right) => left.localeCompare(right, 'zh-Hans')));
  await host.getByRole('combobox', { name: '排序方式' }).click();
  await host.getByRole('option', { name: '默认顺序' }).click();

  // 列表 / 相对路径树切换（键盘触发）
  const treeButton = host.getByRole('button', { name: /路径树/ });
  await treeButton.focus();
  await page.keyboard.press('Enter');
  const tree = host.getByLabel('产物路径树');
  await expect(tree).toBeVisible();
  await expect(tree.getByRole('button', { name: /outputs/ })).toBeVisible();
  await expect(tree.getByRole('button', { name: /charts/ })).toBeVisible();
  const listButton = host.getByRole('button', { name: /^列表$/ });
  await listButton.focus();
  await page.keyboard.press('Enter');
  await expect(host.getByLabel('产物列表')).toBeVisible();

  // SVG：img 渲染、缩放/适应宽度、源码
  let viewer = await openRow(host, ART.svg);
  await expect(viewer.getByRole('img', { name: /SVG 预览 架构图\.svg/ })).toBeVisible();
  await expect(viewer.getByText('100%')).toBeVisible();
  await viewer.getByRole('button', { name: '放大' }).click();
  await expect(viewer.getByText('125%')).toBeVisible();
  // Vite dev + StrictMode 会让首次挂载 effect 跑两次；记录基线后断言“切回不新增请求”。
  const svgRequestsOnFirstOpen = state.previewRequests[ART.svg];
  expect(svgRequestsOnFirstOpen).toBeGreaterThan(0);
  await viewer.getByRole('button', { name: '适应宽度' }).click();
  await expect(viewer.getByRole('button', { name: '适应宽度' })).toHaveAttribute('aria-pressed', 'true');
  await viewer.getByRole('button', { name: '源码', exact: true }).click();
  await expect(viewer.getByTestId('artifact-source')).toContainText('<svg');
  await viewer.getByRole('button', { name: '预览', exact: true }).click();
  await expect(viewer.getByRole('img', { name: /SVG 预览/ })).toBeVisible();
  await mkdirSync(evidenceDir, { recursive: true });
  await page.screenshot({ path: `${evidenceDir}/1440-viewer-svg.png` });
  await auditHost(page, '1440-viewer-svg', testInfo);

  // 方向 A：复制深链（origin + pathname + panel/artifactId/run），不复制 storageKey 或本地路径
  await viewer.getByRole('button', { name: '复制链接' }).click();
  await expect(viewer.getByTestId('viewer-status')).toHaveText('已复制产物链接');
  const copiedLink = await page.evaluate(() => navigator.clipboard.readText());
  expect(copiedLink).toBe(`${new URL(page.url()).origin}/c/${SESSION_ID}?panel=artifacts&artifactId=${ART.svg}&run=${RUN_ID}`);
  expect(copiedLink).not.toMatch(/storageKey|file:\/\/|outputs\//i);

  // B 单文档 + 打开列表：打开第二个产物后，通过 header「已打开 N」切换器不回列表即可切换；切回不重复请求
  await backToList(host);
  viewer = await openRow(host, ART.markdown);
  await expect(viewer).toContainText('研究报告.md');
  await expect(viewer).toContainText('本会话产物已按类型归档');
  const markdownRequestsOnFirstOpen = state.previewRequests[ART.markdown];
  expect(markdownRequestsOnFirstOpen).toBeGreaterThan(0);
  const openSwitcher = async () => {
    await viewer.getByRole('button', { name: '已打开 2 个产物，打开切换器' }).click();
    const dialog = page.getByRole('dialog', { name: '已打开的产物' });
    await expect(dialog).toBeVisible();
    return dialog;
  };
  let switcher = await openSwitcher();
  await switcher.getByRole('button', { name: /^架构图\.svg/ }).click();
  await expect(viewer).toContainText('架构图.svg');
  expect(state.previewRequests[ART.svg]).toBe(svgRequestsOnFirstOpen);
  switcher = await openSwitcher();
  await switcher.getByRole('button', { name: /^研究报告\.md/ }).click();
  await expect(viewer).toContainText('研究报告.md');
  expect(state.previewRequests[ART.markdown]).toBe(markdownRequestsOnFirstOpen);

  // JSON：树形展开/折叠 + 复制 + 源码
  await backToList(host);
  viewer = await openRow(host, ART.json);
  await expect(viewer.getByText('JSON 树')).toBeVisible();
  await expect(viewer.getByText('"季度指标"')).toBeVisible();
  await viewer.getByRole('button', { name: '折叠 根节点 $，对象，3 个字段' }).click();
  await expect(viewer.getByRole('button', { name: '展开 根节点 $，对象，3 个字段' })).toBeVisible();
  await viewer.getByRole('button', { name: '展开 根节点 $，对象，3 个字段' }).click();
  await expect(viewer.getByRole('button', { name: '折叠 根节点 $，对象，3 个字段' })).toBeVisible();
  await viewer.getByRole('button', { name: '复制', exact: true }).click();
  // 方向 A：JSON 复制同时写按钮反馈与统一状态行；用 role 精确匹配避免与状态行“已复制 JSON”歧义。
  await expect(viewer.getByRole('button', { name: '已复制' })).toBeVisible();
  await expect(viewer.getByTestId('viewer-status')).toHaveText('已复制 JSON');
  await viewer.getByRole('button', { name: '源码', exact: true }).click();
  await expect(viewer.getByTestId('artifact-source')).toContainText('"revenue"');

  // 代码：行号 + 换行 + 复制
  await backToList(host);
  viewer = await openRow(host, ART.code);
  const codeRegion = viewer.getByRole('region', { name: '代码内容' });
  await expect(codeRegion).toContainText('const answer');
  await expect(viewer.getByText('ts', { exact: true }).first()).toBeVisible();
  await viewer.getByRole('button', { name: /自动换行/ }).click();
  await expect(viewer.getByRole('button', { name: /取消换行/ })).toBeVisible();
  await viewer.getByRole('button', { name: '复制', exact: true }).click();
  await expect(viewer.getByRole('button', { name: '已复制' })).toBeVisible();

  // 音频：受控 blob 可播放，时长可读
  await backToList(host);
  viewer = await openRow(host, ART.audio);
  const audio = viewer.getByLabel('音频预览');
  await expect(audio).toBeVisible();
  await expect.poll(() => audio.evaluate((element) => (element as HTMLAudioElement).duration))
    .toBeGreaterThan(0);
  const audioDuration = await audio.evaluate((element) => (element as HTMLAudioElement).duration);
  await audio.evaluate((element) => { (element as HTMLAudioElement).currentTime = 0.5; });
  await expect.poll(() => audio.evaluate((element) => (element as HTMLAudioElement).currentTime))
    .toBeGreaterThan(0);

  // 视频：损坏内容必须落到解码失败出口，可重试/下载
  await backToList(host);
  viewer = await openRow(host, ART.video);
  await expect(viewer.getByLabel('视频预览')).toBeVisible();
  await expect(viewer.getByRole('alert').filter({ hasText: '媒体无法播放' })).toBeVisible();
  await expect(viewer.getByRole('button', { name: /重试/ })).toBeVisible();

  // 3D：懒加载 GenUiModel3D，真实 canvas 或显式失败出口，不允许空白
  await backToList(host);
  viewer = await openRow(host, ART.model3d);
  await expect(viewer.getByRole('img', { name: '3D model' })).toBeVisible();
  await expect.poll(async () => (await viewer.locator('canvas').count())
    + (await viewer.getByText('Failed to load model').count()), { timeout: 30_000 })
    .toBeGreaterThan(0);
  const modelCanvas = await viewer.locator('canvas').count();
  const modelFailed = await viewer.getByText('Failed to load model').count();
  await page.screenshot({ path: `${evidenceDir}/1440-viewer-3d.png` });

  // 超限：方向 A 下载卡（真实上限/大小/原因），不发预览请求，主下载唯一、标题栏返回可达
  await backToList(host);
  viewer = await openRow(host, ART.huge);
  const oversizeCard = viewer.getByTestId('download-card');
  await expect(oversizeCard).toBeVisible();
  await expect(oversizeCard).toHaveAttribute('data-oversize', 'true');
  await expect(oversizeCard).toContainText('文件超过预览上限 64.0 MB，未加载预览。下载后可本地查看。');
  await expect(oversizeCard).toContainText('65.0 MB');
  expect(state.previewRequests[ART.huge]).toBeUndefined();
  await expect(oversizeCard.getByRole('button', { name: '下载文件 超大视频.mp4' })).toBeVisible();
  await expect(oversizeCard.getByRole('button', { name: /返回/ })).toHaveCount(0);
  await expect(viewer.getByRole('button', { name: '全部产物', exact: true })).toBeVisible();

  writeFileSync(`${evidenceDir}/network-log.json`, JSON.stringify({
    contentRequests,
    previewRequests: state.previewRequests,
    copiedLink,
    audioDuration,
    modelCanvas,
    modelFailed,
    viewport: { width: 1440, height: 900 },
  }, null, 2), 'utf8');
});

test('1024 停靠检查器与 390 移动端无横向溢出', async ({ page }, testInfo) => {
  installT134Contract(page);
  if (testInfo.project.name === 'desktop') {
    await page.setViewportSize({ width: 1024, height: 900 });
    const host = await openArtifacts(page);
    await expect(host).toHaveClass(/wb-inspector-panel-docked/);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await mkdirSync(evidenceDir, { recursive: true });
    await page.screenshot({ path: `${evidenceDir}/1024-docked.png` });
    await auditHost(page, '1024-list', testInfo);
    return;
  }

  const host = await openArtifacts(page);
  await mkdirSync(evidenceDir, { recursive: true });
  await page.screenshot({ path: `${evidenceDir}/390-list.png` });
  const pageOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(pageOverflow).toBeLessThanOrEqual(1);
  const hostOverflow = await host.evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(hostOverflow).toBeLessThanOrEqual(1);
  await expect(host.getByRole('button', { name: '图片', exact: true })).toBeVisible();
  await expect(host.getByRole('button', { name: /路径树/ })).toBeVisible();
  await auditHost(page, '390-list', testInfo);

  const viewer = await openRow(host, ART.svg);
  await expect(viewer.getByRole('img', { name: /SVG 预览/ })).toBeVisible();
  await page.screenshot({ path: `${evidenceDir}/390-viewer.png` });
  const viewerOverflow = await viewer.evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(viewerOverflow).toBeLessThanOrEqual(1);
  await auditHost(page, '390-viewer', testInfo);
});
