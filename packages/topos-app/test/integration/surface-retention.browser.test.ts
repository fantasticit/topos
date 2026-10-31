/**
 * 插件界面保留（change topos-plugin-surface-retention）的真浏览器验收：真实承载器 + 统一保留层，
 * 资源按凭证经本机 HTTP 交付，凭证的签发、续期、吊销与过期都在用例进程里的假宿主上判。
 * 时间取页面时钟（Playwright `page.clock`），不睡墙钟。
 */
import react from '@vitejs/plugin-react';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit, type Browser, type BrowserType, type Page } from 'playwright';
import { createServer, type Plugin, type ViteDevServer } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TTL = 5 * 60_000;
const T0 = Date.parse('2026-10-29T08:00:00Z');
/** 轮询上限（不是等待时长）：WebKit 冷启动开发服务器的首屏比 Chromium 慢。 */
const POLL = { timeout: 15_000 } as const;

/** 界面文档：报到一次，按平台协议握手，收到探测就按相对地址拉一张子资源。 */
const CHILD = `<!doctype html><meta charset="utf-8"><body>示例界面<div style="height:5000px"></div><script>
const q = new URLSearchParams(location.search);
const surfaceId = q.get('surface');
parent.postMessage({ kind: 'fixture.loaded', surfaceId }, '*');
parent.postMessage({ kind: 'topos.surface.connect', nonce: q.get('nonce'),
  protocol: { major: 1, minor: 0 }, surfaceId, generation: 1 }, '*');
addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.kind === 'fixture.scroll') {
    if (typeof data.y === 'number') scrollTo(0, data.y);
    parent.postMessage({ kind: 'fixture.scrolled', n: data.n, y: scrollY }, '*');
    return;
  }
  if (data.kind !== 'fixture.probe') return;
  const image = new Image();
  const reply = (ok) => parent.postMessage({ kind: 'fixture.probed', n: data.n, ok }, '*');
  image.onload = () => reply(true);
  image.onerror = () => reply(false);
  image.src = 'lazy-chunk.png?n=' + data.n + '&now=' + data.now;
});
</script></body>`;
/** 嵌入界面模块：在宿主文档里画一块可滚动的区域，报到一次。 */
const EMBEDDED = `export function mountPluginSurface(element) {
  element.innerHTML = '<div data-fixture-scroller style="height:200px;overflow:auto">' +
    '<div style="height:3000px">示例嵌入界面</div></div>';
  window.postMessage({ kind: 'fixture.loaded', surfaceId: 'e' }, '*');
  return () => {};
}`;
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

/** 假宿主：与 `@topos/host` 同一套判据的最小替身（open / renew / close，拒绝即吊销）。 */
const host = {
  sessions: new Map<string, { expiresAt: number }>(),
  issued: 0,
  rejectRenewal: false,
  calls: [] as string[],
  lastNow: T0,
  /** 本条用例签发的第一枚凭证之前的序号。凭证跨用例不复用：上一页关闭时（pagehide）的吊销
   * 可能晚到，不能误伤这一条用例刚签发的同名凭证。 */
  base: 0,
  closed: [] as string[],
  reset() {
    this.sessions.clear();
    this.base = this.issued;
    this.closed = [];
    this.rejectRenewal = false;
    this.calls = [];
    this.lastNow = T0;
  },
  count(method: string) {
    return this.calls.filter((one) => one === method).length;
  },
};

function rpc(method: string, params: Record<string, unknown>, now: number) {
  host.calls.push(method);
  if (method !== 'plugin.surface.close') {
    // 上一页关闭时的吊销可能晚到，带的是上一条用例的页面时钟，不拿它推进这一条的时间。
    host.lastNow = Math.max(host.lastNow, now);
  }
  const token = String(params['sessionToken'] ?? '');
  if (method === 'plugin.surface.open') {
    host.issued += 1;
    const sessionToken = `token-${String(host.issued)}`;
    const surfaceId = String(params['surfaceId']);
    host.sessions.set(sessionToken, { expiresAt: now + TTL });
    const embedded = surfaceId.startsWith('e');
    return {
      result: {
        path: embedded
          ? `/plugin-surface/${sessionToken}/surface.js`
          : `/plugin-surface/${sessionToken}/index.html?nonce=n-${sessionToken}&surface=${surfaceId}`,
        nonce: `n-${sessionToken}`,
        sessionToken,
        generation: 1,
        expiresAt: now + TTL,
        execution: embedded ? 'embedded' : 'isolated',
        ...(embedded ? { exportName: 'mountPluginSurface' } : {}),
      },
    };
  }
  if (method === 'plugin.surface.renew') {
    const session = host.sessions.get(token);
    if (host.rejectRenewal || session === undefined || session.expiresAt <= now) {
      host.sessions.delete(token);
      return {
        error: {
          message: '续期被拒',
          data: { code: 'PLUGIN_SURFACE_RENEWAL_REJECTED', reason: 'unknown' },
        },
      };
    }
    session.expiresAt = now + TTL;
    return { result: { expiresAt: session.expiresAt } };
  }
  if (method === 'plugin.surface.close') {
    host.closed.push(token);
    return { result: { closed: host.sessions.delete(token) } };
  }
  return { result: {} };
}

