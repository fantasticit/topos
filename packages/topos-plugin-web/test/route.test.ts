/**
 * 选路：代理设置怎么读、哪些主机绕过代理、经代理时不在本机解析。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { fetchPage } from '@/fetch';
import { pinnedLookup, proxyFor, proxySettingsOf, routeFor, type RouteOptions } from '@/route';
import { WebError } from '@/types';

import { startProxy, startServer, type LocalServer } from './support/server';

const servers: LocalServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((one) => one.close()));
});

function routeOptions(overrides: Partial<RouteOptions> = {}): RouteOptions & { lookups: string[] } {
  const lookups: string[] = [];
  return {
    proxy: { noProxy: [] },
    lookup: async (hostname) => {
      lookups.push(hostname);
      return [{ address: '8.8.8.8', family: 4 }];
    },
    allowFakeIp: false,
    lookups,
    ...overrides,
  };
}

describe('代理设置', () => {
  it('大小写两种拼法都认，NO_PROXY 拆成小写条目', () => {
    expect(
      proxySettingsOf({
        https_proxy: 'http://127.0.0.1:7890',
        HTTP_PROXY: 'http://127.0.0.1:7891',
        NO_PROXY: 'Internal.Test, .corp.test ,localhost:8080',
      }),
    ).toEqual({
      httpProxy: 'http://127.0.0.1:7891',
      httpsProxy: 'http://127.0.0.1:7890',
      noProxy: ['internal.test', '.corp.test', 'localhost:8080'],
    });
  });

  it('按协议选代理；NO_PROXY 按精确主机、域名后缀、端口与 * 绕过', () => {
    const settings = proxySettingsOf({
      HTTPS_PROXY: 'http://127.0.0.1:7890',
      NO_PROXY: 'internal.test,.corp.test,localhost:8080',
    });

    expect(proxyFor(new URL('https://docs.test/'), settings)).toBe('http://127.0.0.1:7890');
    expect(proxyFor(new URL('http://docs.test/'), settings)).toBeUndefined();
    expect(proxyFor(new URL('https://internal.test/'), settings)).toBeUndefined();
    expect(proxyFor(new URL('https://a.corp.test/'), settings)).toBeUndefined();
    expect(proxyFor(new URL('https://localhost:8080/'), settings)).toBeUndefined();
    expect(proxyFor(new URL('https://localhost:9090/'), settings)).toBe('http://127.0.0.1:7890');
    expect(
      proxyFor(new URL('https://docs.test/'), { ...settings, noProxy: ['*'] }),
    ).toBeUndefined();
  });
});

describe('routeFor', () => {
  it('配了代理：本机解析到 fake-ip 或解析失败都交给代理（fake-ip 环境下唯一能通的路）', async () => {
    const proxy = proxySettingsOf({ HTTPS_PROXY: 'http://127.0.0.1:7890' });
    const fakeIp = routeOptions({
      proxy,
      lookup: async () => [{ address: '198.18.0.9', family: 4 }],
    });
    const failing = routeOptions({
      proxy,
      lookup: async () => {
        throw new Error('ENOTFOUND');
      },
    });

    const routes = await Promise.all([
      routeFor(new URL('https://www.site.test/'), fakeIp),
      routeFor(new URL('https://www.site.test/'), failing),
    ]);
    await Promise.all(routes.map((route) => route.dispatcher.close()));

    expect(routes.map((route) => route.kind)).toEqual(['proxy', 'proxy']);
  });

  /*
   * 代理替你去连内网与直连一样是内网访问：本机名、解析到环回或内网的主机名，在代理与直连
   * 两条路上都拒。
   */
  it.each([
    ['localhost', '8.8.8.8'],
    ['localhost.', '8.8.8.8'],
    ['app.localhost', '8.8.8.8'],
    ['loop.test', '127.0.0.1'],
    ['intranet.test', '10.1.2.3'],
    ['intranet.test.', '10.1.2.3'],
  ])('%s（解析到 %s）在代理与直连两条路上都被拒', async (host, address) => {
    const lookup = async () => [{ address, family: 4 as const }];
    const viaProxy = routeOptions({
      proxy: proxySettingsOf({ HTTP_PROXY: 'http://127.0.0.1:7890' }),
      lookup,
    });
    const direct = routeOptions({ lookup });

    for (const opts of [viaProxy, direct]) {
      await expect(routeFor(new URL(`http://${host}/`), opts)).rejects.toMatchObject({
        code: 'WEB_BLOCKED_URL',
      });
    }
  });

  /*
   * IPv4 兼容写法（::/96）在三条路上都拒：URL 里的字面量（WHATWG 把 `[::127.0.0.1]` 规范化成
   * `[::7f00:1]`）、直连时的解析结果、走代理前的本机解析结果。`::8.8.8.8` 是 `dns.lookup` 对
   * `::808:808` 的实际写法（内嵌公网地址，只有整段拒才拦得住）。
   */
  it.each(['::7f00:1', '::a9fe:a9fe', '::8.8.8.8'])(
    'IPv4 兼容地址 %s：字面量、直连解析、代理前解析三条路都拒',
    async (address) => {
      const lookup = async () => [{ address, family: 6 as const }];
      const nat64 = async () => [];
      const proxy = proxySettingsOf({ HTTP_PROXY: 'http://127.0.0.1:7890' });
      const literal = new URL(`http://[${address === '::7f00:1' ? '::127.0.0.1' : address}]/`);
      const cases: [URL, RouteOptions][] = [
        [literal, routeOptions({ nat64 })],
        [literal, routeOptions({ nat64, proxy })],
        [new URL('http://v4compat.test/'), routeOptions({ nat64, lookup })],
        [new URL('http://v4compat.test/'), routeOptions({ nat64, lookup, proxy })],
      ];

      for (const [url, opts] of cases) {
        await expect(routeFor(url, opts)).rejects.toMatchObject({ code: 'WEB_BLOCKED_URL' });
      }
    },
  );

  it('末尾带点的主机名按去点后的名字匹配例外表', () => {
    const settings = proxySettingsOf({
      HTTP_PROXY: 'http://127.0.0.1:7890',
      NO_PROXY: 'internal.test',
    });

    expect(proxyFor(new URL('http://internal.test./'), settings)).toBeUndefined();
  });

  it('内网 IP 字面量即使配了代理也拒，不交给代理', async () => {
    const opts = routeOptions({ proxy: proxySettingsOf({ HTTP_PROXY: 'http://127.0.0.1:7890' }) });

    await expect(routeFor(new URL('http://10.1.2.3/'), opts)).rejects.toMatchObject({
      code: 'WEB_BLOCKED_URL',
    });
  });

  it('fake-ip 开关开着时直连放行（只校验、不发请求）', async () => {
    const fake = routeOptions({ lookup: async () => [{ address: '198.18.0.173', family: 4 }] });

    await expect(routeFor(new URL('http://www.site.test/'), fake)).rejects.toBeInstanceOf(WebError);
    const route = await routeFor(new URL('http://www.site.test/'), { ...fake, allowFakeIp: true });
    await route.dispatcher.close();
    expect(route.kind).toBe('direct');
  });

  it('解析失败报 WEB_PROVIDER_ERROR', async () => {
    const opts = routeOptions({
      lookup: async () => {
        throw new Error('ENOTFOUND');
      },
    });

    await expect(routeFor(new URL('http://gone.test/'), opts)).rejects.toMatchObject({
      code: 'WEB_PROVIDER_ERROR',
    });
  });
});

