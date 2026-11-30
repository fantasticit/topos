import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import config from '@/../vitest.config.js';

let server: ViteDevServer;
let browser: Browser;
let page: Page;
beforeAll(async () => {
  if (!process.env.TOPOS_BROWSER_TEST_BASE_URL) {
    server = await createServer({
      root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
      configFile: false,
      resolve: { alias: config.resolve?.alias ?? {} },
      server: { host: '127.0.0.1', port: 0 },
    });
    await server.listen();
  }
  browser = await (process.env.TOPOS_BROWSER_ENGINE === 'webkit' ? webkit : chromium).launch();
  page = await browser.newPage();
});
afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function open(width: number, scheme: string, extra = '') {
  await page.setViewportSize({ width, height: 900 });
  const base = process.env.TOPOS_BROWSER_TEST_BASE_URL ?? server.resolvedUrls!.local[0];
  await page.goto(`${base}test/card-containment.html?scheme=${scheme}${extra}`);
  await page.locator('article').last().waitFor();
}

async function assertContained() {
  const measurements = await page.locator('article').evaluateAll((cards) =>
    cards.map((card) => {
      const bounds = card.getBoundingClientRect();
      const controls = [...card.querySelectorAll('button, input, footer, [role="status"]')];
      return {
        scrollWidth: card.scrollWidth,
        clientWidth: card.clientWidth,
        escaped: controls.filter((control) => {
          const rect = control.getBoundingClientRect();
          return rect.left < bounds.left - 1 || rect.right > bounds.right + 1;
        }).length,
      };
    }),
  );
  expect(measurements).toHaveLength(3);
  for (const measurement of measurements) {
    expect(measurement.scrollWidth).toBeLessThanOrEqual(measurement.clientWidth);
    expect(measurement.escaped).toBe(0);
  }
  const documentWidths = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(documentWidths.scroll).toBeLessThanOrEqual(documentWidths.client);
}

it.each([
  [1280, 'light'],
  [1280, 'dark'],
  [900, 'light'],
  [900, 'dark'],
] as const)('卡片内容不溢出：%ipx / %s', async (width, scheme) => {
  await open(width, scheme);
  await assertContained();
  const first = page.locator('article').first();
  await first.getByRole('button', { name: '授权运行', exact: true }).click();
  await first.getByRole('button', { name: '已授权运行', exact: true }).waitFor();
  await assertContained();
  const input = first.locator('input').last();
  await input.fill('updated-model');
  await input.press('Tab');
  const save = first.getByRole('button', { name: '保存 codex 配置', exact: true });
  await save.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.documentElement.dataset.saves === '2');
  await expect.poll(() => save.isDisabled()).toBe(true);
  await assertContained();
  await first.getByRole('button', { name: '检查 codex 状态', exact: true }).click();
  await first.locator('[data-availability="ready"]').waitFor();
  await assertContained();
});

it('极窄内容区换行后操作仍可用', async () => {
  await open(900, 'dark', '&compact=1');
  await assertContained();
  await page
    .locator('article')
    .first()
    .getByRole('button', { name: '授权运行', exact: true })
    .click();
  await page.getByRole('button', { name: '已授权运行', exact: true }).waitFor();
  await assertContained();
});

it('保存失败后卡片不溢出且允许重试', async () => {
  await open(900, 'light', '&failure=1');
  const first = page.locator('article').first();
  await first.locator('input').last().fill('changed-model');
  const save = first.getByRole('button', { name: '保存 codex 配置', exact: true });
  await save.click();
  await first.locator('[role="alert"]').waitFor();
  await assertContained();
  expect(await save.isEnabled()).toBe(true);
});
