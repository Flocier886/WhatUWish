import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const OUT = process.env.SHOT_DIR || 'C:/Users/30577/AppData/Local/Temp/ui-shots';
mkdirSync(OUT, { recursive: true });

const loginName = process.env.UI_LOGIN;
const password = process.env.UI_PASSWORD || 'UiVerify2026!';
if (!loginName) throw new Error('UI_LOGIN is required');

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });

await page.goto('http://127.0.0.1:5173', { waitUntil: 'networkidle' });
await page.locator('input[name="loginName"]').fill(loginName);
await page.locator('input[name="password"]').fill(password);
await page.getByRole('button', { name: '登录', exact: true }).click();
await page.waitForSelector('.wb-app', { timeout: 20000 });
await page.waitForTimeout(800);

await page.locator('#task-input').fill('用三句话说明这个工作台能帮我做什么。');
await page.getByRole('button', { name: '发送消息' }).click();
await page.waitForTimeout(6000);
await page.screenshot({ path: `${OUT}/12-run-streaming.png` });
await page.waitForTimeout(12000);
await page.screenshot({ path: `${OUT}/13-run-done.png` });

// open inspector to inspect activity
const toggle = page.getByRole('button', { name: '打开检查器' });
if (await toggle.count()) {
  await toggle.click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/14-run-inspector.png` });
}

console.log(JSON.stringify({ errors }, null, 2));
await browser.close();
