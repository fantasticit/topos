import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let server: ViteDevServer;
let browser: Browser;

beforeAll(async () => {
  server = await createServer({
    root: packageRoot,
    resolve: { alias: { '@': path.join(packageRoot, 'src') } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  browser = await chromium.launch({ headless: true });
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function cardGeometry(page: Page) {
  return page
    .locator('[data-member-name]')
    .first()
    .evaluate((card) => {
      const head = card.querySelector<HTMLElement>('[data-member-toggle]');
      const details = card.querySelector<HTMLElement>('[data-member-details]');
      return {
        card: card.getBoundingClientRect().height,
        head: head?.getBoundingClientRect().height ?? 0,
        details: details?.getBoundingClientRect().height ?? 0,
        collapsed: card.getAttribute('data-member-collapsed'),
      };
    });
}

describe('内嵌成员卡的可见展开', () => {
  it.each([
    { width: 600, scheme: 'light' },
    { width: 390, scheme: 'dark' },
  ])(
    '初始 96px 视口中能看见详情，收起后再展开会恢复可见高度：$width / $scheme',
    async ({ width, scheme }) => {
      const page = await browser.newPage({ viewport: { width, height: 96 } });
      try {
        await page.goto(
          `${server.resolvedUrls?.local[0]}test/surface-preview/index.html?view=cards&scheme=${scheme}`,
        );
        await page.locator('[data-member-name]').first().waitFor();
        const before = await cardGeometry(page);
        expect(before.collapsed).toBe('false');
        expect(before.details).toBeGreaterThan(0);
        expect(before.card).toBeGreaterThan(before.head);

        await page.locator('[data-member-toggle]').first().click();
        const closed = await cardGeometry(page);
        expect(closed.collapsed).toBe('true');
        expect(closed.card).toBeLessThan(before.card);

        await page.locator('[data-member-toggle]').first().click();
        const reopened = await cardGeometry(page);
        expect(reopened.collapsed).toBe('false');
        expect(reopened.details).toBeGreaterThan(0);
        expect(reopened.card).toBeGreaterThan(closed.card);
      } finally {
        await page.close();
      }
    },
  );
});
