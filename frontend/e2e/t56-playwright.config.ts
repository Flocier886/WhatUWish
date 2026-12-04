import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/**
 * T-56 专用 Playwright 配置：前端固定 15174，API 基址固定 Java 18093。
 * 契约层由 page.route 拦截 18093；真实层直接访问 18093。
 * 不使用共享 8091/5173/18081，也不使用 W5 的 18092/18083。
 */
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
const browserOverride = executablePath ? { launchOptions: { executablePath } } : {};
const apiBaseUrl = process.env.T56_API_BASE_URL ?? 'http://127.0.0.1:18093';
const frontendUrl = process.env.T56_FRONTEND_URL ?? 'http://127.0.0.1:15174';

export default defineConfig({
  testDir: '.',
  timeout: 180_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { outputFolder: '../../docs/evidence/T-20261204-56/playwright-report', open: 'never' }]],
  // 系统 Chrome 并发启动在 Windows 上不稳定；顺序执行保证连续 3 次可比。
  workers: 1,
  use: {
    baseURL: frontendUrl,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], ...browserOverride, viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { ...browserOverride, viewport: { width: 390, height: 844 }, hasTouch: true } },
  ],
  webServer: {
    command: 'npm run dev -- --port 15174 --strictPort',
    url: frontendUrl,
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ...process.env,
      VITE_AGENT_API_BASE_URL: apiBaseUrl,
    },
  },
});
