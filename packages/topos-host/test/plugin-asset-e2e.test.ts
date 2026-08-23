/**
 * **端到端**：一个真的示例插件，它的前端资源真的经真的传输面被取到，
 * 而且取到的那份字节**真的跑起来了**。
 *
 * 这里没有替身：真的 `startListening`、真的 HTTP 面、真的授信账本、真的目录树摘要。
 * 断言落在"跑起来之后留下的那个副作用"上——那是这条链上唯一无法被伪造的事实。
 * 只断言"取到了几个字节"证明不了它是可执行的 JS，而"可执行"正是这条路的全部意义。
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { startListening, type ListeningHost } from '@/listen.js';
import { mintToken } from '@/token.js';
import { TOKEN_HEADER } from '@/types.js';

import { plantPluginPackage, trustPlantedPlugin } from './plugin-fixture.js';
import { tempHome } from './support.js';

const listeners: ListeningHost[] = [];
const hosts: ToposHost[] = [];

afterEach(async () => {
  for (const item of listeners.splice(0)) {
    await item.close();
  }
  for (const host of hosts.splice(0)) {
    host.dispose();
  }
});

/** 示例插件的前端资源。**它自己声明自己到过这里**，副作用挂在 `globalThis` 上。 */
const UI_SOURCE = `export const pluginId = 'demo-surface';
globalThis.__toposDemoSurfaceLoaded = (globalThis.__toposDemoSurfaceLoaded ?? 0) + 1;
export default function mount(seat) {
  return \`\${pluginId} 占了 \${seat}\`;
}
`;

async function serving(options: { trusted: boolean }): Promise<ListeningHost> {
  const home = await tempHome();
  const id = 'demo-surface';
  const root = plantPluginPackage(home, id);
  writeFileSync(path.join(root, 'ui', 'index.js'), UI_SOURCE);
  if (options.trusted) {
    await trustPlantedPlugin(home, id);
  }
  const host = new ToposHost({ home, homedir: home });
  hosts.push(host);
  const listening = await startListening({ host, token: mintToken() });
  listeners.push(listening);
  return listening;
}

function assetUrl(listening: ListeningHost, relative: string): string {
  return `http://127.0.0.1:${listening.port}/plugin-asset/demo-surface/${relative}`;
}

/** 壳与开发服拿的就是这枚长期令牌，且**放在头里不放 URL 里**。 */
function asShell(listening: ListeningHost): RequestInit {
  return { headers: { [TOKEN_HEADER]: listening.token } };
}

describe('示例插件的前端资源，端到端', () => {
  it('取得到、类型对、内容一字不差', async () => {
    const listening = await serving({ trusted: true });
    const response = await fetch(assetUrl(listening, 'ui/index.js'), asShell(listening));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(await response.text()).toBe(UI_SOURCE);
  });

  it('取到的字节**跑得起来**：import 它，副作用与导出都在', async () => {
    const listening = await serving({ trusted: true });
    const source = await (
      await fetch(assetUrl(listening, 'ui/index.js'), asShell(listening))
    ).text();
    const before =
      (globalThis as { __toposDemoSurfaceLoaded?: number }).__toposDemoSurfaceLoaded ?? 0;
    /*
     * 走 `data:` URL 的真 ESM `import()`，不是 `eval`：页面那一侧用的也是 `import()`，
     * 而两者对"这份字节是不是一个合法模块"的要求不一样（顶层 `export` 在 `eval`
     * 里直接是语法错误）。用例要验的正是"它作为模块能不能被加载"。
     */
    const module = (await import(
      `data:text/javascript;base64,${Buffer.from(source, 'utf8').toString('base64')}`
    )) as { pluginId: string; default: (seat: string) => string };
    expect(module.pluginId).toBe('demo-surface');
    expect(module.default('transcript')).toBe('demo-surface 占了 transcript');
    expect((globalThis as { __toposDemoSurfaceLoaded?: number }).__toposDemoSurfaceLoaded).toBe(
      before + 1,
    );
  });

  it('没批过的同一个插件，同一条 URL 上取不到', async () => {
    const listening = await serving({ trusted: false });
    const response = await fetch(assetUrl(listening, 'ui/index.js'), asShell(listening));
    expect(response.status).toBe(403);
  });

  it('`..` 与软链两种越狱形态，经真的传输面照样穿不出去', async () => {
    const listening = await serving({ trusted: true });
    const escapes = [
      '../../../../etc/hosts.js',
      '%2e%2e%2f%2e%2e%2fsecret.js',
      'ui/../../index.mjs',
    ];
    const statuses = await Promise.all(
      escapes.map(
        async (one) => (await fetch(assetUrl(listening, one), asShell(listening))).status,
      ),
    );
    expect(statuses.every((status) => status === 403 || status === 404)).toBe(true);
    expect(statuses.includes(200)).toBe(false);
  });

  it('**没有长期令牌就一个字节都取不到**——页面直接去敲这条路是敲不开的', async () => {
    const listening = await serving({ trusted: true });
    const response = await fetch(assetUrl(listening, 'ui/index.js'));
    expect(response.status).toBe(401);
  });

  it('一张一次性票据也开不了这条路：票据只够建那一条 WebSocket', async () => {
    const listening = await serving({ trusted: true });
    const ticket = listening.mintTicket();
    const response = await fetch(`${assetUrl(listening, 'ui/index.js')}?token=${ticket}`);
    expect(response.status).toBe(401);
  });

  it('`GET /ticket` 换得出票据，且换来的票据真能建起控制面连接', async () => {
    const listening = await serving({ trusted: true });
    const response = await fetch(`http://127.0.0.1:${listening.port}/ticket`, asShell(listening));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ticket?: unknown };
    expect(typeof body.ticket).toBe('string');
    expect(body.ticket).not.toBe(listening.token);
    await expect(opens(`${listening.controlUrl}?token=${String(body.ticket)}`)).resolves.toBe(true);
  });

  it('换票这条路也要长期令牌——否则页面自己就能不停地给自己发票', async () => {
    const listening = await serving({ trusted: true });
    const response = await fetch(`http://127.0.0.1:${listening.port}/ticket`);
    expect(response.status).toBe(401);
  });
});

function opens(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url);
    ws.addEventListener('open', () => {
      ws.close();
      resolve(true);
    });
    ws.addEventListener('error', () => {
      resolve(false);
    });
  });
}
