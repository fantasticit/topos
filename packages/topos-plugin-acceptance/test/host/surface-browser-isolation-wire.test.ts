/**
 * **Wire**：官方插件的 isolated 界面经真实 Host 监听端口、在真浏览器的
 * `sandbox="allow-scripts"` iframe 里载入（design §12.6 裁定 2026-10-09）。
 *
 * 此前的用例与截图都没走真实响应头，于是两处缺陷一直没暴露：沙箱文档源是 `null`，构建产物
 * 按 CORS 取的模块脚本与样式表缺许可、整页不执行；组件库运行时注入的 `<style>` 撞上
 * `style-src 'self'` 全部作废。这里起真 Host、开真界面会话、让替身父页面做握手并把界面的
 * control 调用转给 Host，断言：没有任何 CSP / CORS 拦截、注入的样式表全部生效且都带着
 * 本次响应的 nonce、组件库的样式确实落到了元素上。
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { pluginCatalogRowsOf } from '@topos/app/plugin-catalog';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { startListening } from '@/listen.js';
import { mintToken } from '@/token.js';

import { openWorkspace, withHost } from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

let plugins: OfficialPluginRuntimeFixture;
let browser: Browser;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set(['@topos/plugin-artifact', '@topos/plugin-memory', '@topos/plugin-work']),
  );
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  await plugins?.dispose();
});

async function rpc(host: ToposHost, method: string, params: Record<string, unknown>) {
  const reply = await dispatchControl(host, { jsonrpc: '2.0', id: method, method, params });
  if (!('result' in reply)) {
    throw new Error(`${method} 失败：${JSON.stringify(reply)}`);
  }
  return reply.result;
}

/** 替身 App：握手后经独占端口把界面请求交给 `window.surfaceCall`（由用例接到 Host）。 */
function parentDocument(src: string): string {
  return `<!doctype html><html><body>
<iframe sandbox="allow-scripts" src="${src}" style="width:960px;height:640px"></iframe>
<script>
window.addEventListener('message', (event) => {
  if (event.data?.kind !== 'topos.surface.connect') return;
  const channel = new MessageChannel();
  channel.port1.onmessage = async ({ data }) => {
    let outcome;
    try {
      outcome = { ok: true, value: await window.surfaceCall(data.capability, data.input) };
    } catch (error) {
      outcome = { ok: false, code: 'unsupported', message: String(error) };
    }
    channel.port1.postMessage({ kind: 'topos.surface.response', requestId: data.requestId, outcome });
  };
  event.source.postMessage(
    { kind: 'topos.surface.connected', protocol: { major: 1, minor: 0 },
      surfaceId: event.data.surfaceId, generation: event.data.generation },
    '*', [channel.port2]);
});
</script></body></html>`;
}

/** 父页面放在回环源上（安全上下文与否，由下方摘掉 `randomUUID` 的初始化脚本另行演示）。 */
async function serveParent(html: string): Promise<Server> {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(html);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

interface FrameProbe {
  readonly styles: number;
  readonly blocked: number;
  readonly withoutNonce: number;
  readonly componentBoxSizing: string | null;
}

async function loadSurface(host: ToposHost, port: number, surfaceId: string) {
  const owner = pluginCatalogRowsOf(await rpc(host, 'plugin.list', {})).find((row) =>
    row.surfaces.some((one) => one.id === surfaceId),
  );
  if (owner === undefined) {
    throw new Error(`目录里没有界面 ${surfaceId}。`);
  }
  const session = (await rpc(host, 'plugin.surface.open', { pluginId: owner.id, surfaceId })) as {
    readonly path: string;
    readonly sessionToken: string;
  };
  const parent = await serveParent(
    parentDocument(`http://127.0.0.1:${String(port)}${session.path}`),
  );
  const page = await browser.newPage();
  const blocked: string[] = [];
  page.on('console', (message) => {
    if (/Content Security Policy|CORS policy/u.test(message.text())) {
      blocked.push(message.text());
    }
  });
  page.on('pageerror', (error) => blocked.push(String(error)));
  /*
   * 演非安全上下文：每个 frame 里都摘掉 `crypto.randomUUID`（它只在安全上下文里存在）。
   * 桌面壳的父源是否算安全上下文未经核实，界面的连接与调用不得依赖它。
   */
  await page.addInitScript(() => {
    Reflect.deleteProperty(Crypto.prototype, 'randomUUID');
  });
  await page.exposeFunction('surfaceCall', async (capability: string, input: unknown) => {
    const row = (input ?? {}) as { method?: string; params?: Record<string, unknown> };
    if (capability === 'workspace.list') {
      return { currentWorkspaceId: 'w1', workspaces: [{ id: 'w1', name: '工作区' }] };
    }
    if (capability !== 'control.call') {
      throw new Error(`替身 App 不提供 ${capability}`);
    }
    return rpc(host, 'plugin.call', {
      pluginId: owner.id,
      method: row.method,
      params: row.params ?? {},
      surfaceSession: session.sessionToken,
    });
  });
  try {
    const address = parent.address() as AddressInfo;
    await page.goto(`http://127.0.0.1:${String(address.port)}/`);
    const frame = await (await page.waitForSelector('iframe')).contentFrame();
    if (frame === null) {
      throw new Error('界面 iframe 没有载入文档。');
    }
    await frame.waitForSelector('#root [class*="ant-"]', { timeout: 15_000 });
    const probe: FrameProbe = await frame.evaluate(() => {
      const styles = [...document.querySelectorAll('style')];
      const component = document.querySelector('#root [class*="ant-"]');
      return {
        styles: styles.length,
        blocked: styles.filter((style) => style.sheet === null).length,
        withoutNonce: styles.filter((style) => style.nonce === '').length,
        componentBoxSizing: component === null ? null : getComputedStyle(component).boxSizing,
      };
    });
    return { probe, blocked };
  } finally {
    await page.close();
    parent.close();
  }
}

describe('官方插件界面在真实 Host 下的隔离载入', () => {
  // embedded 界面由 App 动态 import 并挂载，不得把模块 URL 当成 iframe 文档导航。
  for (const surfaceId of ['library']) {
    it(`${surfaceId}：无 CSP / CORS 拦截，组件库样式带 nonce 生效`, async () => {
      await withHost(
        async (host) => {
          await openWorkspace(host);
          const listening = await startListening({ host, token: mintToken() });
          try {
            const { probe, blocked } = await loadSurface(host, listening.port, surfaceId);
            expect(blocked).toEqual([]);
            expect(probe.styles).toBeGreaterThan(0);
            expect(probe).toMatchObject({ blocked: 0, withoutNonce: 0 });
            // 组件根上的 border-box 只可能来自组件库注入的样式：浏览器缺省是 content-box。
            expect(probe.componentBoxSizing).toBe('border-box');
          } finally {
            await listening.close();
          }
        },
        {
          pluginCatalog: plugins.host.catalog,
          pluginContributions: plugins.host.registry,
          pluginActivationControl: plugins.host,
        },
      );
    }, 60_000);
  }
});
