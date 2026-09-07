import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    plugins: [react()],
    resolve: { alias: { '@': path.join(root, 'src') } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  baseUrl = server.resolvedUrls?.local[0] ?? '';
  browser = await chromium.launch({
    ...(process.env['TOPOS_BROWSER_CHANNEL'] === undefined
      ? {}
      : { channel: process.env['TOPOS_BROWSER_CHANNEL'] }),
  });
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

it('知识库正文独立滚动，目录保持可操作且切换页面返回顶部', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    await page.goto(`${baseUrl}test/ui-controls.html?surface=wiki`);
    await page.locator('[data-wiki-page="raw/source.txt"]').click();
    const article = page.locator('article');
    await article.evaluate((el) => {
      el.scrollTop = 300;
    });
    expect(await article.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.documentElement.scrollTop)).toBe(0);
    await page.locator('[data-wiki-page="gen/index.md"]').click();
    expect(await page.locator('article').evaluate((el) => el.scrollTop)).toBe(0);
  } finally {
    await page.close();
  }
});

it('连接器弹窗在较小窗口仍可通过关闭按钮结束操作', async () => {
  const page = await browser.newPage({ viewport: { width: 1100, height: 600 } });
  try {
    await page.goto(`${baseUrl}test/connector-modal.html`);
    await page.getByRole('button', { name: '查看微信连接器' }).click();
    await page.getByRole('dialog').waitFor();
    await page.getByRole('button', { name: /Close|关闭/ }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    expect(await page.getByRole('button', { name: '查看微信连接器' }).isVisible()).toBe(true);
  } finally {
    await page.close();
  }
});

async function openPage(): Promise<Page> {
  const page = await browser.newPage({
    viewport: { width: 1100, height: 850 },
    timezoneId: 'America/Los_Angeles',
  });
  await page.clock.setFixedTime(new Date('2026-09-07T00:30:00Z'));
  await page.goto(`${baseUrl}test/ui-controls.html`);
  await page.locator('[data-security-tab="audit"]').waitFor();
  return page;
}

async function enterDate(page: Page, label: string, value: string) {
  const input = page.getByLabel(label, { exact: true });
  await input.fill(value);
  await input.press('Enter');
}

async function resultOf(page: Page) {
  return JSON.parse((await page.locator('[data-result]').textContent()) ?? '{}');
}

describe('安全设置日期选择', () => {
  it('日历选择保留本地时间，清空后查询不再携带开始时间', async () => {
    const page = await openPage();
    try {
      await page.locator('[data-security-tab="audit"]').click();
      await enterDate(page, '开始时间', '2026-09-01 09:30');
      await page.getByLabel('开始时间', { exact: true }).click();
      await page.locator('.ant-picker-dropdown:visible [title="2026-09-02"]').click();
      await page.getByRole('button', { name: '应用筛选', exact: true }).click();
      expect((await resultOf(page)).value.from).toBe(Date.parse('2026-09-02T09:30:00-07:00'));
      const picker = page
        .locator('.ant-picker')
        .filter({ has: page.getByLabel('开始时间', { exact: true }) });
      await picker.hover();
      await picker.locator('.ant-picker-clear').click();
      await page.getByRole('button', { name: '应用筛选', exact: true }).click();
      expect((await resultOf(page)).value).not.toHaveProperty('from');
    } finally {
      await page.close();
    }
  });

  it('清理使用日历日期，范围倒置和清空均禁止预览，取消不清理', async () => {
    const page = await openPage();
    try {
      await page.locator('[data-security-tab="advanced"]').click();
      const preview = page.getByRole('button', { name: '预览清理范围', exact: true });
      expect(await preview.isDisabled()).toBe(true);
      await enterDate(page, '开始日期', '2026-09-02');
      await enterDate(page, '结束日期', '2026-09-01');
      expect(await preview.isDisabled()).toBe(true);
      await enterDate(page, '结束日期', '2026-09-03');
      await enterDate(page, '结束日期', '2026-09-06');
      await page.getByLabel('结束日期', { exact: true }).click();
      await page
        .locator(
          '.ant-picker-dropdown:not(.ant-picker-dropdown-hidden):not(.ant-slide-up-leave) [title="2026-09-07"]',
        )
        .click();
      await page.getByLabel('结束日期', { exact: true }).press('Escape');
      await preview.click();
      expect(await resultOf(page)).toEqual({
        action: 'preview',
        value: { from: '2026-09-02', to: '2026-09-06' },
      });
      await page.getByRole('button', { name: /取\s*消/ }).click();
      expect((await resultOf(page)).action).toBe('preview');
      const picker = page
        .locator('.ant-picker')
        .filter({ has: page.getByLabel('结束日期', { exact: true }) });
      await picker.hover();
      await picker.locator('.ant-picker-clear').click();
      expect(await preview.isDisabled()).toBe(true);
    } finally {
      await page.close();
    }
  });
});

it('知识库 Markdown 代码保持逐行显示，表格使用结构化预览', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    await page.goto(`${baseUrl}test/ui-controls.html?surface=wiki-markdown`);
    await page.locator('[data-wiki-page="raw/sample.md"]').click();
    const code = page.locator('article pre code');
    await code.waitFor();
    const lines = code.locator(':scope > span');
    expect(await lines.count()).toBe(3);
    const first = await lines.nth(0).boundingBox();
    const last = await lines.nth(2).boundingBox();
    expect(last!.y).toBeGreaterThan(first!.y);
    expect(await page.locator('article table tbody tr').count()).toBe(1);
  } finally {
    await page.close();
  }
});
