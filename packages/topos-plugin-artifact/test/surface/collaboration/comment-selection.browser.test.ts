import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { sandboxCommentScript } from '@/surface/collaboration/sandbox-comments.js';

type FixtureWindow = Window & {
  commentEvents?: Array<{ type?: string; nodeId?: string; excerpt?: string }>;
  clicked?: number;
};

let server: ViteDevServer;
let browser: Browser;
let page: Page;
let origin: string;

beforeAll(async () => {
  server = await createServer({
    configFile: false,
    server: { host: '127.0.0.1', port: 0 },
    plugins: [
      {
        name: 'comment-fixture',
        configureServer(current) {
          current.middlewares.use('/comment-fixture', (_request, response) => {
            response.setHeader('Content-Type', 'text/html; charset=utf-8');
            response.end('<!doctype html><html><body></body></html>');
          });
        },
      },
    ],
  });
  await server.listen();
  origin = new URL(server.resolvedUrls?.local[0] ?? '').origin;
  browser = await chromium.launch();
  page = await browser.newPage();
  await page.goto(`${origin}/comment-fixture`);
});

afterAll(async () => {
  await page?.close();
  await browser?.close();
  await server?.close();
});

it('浏览态保留页面按钮；评论态选中节点并拦截原按钮动作；退出后恢复', async () => {
  const source = `<!doctype html><html><head><script>${sandboxCommentScript('session-one', origin)}</script></head><body><main data-topos-node-id="region-one"><button onclick="window.clicked=(window.clicked||0)+1">查看指标</button></main></body></html>`;
  await page.evaluate((html) => {
    (window as FixtureWindow).commentEvents = [];
    window.addEventListener('message', (event) => {
      if ((event.data as { channel?: unknown })?.channel === 'topos-page-comment') {
        (window as FixtureWindow).commentEvents?.push(event.data);
      }
    });
    const frame = document.createElement('iframe');
    frame.sandbox.add('allow-scripts');
    frame.srcdoc = html;
    document.body.append(frame);
  }, source);
  const button = page.frameLocator('iframe').getByRole('button', { name: '查看指标' });
  await button.click();
  expect(await button.evaluate(() => (window as FixtureWindow).clicked)).toBe(1);
  await page.locator('iframe').evaluate((element) => {
    (element as HTMLIFrameElement).contentWindow?.postMessage(
      { channel: 'topos-page-comment', nonce: 'session-one', type: 'set-mode', enabled: true },
      '*',
    );
  });
  await button.click();
  expect(await button.evaluate(() => (window as FixtureWindow).clicked)).toBe(1);
  await expect
    .poll(() =>
      page.evaluate(() =>
        ((window as FixtureWindow).commentEvents ?? []).some(
          (event) => event.type === 'selection' && event.nodeId === 'region-one',
        ),
      ),
    )
    .toBe(true);
  await page
    .frameLocator('iframe')
    .locator('main')
    .evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
      element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
  await expect
    .poll(() =>
      page.evaluate(() =>
        ((window as FixtureWindow).commentEvents ?? []).some(
          (event) =>
            event.type === 'selection' &&
            event.nodeId === 'region-one' &&
            event.excerpt === '查看指标',
        ),
      ),
    )
    .toBe(true);
  await page.locator('iframe').evaluate((element) => {
    (element as HTMLIFrameElement).contentWindow?.postMessage(
      { channel: 'topos-page-comment', nonce: 'session-one', type: 'set-mode', enabled: false },
      '*',
    );
  });
  await button.click();
  expect(await button.evaluate(() => (window as FixtureWindow).clicked)).toBe(2);
  await page.locator('iframe').evaluate((element) => {
    (element as HTMLIFrameElement).contentWindow?.postMessage(
      { channel: 'topos-page-comment', nonce: 'session-one', type: 'set-mode', enabled: true },
      '*',
    );
  });
  const hoveredBefore = await page.evaluate(
    () =>
      ((window as FixtureWindow).commentEvents ?? []).filter((event) => event.type === 'hover')
        .length,
  );
  await button.evaluate((element) =>
    element.dispatchEvent(new PointerEvent('pointermove', { bubbles: true })),
  );
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          ((window as FixtureWindow).commentEvents ?? []).filter((event) => event.type === 'hover')
            .length,
      ),
    )
    .toBeGreaterThan(hoveredBefore);
});
