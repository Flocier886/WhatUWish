import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/**
 * T-06 W3 验证配置：Java 18095 / 前端 15175。
 * 不使用其他窗口已占用的 18093/15174/18084，也不使用 W5 的 18092/18083。
 */
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
const browserOverride = executablePath ? { launchOptions: { executablePath } } : {};
const apiBaseUrl = process.env.T06_API_BASE_URL ?? 'http://127.0.0.1:18095';
const frontendUrl = process.env.T06_FRONTEND_URL ?? 'http://127.0.0.1:15175';

export default defineConfig({
  testDir: '.',
  timeout: 240_000,
  expect: { timeout: 20_000 },
  reporter: [['list'], ['html', { outputFolder: '../../docs/evidence/T-20261205-06-w3/playwright-report', open: 'never' }]],
  workers: 1,
  use: {
    baseURL: frontendUrl,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], ...browserOverride, viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: 'npm run dev -- --port 15175 --strictPort',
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
