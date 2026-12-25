import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/**
 * 第二层 nightly 使用的 Playwright fixture 配置：只跑无真实账号/后端的 page.route 契约用例，
 * 不启动真实 Java/Python 服务；报告输出到 runner 临时目录（由 workflow 上传为 artifact）。
 */
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
const browserOverride = executablePath ? { launchOptions: { executablePath } } : {};
const outputDir = process.env.PLAYWRIGHT_OUTPUT_DIR
  ?? fileURLToPath(new URL('../test-results', import.meta.url));
const reportDir = process.env.PLAYWRIGHT_REPORT_DIR
  ?? fileURLToPath(new URL('../playwright-report', import.meta.url));
const junitOutput = process.env.PLAYWRIGHT_JUNIT_OUTPUT
  ?? `${outputDir}/junit.xml`;

export default defineConfig({
  testDir: '.',
  testMatch: [
    'main-journey-contract.spec.ts',
    'main-journey-a11y.spec.ts',
    'responsive-console.spec.ts',
  ],
  timeout: 30_000,
  expect: { timeout: 8_000 },
  outputDir,
  reporter: [
    ['list'],
    ['html', { outputFolder: reportDir, open: 'never' }],
    ['junit', { outputFile: junitOutput }],
  ],
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:5173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        ...browserOverride,
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: 'mobile',
      use: { ...browserOverride, viewport: { width: 390, height: 844 }, hasTouch: true },
    },
  ],
  webServer: {
    command: 'npm run dev',
    url: 'http://127.0.0.1:5173',
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
