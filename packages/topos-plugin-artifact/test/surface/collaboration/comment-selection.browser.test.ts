import { chromium, type Browser, type Page } from 'playwright';
import { createRequire } from 'node:module';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import { sandboxCommentScript } from '@/surface/collaboration/sandbox-comments.js';
import { sandboxPageOf } from '@/surface/collaboration/sandbox-page.js';

type FixtureWindow = Window & {
  commentEvents?: Array<{
    type?: string;
    nodeId?: string;
    excerpt?: string;
    rect?: { width: number };
  }>;
  relayed?: Array<{ origin?: string; data?: { type?: string; nodeId?: string; kind?: string } }>;
  clicked?: number;
  earlyClicks?: number;
  earlyPointerDown?: number;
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

it('外层插件页与内层预览均为不透明沙箱时仍可接收选区', async () => {
  const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
    JSDOM: new (html: string) => { window: { DOMParser: typeof DOMParser } };
  };
  vi.stubGlobal('DOMParser', new JSDOM('').window.DOMParser);
  const inner = sandboxPageOf(
    `<main data-topos-node-id="nested-one"><button>查看指标</button></main><script>window.toposPage.database.query('table-one').then(()=>window.parent.postMessage({kind:'query-ok'},'*'))</script>`,
    'nested',
    'null',
  );
  vi.unstubAllGlobals();
  const encoded = Buffer.from(inner).toString('base64');
  const outer = `<!doctype html><html><body><script>
    const frame=document.createElement('iframe');frame.sandbox.add('allow-scripts');
    frame.srcdoc=atob('${encoded}');
    window.addEventListener('message',(event)=>{
      if(event.source!==frame.contentWindow) return;
      if(event.data?.channel==='topos-page-database') frame.contentWindow.postMessage({channel:'topos-page-database',nonce:'nested',id:event.data.id,ok:true,result:[]},'*');
      window.parent.postMessage({kind:'relay',origin:self.origin,data:event.data},'*');
    });
    document.body.append(frame);
    frame.addEventListener('load',()=>frame.contentWindow.postMessage({channel:'topos-page-comment',nonce:'nested',type:'set-mode',enabled:true},'*'));
  </script></body></html>`;
  await page.evaluate((markup) => {
    document.querySelectorAll('iframe').forEach((frame) => frame.remove());
    (window as FixtureWindow).relayed = [];
    window.addEventListener('message', (event) => {
      if ((event.data as { kind?: string })?.kind === 'relay') {
        (window as FixtureWindow).relayed?.push(event.data);
      }
    });
    const frame = document.createElement('iframe');
    frame.sandbox.add('allow-scripts');
    frame.srcdoc = markup;
    document.body.append(frame);
  }, outer);
  const button = page.frameLocator('iframe').frameLocator('iframe').getByRole('button');
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as FixtureWindow).relayed?.some(
          (row) => row.origin === 'null' && row.data?.kind === 'query-ok',
        ),
      ),
    )
    .toBe(true);
  await expect
    .poll(
      async () => {
        await button.hover();
        return page.evaluate(() =>
          (window as FixtureWindow).relayed?.some(
            (row) => row.origin === 'null' && row.data?.type === 'hover',
          ),
        );
      },
      { timeout: 3000 },
    )
    .toBe(true);
  await button.click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as FixtureWindow).relayed?.some(
          (row) =>
            row.origin === 'null' &&
            row.data?.type === 'selection' &&
            row.data.nodeId === 'nested-one',
        ),
      ),
    )
    .toBe(true);
});

afterAll(async () => {
  await page?.close();
  await browser?.close();
  await server?.close();
});

it('浏览态保留页面按钮；评论态选中节点并拦截原按钮动作；退出后恢复', async () => {
  const source = `<!doctype html><html><head><script>${sandboxCommentScript('session-one', origin)}</script><script>window.addEventListener('click',()=>window.earlyClicks=(window.earlyClicks||0)+1,true);window.addEventListener('pointerdown',()=>window.earlyPointerDown=(window.earlyPointerDown||0)+1,true)</script></head><body><main data-topos-node-id="region-one"><button onclick="window.clicked=(window.clicked||0)+1">查看指标</button></main></body></html>`;
  await page.evaluate((html) => {
    document.querySelectorAll('iframe').forEach((frame) => frame.remove());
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
  expect(await button.evaluate(() => (window as FixtureWindow).earlyClicks)).toBe(1);
  expect(await button.evaluate(() => (window as FixtureWindow).earlyPointerDown)).toBe(1);
  await page.locator('iframe').evaluate((element) => {
    (element as HTMLIFrameElement).contentWindow?.postMessage(
      { channel: 'topos-page-comment', nonce: 'session-one', type: 'set-mode', enabled: true },
      '*',
    );
  });
  await button.click();
  expect(await button.evaluate(() => (window as FixtureWindow).clicked)).toBe(1);
  expect(await button.evaluate(() => (window as FixtureWindow).earlyClicks)).toBe(1);
  expect(await button.evaluate(() => (window as FixtureWindow).earlyPointerDown)).toBe(1);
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
  const selectedWidth = await page.evaluate(
    () =>
      (window as FixtureWindow).commentEvents
        ?.filter((event) => event.type === 'selection')
        .slice(-1)[0]?.rect?.width,
  );
  const buttonWidth = await button.evaluate((element) => element.getBoundingClientRect().width);
  expect(selectedWidth).toBeCloseTo(buttonWidth, 1);
  const selectionsBeforeMouseUp = await page.evaluate(
    () =>
      ((window as FixtureWindow).commentEvents ?? []).filter((event) => event.type === 'selection')
        .length,
  );
  await button.evaluate((element) => {
    const range = document.createRange();
    const label = element.firstChild;
    if (!label) {
      throw new Error('缺少按钮文字');
    }
    range.setStart(label, 2);
    range.setEnd(label, 4);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await expect
    .poll(() =>
      page.evaluate(
        ({ before }) => {
          const selections = ((window as FixtureWindow).commentEvents ?? []).filter(
            (event) => event.type === 'selection',
          );
          const latest = selections.at(-1);
          return (
            selections.length > before &&
            latest?.nodeId === 'region-one' &&
            latest.excerpt === '指标'
          );
        },
        { before: selectionsBeforeMouseUp },
      ),
    )
    .toBe(true);
  const rangeWidth = await page.evaluate(
    () =>
      (window as FixtureWindow).commentEvents?.filter((event) => event.type === 'selection').at(-1)
        ?.rect?.width,
  );
  expect(rangeWidth).toBeLessThan(buttonWidth);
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
