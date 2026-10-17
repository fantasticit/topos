/**
 * 网页搜索的出站请求（裁决 Q2，spec R5）：与抓取同一个选路函数——经代理、例外表直连、地址校验、钉 IP。
 *
 * 网络一律是本机服务器，DNS 一律是注入的 `lookup`，**不出网**；域名以 `.test` 结尾，绕过注入 lookup 去问系统
 * DNS 的路会以解析失败红掉。
 */
import { afterEach, describe, expect, it } from 'vitest';

import type { ResolvedAddress, RouteOptions } from '@/route';
import { routedHttp } from '@/routed-http';
import { WebError } from '@/types';
import { classifyAddress } from '@/validate';

import { startProxy, startServer, type LocalServer } from './support/server';

const servers: LocalServer[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((one) => one.close()));
});

async function track<T extends LocalServer>(server: Promise<T>): Promise<T> {
  const started = await server;
  servers.push(started);
  return started;
}

const LOCAL: ResolvedAddress = { address: '127.0.0.1', family: 4 };

function options(overrides: Partial<RouteOptions> = {}): RouteOptions & { lookups: string[] } {
  const lookups: string[] = [];
  return {
    proxy: { noProxy: [] },
    lookup: async (hostname) => {
      lookups.push(hostname);
      return [LOCAL];
    },
    allowFakeIp: false,
    // 只把 127.0.0.1 当公网，其余照产线判定——用例要连本机服务器。
    classify: (address, allowFakeIp) =>
      address === '127.0.0.1' ? 'public' : classifyAddress(address, allowFakeIp),
    lookups,
    ...overrides,
  };
}

const INIT = {
  method: 'POST' as const,
  headers: { 'content-type': 'application/json' },
  body: '{"q":1}',
  signal: new AbortController().signal,
};

function echo(): Promise<LocalServer> {
  return track(
    startServer((request, response) => {
      let body = '';
      request.on('data', (chunk: Buffer) => {
        body += chunk.toString();
      });
      request.on('end', () => {
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ body, host: request.headers.host }));
      });
    }),
  );
}

describe('搜索请求经代理（与抓取同一套选路）', () => {
  it('配了代理：请求经代理发出，正文与状态原样交回', async () => {
    const origin = await echo();
    const proxy = await track(startProxy(origin.port));
    const http = routedHttp(
      options({
        proxy: { httpProxy: `http://127.0.0.1:${String(proxy.port)}`, noProxy: [] },
      }),
    );

    const response = await http(`http://search.test:${String(origin.port)}/m`, INIT);

    expect([response.ok, response.status]).toEqual([true, 200]);
    // 代理连的是本机校验过的地址（不让代理再解析一次），Host 头仍是原主机名。
    expect(await response.json()).toMatchObject({
      body: '{"q":1}',
      host: `search.test:${String(origin.port)}`,
    });
    expect(proxy.targets).toEqual([`127.0.0.1:${String(origin.port)}`]);
  });

  it('命中例外表：直连，连接钉在校验过的地址，Host 头仍是原主机名', async () => {
    const origin = await echo();
    const proxy = await track(startProxy(origin.port));
    const opts = options({
      proxy: {
        httpProxy: `http://127.0.0.1:${String(proxy.port)}`,
        noProxy: ['search.test'],
      },
    });

    const response = await routedHttp(opts)(`http://search.test:${String(origin.port)}/m`, INIT);

    expect(proxy.targets).toEqual([]);
    expect(opts.lookups).toEqual(['search.test']);
    expect(await response.json()).toMatchObject({ host: `search.test:${String(origin.port)}` });
  });

  it('端点解析到内网地址：请求不发出，报地址被拒', async () => {
    const origin = await echo();
    const http = routedHttp(options({ classify: undefined }));

    const failure = await http(`http://search.test:${String(origin.port)}/m`, INIT).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(WebError);
    expect((failure as WebError).code).toBe('WEB_BLOCKED_URL');
    expect(origin.requests).toHaveLength(0);
  });

  it('端点被本机解析到 fake-ip 段：失败类别是 fake-ip，不是端点地址被拒', async () => {
    const http = routedHttp(
      options({ classify: undefined, lookup: async () => [{ address: '198.18.0.7', family: 4 }] }),
    );

    const failure = await http('https://search.test/m', INIT).catch((error: unknown) => error);

    expect([(failure as WebError).code, (failure as WebError).reason]).toEqual([
      'WEB_BLOCKED_URL',
      'fake-ip',
    ]);
  });

  it('非 2xx 不抛，交回状态让服务商分类', async () => {
    const origin = await track(
      startServer((_request, response) => {
        response.statusCode = 401;
        response.end('{}');
      }),
    );

    const response = await routedHttp(options())(
      `http://search.test:${String(origin.port)}/m`,
      INIT,
    );

    expect([response.ok, response.status]).toEqual([false, 401]);
  });
});
