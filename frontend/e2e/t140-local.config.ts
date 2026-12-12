import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/** T-20261212-140 本地取证：独立 15140 前端 + 契约路由 18140，不启动真实后端。 */
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
const browserOverride = executablePath ? { launchOptions: { executablePath } } : {};
const frontendUrl = process.env.T140_FRONTEND_URL ?? 'http://127.0.0.1:15140';

export default defineConfig({
  testDir: '.',
  testMatch: 't140-rich-code-diff.spec.ts',
  timeout: 120_000,
  expect: { timeout: 12_000 },
  reporter: [['list']],
  workers: 1,
  use: { baseURL: frontendUrl, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop-1440', use: { ...devices['Desktop Chrome'], ...browserOverride, viewport: { width: 1440, height: 900 } } },
    { name: 'mobile-390', use: { ...browserOverride, viewport: { width: 390, height: 844 }, hasTouch: true } },
  ],
  webServer: {
    command: 'npm run dev -- --port 15140 --strictPort',
    url: frontendUrl,
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    reuseExistingServer: true,
    timeout: 60_000,
    env: { ...process.env, VITE_AGENT_API_BASE_URL: 'http://127.0.0.1:18140' },
  },
});
