import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
const browserOverride = executablePath ? { launchOptions: { executablePath } } : {};
const frontendUrl = process.env.T404_FRONTEND_URL ?? 'http://127.0.0.1:15204';

export default defineConfig({
  testDir: '.',
  testMatch: ['t404-w4c-capture.spec.ts', 't134-artifact-workspace.spec.ts'],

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
    command: 'npm run dev -- --port 15204 --strictPort',
    url: frontendUrl,
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    reuseExistingServer: true,
    timeout: 60_000,
    env: { ...process.env },
  },
});
