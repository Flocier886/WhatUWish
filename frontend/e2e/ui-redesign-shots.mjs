import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const OUT = process.env.SHOT_DIR || 'C:/Users/30577/AppData/Local/Temp/ui-shots';
mkdirSync(OUT, { recursive: true });

const loginName = `ui_verify_${Date.now().toString().slice(-8)}`;
const password = 'UiVerify2026!';

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const errors = [];
page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
page.on('pageerror', (error) => errors.push(String(error)));

await page.goto('http://127.0.0.1:5173', { waitUntil: 'networkidle' });
await page.screenshot({ path: `${OUT}/01-auth.png` });

await page.getByRole('tab', { name: '注册' }).click();
await page.locator('input[name="loginName"]').fill(loginName);
await page.locator('input[name="nickname"]').fill('界面验证');
await page.locator('input[name="password"]').fill(password);
await page.getByRole('button', { name: '创建账号' }).click();

await page.waitForSelector('.wb-app', { timeout: 20000 });
await page.waitForTimeout(1200);
await page.screenshot({ path: `${OUT}/02-empty.png` });

// Composer tools panel
await page.getByRole('button', { name: '更多操作' }).click();
await page.waitForTimeout(300);
await page.screenshot({ path: `${OUT}/03-tools.png` });
await page.keyboard.press('Escape');

// Agent menu
const agentChip = page.locator('.agent-picker .wb-chip');
if (await agentChip.count()) {
  await agentChip.click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/04-agents.png` });
  await page.keyboard.press('Escape');
}

// Settings popover
await page.getByRole('button', { name: '运行设置' }).click();
await page.waitForTimeout(300);
await page.screenshot({ path: `${OUT}/05-settings.png` });
await page.keyboard.press('Escape');

// Account menu
await page.getByRole('button', { name: '账号菜单' }).click();
await page.waitForTimeout(300);
await page.screenshot({ path: `${OUT}/06-account.png` });
await page.keyboard.press('Escape');

// Inspector
await page.getByRole('button', { name: '打开检查器' }).click();
await page.waitForTimeout(500);
await page.screenshot({ path: `${OUT}/07-inspector.png` });
await page.getByRole('button', { name: '关闭检查器' }).click();

// Image mode
await page.getByRole('button', { name: /图片生成/ }).click();
await page.waitForTimeout(800);
await page.screenshot({ path: `${OUT}/08-image.png` });
await page.getByRole('button', { name: '对话', exact: true }).click();

// Typed composer state
await page.locator('#task-input').fill('帮我整理一份本周的学习计划，并给出可执行的检查清单。');
await page.waitForTimeout(200);
await page.screenshot({ path: `${OUT}/09-typed.png` });

// Mobile
const mobile = await context.newPage();
await mobile.setViewportSize({ width: 390, height: 844 });
await mobile.goto('http://127.0.0.1:5173', { waitUntil: 'networkidle' });
await mobile.waitForTimeout(800);
await mobile.screenshot({ path: `${OUT}/10-mobile.png` });
await mobile.getByRole('button', { name: '打开会话导航' }).click();
await mobile.waitForTimeout(400);
await mobile.screenshot({ path: `${OUT}/11-mobile-nav.png` });

console.log(JSON.stringify({ loginName, password, errors, out: OUT }, null, 2));
await browser.close();
