import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/**
 * T-20261229-515 过程流可读性（方向 C）独立 Playwright 配置：
 * 真实前端 + Vite，契约层拦截后端 API，不写 MySQL；端口独立便于 W1/W5 复跑。
 */
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
const browserOverride = executablePath ? { launchOptions: { executablePath } } : {};
const frontendUrl = process.env.T515_FRONTEND_URL ?? 'http://127.0.0.1:15215';

export default defineConfig({
  testDir: '.',
  testMatch: ['t515-process-flow.spec.ts'],

  timeout: 120_000,
  expect: { timeout: 12_000 },
  reporter: [['list']],
  workers: 1,
  use: { actionTimeout: 10000, baseURL: frontendUrl, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], ...browserOverride, viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { ...browserOverride, viewport: { width: 390, height: 844 }, hasTouch: true } },
  ],
  webServer: {
    command: 'npm run dev -- --port 15215 --strictPort',
    url: frontendUrl,
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    reuseExistingServer: true,
    timeout: 60_000,
    env: { ...process.env },
  },
});