describe('pinnedLookup', () => {
  it('all 模式交出整组，单个模式交出第一个', () => {
    const lookup = pinnedLookup([
      { address: '8.8.8.8', family: 4 },
      { address: '2001:4860::8888', family: 6 },
    ]);
    const seen: unknown[] = [];

    lookup('ignored.test', { all: true }, (_error, address) => seen.push(address));
    lookup('ignored.test', {}, (_error, address, family) => seen.push([address, family]));

    expect(seen).toEqual([
      [
        { address: '8.8.8.8', family: 4 },
        { address: '2001:4860::8888', family: 6 },
      ],
      ['8.8.8.8', 4],
    ]);
  });
});

describe('经代理抓取', () => {
  it('请求发给代理，目标主机名原样交给代理；本机解析失败不妨碍走代理', async () => {
    const origin = await startServer((_request, response) => {
      response.setHeader('content-type', 'text/plain');
      response.end('经代理拿到');
    });
    const proxy = await startProxy(origin.port);
    servers.push(origin, proxy);
    const lookups: string[] = [];

    const page = await fetchPage('http://far.test/page', new AbortController().signal, {
      proxy: proxySettingsOf({ HTTP_PROXY: `http://127.0.0.1:${String(proxy.port)}` }),
      lookup: async (hostname) => {
        lookups.push(hostname);
        return [];
      },
      allowFakeIp: false,
    });

    expect(page.text).toBe('经代理拿到');
    expect(proxy.targets).toHaveLength(1);
    expect(proxy.targets[0]).toMatch(/far\.test/u);
    expect(lookups).toEqual(['far.test']);
  });

  it('本机解析成功且全是公网：代理连已校验的 IP，Host 头仍是原主机名', async () => {
    const origin = await startServer((_request, response) => {
      response.setHeader('content-type', 'text/plain');
      response.end('经代理连 IP');
    });
    const proxy = await startProxy(origin.port);
    servers.push(origin, proxy);

    const page = await fetchPage('http://far.test/page', new AbortController().signal, {
      proxy: proxySettingsOf({ HTTP_PROXY: `http://127.0.0.1:${String(proxy.port)}` }),
      lookup: async () => [{ address: '127.0.0.1', family: 4 }],
      // 用例要连本机服务器：把 127.0.0.1 当公网，其余照产线判定。
      classify: (address) => (address === '127.0.0.1' ? 'public' : 'blocked'),
      allowFakeIp: false,
    });

    expect(page.text).toBe('经代理连 IP');
    expect(proxy.targets).toHaveLength(1);
    expect(proxy.targets[0]).toMatch(/127\.0\.0\.1/u);
    expect(proxy.targets[0]).not.toMatch(/far\.test/u);
    expect(origin.requests[0]?.headers.host).toBe('far.test');
  });

  it('fake-ip 或解析失败时不钉地址，由代理解析', async () => {
    const settings = proxySettingsOf({ HTTPS_PROXY: 'http://127.0.0.1:7890' });
    const pinned = await routeFor(new URL('https://far.test/'), routeOptions({ proxy: settings }));
    const fakeIp = await routeFor(
      new URL('https://far.test/'),
      routeOptions({ proxy: settings, lookup: async () => [{ address: '198.18.0.9', family: 4 }] }),
    );
    await Promise.all([pinned, fakeIp].map((route) => route.dispatcher.close()));

    expect(pinned.connectTo).toEqual({ address: '8.8.8.8', family: 4 });
    expect(fakeIp.connectTo).toBeUndefined();
  });

  it('NO_PROXY 命中的主机不走代理，回到直连那条路（要解析、要过公网校验）', async () => {
    const lookups: string[] = [];

    const failure = await fetchPage('http://far.test/page', new AbortController().signal, {
      proxy: proxySettingsOf({ HTTP_PROXY: 'http://127.0.0.1:1', NO_PROXY: 'far.test' }),
      lookup: async (hostname) => {
        lookups.push(hostname);
        return [{ address: '10.0.0.1', family: 4 }];
      },
      allowFakeIp: false,
    }).catch((error: unknown) => error);

    expect((failure as WebError).code).toBe('WEB_BLOCKED_URL');
    expect(lookups).toEqual(['far.test']);
  });
});
