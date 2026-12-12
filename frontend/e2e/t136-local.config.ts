import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/** T-20261212-136 本地取证配置：独立 15136 前端 + 契约路由 18136，不启动真实后端。 */
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
const browserOverride = executablePath ? { launchOptions: { executablePath } } : {};
const frontendUrl = process.env.T136_FRONTEND_URL ?? 'http://127.0.0.1:15136';

export default defineConfig({
  testDir: '.',
  testMatch: 't136-composer-hitl.spec.ts',
  timeout: 90_000,
  expect: { timeout: 12_000 },
  reporter: [['list']],
  workers: 1,
  use: { baseURL: frontendUrl, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], ...browserOverride, viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: 'npm run dev -- --port 15136 --strictPort',
    url: frontendUrl,
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    reuseExistingServer: true,
    timeout: 60_000,
    env: { ...process.env, VITE_AGENT_API_BASE_URL: 'http://127.0.0.1:18136' },
  },
});
