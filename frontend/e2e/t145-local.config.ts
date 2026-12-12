import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/** T-20261212-145 本地取证配置：独立 15145 前端 + 契约路由 18145，不启动真实后端。 */
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
const browserOverride = executablePath ? { launchOptions: { executablePath } } : {};
const frontendUrl = process.env.T145_FRONTEND_URL ?? 'http://127.0.0.1:15145';

export default defineConfig({
  testDir: '.',
  testMatch: 't145-artifact-versions.spec.ts',
  timeout: 120_000,
  expect: { timeout: 12_000 },
  reporter: [['list']],
  workers: 1,
  use: { baseURL: frontendUrl, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop-1440', use: { ...devices['Desktop Chrome'], ...browserOverride, viewport: { width: 1440, height: 900 } } },
    { name: 'desktop-1024', use: { ...devices['Desktop Chrome'], ...browserOverride, viewport: { width: 1024, height: 900 } } },
    { name: 'mobile-390', use: { ...browserOverride, viewport: { width: 390, height: 844 }, hasTouch: true } },
  ],
  webServer: {
    command: 'npm run dev -- --port 15145 --strictPort',
    url: frontendUrl,
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    reuseExistingServer: true,
    timeout: 60_000,
    env: { ...process.env, VITE_AGENT_API_BASE_URL: 'http://127.0.0.1:18145' },
  },
});
