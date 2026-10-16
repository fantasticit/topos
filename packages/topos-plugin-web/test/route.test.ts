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
  it('配了代理就走代理，本机不解析（fake-ip 环境下唯一能通的路）', async () => {
    const opts = routeOptions({ proxy: proxySettingsOf({ HTTPS_PROXY: 'http://127.0.0.1:7890' }) });

    const route = await routeFor(new URL('https://www.site.test/'), opts);
    await route.dispatcher.close();

    expect(route.kind).toBe('proxy');
    expect(opts.lookups).toEqual([]);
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
  it('请求发给代理，目标主机名原样交给代理，本机一次都不解析', async () => {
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
    expect(lookups).toEqual([]);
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
