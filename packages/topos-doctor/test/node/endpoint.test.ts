/**
 * 端点探测：**真发一次请求**。"配置里写了地址"证明不了它通。
 *
 * 设置解析**不在这个包里**（design D5）：命令行的配置来自环境变量 + 配置文件，
 * 桌面的来自 `config.json` 的模型档案，两边不可能共用也不需要共用。共用的是探测，
 * 因此这里只接受**已经解析好**的地址、缺项与出处。
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { describe, expect, it } from 'vitest';

import type { SettingSources } from '@/facts.js';
import { probeEndpoint } from '@/node/endpoint.js';

const SOURCES: SettingSources = {
  userId: 'default',
  workspaceId: 'default',
  baseUrl: 'env',
  apiKey: 'env',
  model: 'env',
};

describe('没解析出地址时', () => {
  it('点名缺了哪几项，且**一个请求都不发**', async () => {
    let probed = 0;
    const facts = await probeEndpoint({
      baseUrl: undefined,
      missing: ['TOPOS_BASE_URL', 'TOPOS_API_KEY'],
      sources: SOURCES,
      probe: async () => {
        probed += 1;
        return { ok: true, detail: '' };
      },
    });

    expect([probed, facts.configured, facts.reachable, [...facts.missing]]).toEqual([
      0,
      false,
      undefined,
      ['TOPOS_BASE_URL', 'TOPOS_API_KEY'],
    ]);
  });
});

describe('解析出地址时', () => {
  it('把地址原样交给探针，结论照抄', async () => {
    const seen: string[] = [];
    const facts = await probeEndpoint({
      baseUrl: 'http://127.0.0.1:1/v1',
      missing: [],
      sources: SOURCES,
      probe: async (url) => {
        seen.push(url);
        return { ok: false, detail: 'connect ECONNREFUSED' };
      },
    });

    expect([seen, facts.configured, facts.reachable, facts.detail]).toEqual([
      ['http://127.0.0.1:1/v1'],
      true,
      false,
      'connect ECONNREFUSED',
    ]);
  });

  /**
   * **探针自己炸了也只输在这一项上。**
   *
   * 缺省探针内部已经兜住了，但探针是转出去的接缝——宿主换一个实现进来就不再有
   * 那道兜底。自检的存在意义就是在环境不全时说清缺了什么，它自己先崩掉，
   * 等于把"哪里坏了"换成了"整个都坏了"。
   */
  it('探针实现有 bug 时归为不可达，而不是抛出去', async () => {
    const facts = await probeEndpoint({
      baseUrl: 'http://127.0.0.1:1/v1',
      missing: [],
      sources: SOURCES,
      probe: () => Promise.reject(new Error('探针实现有 bug')),
    });

    expect([facts.configured, facts.reachable, facts.detail]).toEqual([
      true,
      false,
      '探针实现有 bug',
    ]);
  });

  it('出处原样带出——"这次用的密钥到底来自哪儿"要答得上来', async () => {
    const facts = await probeEndpoint({
      baseUrl: 'http://127.0.0.1:1/v1',
      missing: [],
      sources: { ...SOURCES, apiKey: 'file' },
      probe: async () => ({ ok: true, detail: 'HTTP 200' }),
    });

    expect(facts.sources.apiKey).toBe('file');
  });
});

describe('缺省探针', () => {
  it('真发一次请求：4xx 也算通，因为探的是链路不是状态码', async () => {
    const server = createServer((_request, response) => {
      response.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    try {
      const facts = await probeEndpoint({
        baseUrl: `http://127.0.0.1:${port}/v1`,
        missing: [],
        sources: SOURCES,
      });

      expect([facts.reachable, facts.detail]).toEqual([true, 'HTTP 404']);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('连不上时如实报不可达，而不是抛出去', async () => {
    // 端口 1 是保留端口，本机不会有人在听；连接被拒即刻返回，不会拖慢用例。
    const facts = await probeEndpoint({
      baseUrl: 'http://127.0.0.1:1/v1',
      missing: [],
      sources: SOURCES,
      timeoutMs: 2_000,
    });

    expect([facts.configured, facts.reachable]).toEqual([true, false]);
  });
});
