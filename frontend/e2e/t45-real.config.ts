import { defineConfig, devices } from '@playwright/test';

/**
 * T-45 独立真实 E2E 配置：只跑 main-journey-real.spec.ts 的 desktop 1440x900。
 *
 * - 不启动 webServer，不依赖/重启共享 5173；前端地址由 E2E_FRONTEND_URL 注入
 *   （默认 http://127.0.0.1:15179，需由 runbook 启动的隔离 Vite 提供）。
 * - 账号通过 E2E_LOGIN_NAME / E2E_PASSWORD 注入（见 tools/e2e/create-e2e-account.mjs）。
 * - 共享 frontend/playwright.config.ts 不受影响。
 */
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
const browserOverride = executablePath ? { launchOptions: { executablePath } } : {};
const frontendUrl = process.env.E2E_FRONTEND_URL ?? 'http://127.0.0.1:15179';

export default defineConfig({
  testDir: '.',
  testMatch: /main-journey-real\.spec\.ts/,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  workers: 1,
  use: {
    baseURL: frontendUrl,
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
  ],
});