function serveSurface(request: IncomingMessage, response: ServerResponse): boolean {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  const match = /^\/plugin-surface\/([^/]+)\/(.+)$/.exec(url.pathname);
  if (match === null) {
    return false;
  }
  const now = Number(url.searchParams.get('now') ?? host.lastNow);
  const session = host.sessions.get(match[1] ?? '');
  if (session === undefined || session.expiresAt <= now) {
    response.statusCode = 404;
    response.end();
    return true;
  }
  if (match[2] === 'surface.js') {
    response.setHeader('content-type', 'text/javascript; charset=utf-8');
    response.end(EMBEDDED);
    return true;
  }
  const html = match[2] === 'index.html';
  response.setHeader('content-type', html ? 'text/html; charset=utf-8' : 'image/png');
  response.end(html ? CHILD : PNG);
  return true;
}

const fakeHost: Plugin = {
  name: 'fixture-fake-host',
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      if (request.url === '/__fake-host' && request.method === 'POST') {
        let body = '';
        request.on('data', (chunk: Buffer) => (body += chunk.toString()));
        request.on('end', () => {
          const parsed = JSON.parse(body) as {
            method: string;
            params?: Record<string, unknown>;
            now: number;
          };
          response.setHeader('content-type', 'application/json');
          response.end(JSON.stringify(rpc(parsed.method, parsed.params ?? {}, parsed.now)));
        });
        return;
      }
      if (!serveSurface(request, response)) {
        next();
      }
    });
  },
};

let server: ViteDevServer;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    cacheDir: browserTestCacheDir(import.meta.url),
    plugins: [react(), fakeHost],
    resolve: { alias: { '@': path.join(root, 'src') } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  baseUrl = server.resolvedUrls?.local[0] ?? '';
});

afterAll(async () => {
  await server?.close();
});

const engines: readonly [string, BrowserType][] = [
  ['chromium', chromium],
  ['webkit', webkit],
];

for (const [name, engine] of engines) {
  describe(`插件界面保留（${name}）`, () => {
    let browser: Browser;
    let page: Page;

    beforeAll(async () => {
      browser = await engine.launch();
    });
    afterAll(async () => {
      await browser?.close();
    });
    beforeEach(async () => {
      host.reset();
      page = await browser.newPage();
      await page.clock.install({ time: T0 });
      await page.goto(`${baseUrl}test/surface-retention.html`);
      await waitLoads(page, { a: 1 });
    });

    it('切走再切回不重建 iframe；隐藏越过会话有效期后子资源仍可加载', async () => {
      await page.evaluate(() => window.fixture?.show('b'));
      await waitLoads(page, { a: 1, b: 1 });
      await page.clock.runFor(TTL + 60_000);
      await expect.poll(() => host.count('plugin.surface.renew'), POLL).toBeGreaterThanOrEqual(2);
      await page.evaluate(() => window.fixture?.show('a'));
      expect(await page.evaluate(() => window.fixture?.probe('a'))).toBe(true);
      expect(await loadsOf(page)).toEqual({ a: 1, b: 1 });
      expect(host.count('plugin.surface.open')).toBe(2);
    });

    it('断连时界面冻结在原位；重连续期成功即恢复，不重新加载', async () => {
      await page.evaluate(() => window.fixture?.disconnect());
      await page.locator('[data-surface-state="disconnected"]').waitFor();
      expect(await page.locator('iframe[data-plugin-surface="a"]').count()).toBe(1);
      await page.evaluate(() => window.fixture?.reconnect());
      await page.locator('[data-surface-state="disconnected"]').waitFor({ state: 'detached' });
      expect(host.count('plugin.surface.renew')).toBe(1);
      expect(await loadsOf(page)).toEqual({ a: 1 });
      expect(await page.evaluate(() => window.fixture?.probe('a'))).toBe(true);
    });

    it('重连后续期被拒：重新打开并加载一次', async () => {
      host.rejectRenewal = true;
      await page.evaluate(() => window.fixture?.disconnect());
      await page.evaluate(() => window.fixture?.reconnect());
      await waitLoads(page, { a: 2 });
      expect(host.count('plugin.surface.open')).toBe(2);
    });

    it('插件停用（界面不再可用）即卸下并吊销会话', async () => {
      await page.evaluate(() => window.fixture?.show('b'));
      await waitLoads(page, { a: 1, b: 1 });
      await page.evaluate(() => window.fixture?.disable('a'));
      await page.locator('iframe[data-plugin-surface="a"]').waitFor({ state: 'detached' });
      const first = `token-${String(host.base + 1)}`;
      const ours = () =>
        host.closed.filter((token) => Number(token.slice('token-'.length)) > host.base);
      await expect.poll(ours, POLL).toEqual([first]);
      expect(host.sessions.has(first)).toBe(false);
    });

    it('隐藏再显示：iframe 文档与嵌入界面的滚动位置都保持', async () => {
      expect(await page.evaluate(() => window.fixture?.scroll('a', 1200))).toBe(1200);
      await page.evaluate(() => window.fixture?.show('e'));
      await waitLoads(page, { a: 1, e: 1 });
      const scroller = page.locator('[data-fixture-scroller]');
      await scroller.evaluate((element) => {
        element.scrollTop = 900;
      });
      await page.evaluate(() => window.fixture?.show('a'));
      await expect.poll(() => page.evaluate(() => window.fixture?.scroll('a')), POLL).toBe(1200);
      await page.evaluate(() => window.fixture?.show('e'));
      await expect.poll(() => scroller.evaluate((element) => element.scrollTop), POLL).toBe(900);
      expect(await loadsOf(page)).toEqual({ a: 1, e: 1 });
    });

    afterEach(async () => {
      await page?.close();
    });
  });
}

async function loadsOf(page: Page): Promise<Record<string, number>> {
  return (await page.evaluate(() => window.fixture?.loads())) ?? {};
}

async function waitLoads(page: Page, expected: Record<string, number>): Promise<void> {
  await expect.poll(() => loadsOf(page), POLL).toEqual(expected);
}
