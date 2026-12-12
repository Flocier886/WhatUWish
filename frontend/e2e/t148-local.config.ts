import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/** T-20261212-148 本地取证配置：独立 15148 前端 + 契约路由 18148，不启动真实后端。 */
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
const browserOverride = executablePath ? { launchOptions: { executablePath } } : {};
const frontendUrl = process.env.T148_FRONTEND_URL ?? 'http://127.0.0.1:15148';

export default defineConfig({
  testDir: '.',
  testMatch: 't148-run-supersession.spec.ts',
  timeout: 90_000,
  expect: { timeout: 12_000 },
  reporter: [['list']],
  workers: 1,
  use: { baseURL: frontendUrl, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop-1440', use: { ...devices['Desktop Chrome'], ...browserOverride, viewport: { width: 1440, height: 900 } } },
    { name: 'desktop-1024', use: { ...devices['Desktop Chrome'], ...browserOverride, viewport: { width: 1024, height: 768 } } },
    { name: 'mobile-390', use: { ...browserOverride, viewport: { width: 390, height: 844 }, hasTouch: true } },
  ],
  webServer: {
    command: 'npm run dev -- --port 15148 --strictPort',
    url: frontendUrl,
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    reuseExistingServer: true,
    timeout: 60_000,
    env: { ...process.env, VITE_AGENT_API_BASE_URL: 'http://127.0.0.1:18148' },
  },
});
