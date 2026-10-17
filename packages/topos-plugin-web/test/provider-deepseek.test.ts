import type { SessionEvent } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import { WEB_SEARCH_REQUEST_EVENT } from '@/events';
import {
  createDeepSeekSearchProvider,
  deepSeekSearchEndpointOf,
  parseSearchResponse,
} from '@/provider-deepseek';
import { WebError } from '@/types';

import { startServer, type LocalServer } from './support/server';

const servers: LocalServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((one) => one.close()));
});

/** 一份照 Anthropic 服务端搜索工具形态写的回包。 */
const RESPONSE = {
  content: [
    { type: 'server_tool_use', id: 'u1', name: 'web_search', input: { query: '甲' } },
    {
      type: 'web_search_tool_result',
      tool_use_id: 'u1',
      content: [
        {
          type: 'web_search_result',
          url: 'https://a.test/1',
          title: '第一条',
          page_age: '2026-10-01',
        },
        { type: 'web_search_result', url: 'https://a.test/2', title: '第二条' },
        { type: 'web_search_result', url: 'https://a.test/1', title: '重复' },
      ],
    },
    {
      type: 'text',
      text: '摘要回答',
      citations: [
        { type: 'web_search_result_location', url: 'https://a.test/1', cited_text: '先出现的引文' },
        { type: 'web_search_result_location', url: 'https://a.test/1', cited_text: '后出现的引文' },
      ],
    },
  ],
};

describe('端点推导', () => {
  const ok = (endpoint: string) => ({ endpoint });
  const no = (problem: string) => ({ problem });

  it('DeepSeek 渠道由 origin 推出；其余渠道没有端点（渠道不受支持）', () => {
    expect(deepSeekSearchEndpointOf('https://api.deepseek.com/v1', undefined)).toEqual(
      ok('https://api.deepseek.com/anthropic/v1/messages'),
    );
    expect(deepSeekSearchEndpointOf('https://api.deepseek.com', undefined)).toEqual(
      ok('https://api.deepseek.com/anthropic/v1/messages'),
    );
    expect(deepSeekSearchEndpointOf('http://127.0.0.1:8080/v1', undefined)).toEqual(
      no('unsupported-channel'),
    );
    expect(deepSeekSearchEndpointOf('不是地址', undefined)).toEqual(no('unsupported-channel'));
  });

  it('覆盖值只收 https（否则覆盖无效）；渠道不是 DeepSeek 时还要显式确认', () => {
    const deepseek = 'https://api.deepseek.com/v1';
    const other = 'http://127.0.0.1:8080/v1';
    const override = ' https://search.test/messages ';
    const plain = 'http://search.test/messages';

    expect(deepSeekSearchEndpointOf(deepseek, override)).toEqual(
      ok('https://search.test/messages'),
    );
    expect(deepSeekSearchEndpointOf(deepseek, plain)).toEqual(no('invalid-override'));
    expect(deepSeekSearchEndpointOf(other, override)).toEqual(no('unsupported-channel'));
    expect(deepSeekSearchEndpointOf(other, override, true)).toEqual(
      ok('https://search.test/messages'),
    );
    expect(deepSeekSearchEndpointOf(other, plain, true)).toEqual(no('invalid-override'));
    expect(deepSeekSearchEndpointOf(other, undefined, true)).toEqual(no('unsupported-channel'));
  });
});

describe('解析', () => {
  it('取结果块的 url / title / page_age，摘要按 URL 关联第一次出现的引文，URL 去重', () => {
    expect(parseSearchResponse(RESPONSE, 8)).toEqual({
      content: '摘要回答',
      sources: [
        {
          url: 'https://a.test/1',
          title: '第一条',
          snippet: '先出现的引文',
          publishedAt: '2026-10-01',
        },
        { url: 'https://a.test/2', title: '第二条' },
      ],
      truncated: false,
    });
  });

  it('超过上限截断并标记', () => {
    const parsed = parseSearchResponse(RESPONSE, 1);

    expect(parsed.sources.map((one) => one.url)).toEqual(['https://a.test/1']);
    expect(parsed.truncated).toBe(true);
  });

  it('一个结果块都没有就报 WEB_PROVIDER_ERROR，不从正文里抠链接', () => {
    const textOnly = { content: [{ type: 'text', text: '参见 https://a.test/1' }] };

    expect(() => parseSearchResponse(textOnly, 8)).toThrow(WebError);
    expect(() => parseSearchResponse({}, 8)).toThrow(WebError);
  });

  it('结果块在、但一条结果都没有：不报错，来源为空', () => {
    const empty = { content: [{ type: 'web_search_tool_result', content: [] }] };

    expect(parseSearchResponse(empty, 8)).toEqual({ sources: [], truncated: false });
  });
});

describe('请求', () => {
  it('照 Anthropic 格式发请求：两种鉴权头、服务端搜索工具、不跟随重定向；每次请求落一条审计', async () => {
    let body = '';
    const server = await startServer((request, response) => {
      request.on('data', (chunk: Buffer) => {
        body += chunk.toString('utf8');
      });
      request.on('end', () => {
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify(RESPONSE));
      });
    });
    servers.push(server);
    const events: SessionEvent[] = [];
    const provider = createDeepSeekSearchProvider({
      endpoint: `http://127.0.0.1:${String(server.port)}/anthropic/v1/messages`,
      apiKey: 'sk-fixture',
      model: 'deepseek-chat',
      fetchImpl: fetch,
      audit: async (event) => {
        events.push(event);
      },
    });

    const result = await provider.search(
      { query: '甲', maxResults: 8 },
      new AbortController().signal,
    );

    const headers = server.requests[0]?.headers ?? {};
    const sent = JSON.parse(body) as Record<string, unknown>;
    expect(result.sources).toHaveLength(2);
    expect([headers['x-api-key'], headers.authorization, headers['anthropic-version']]).toEqual([
      'sk-fixture',
      'Bearer sk-fixture',
      '2023-06-01',
    ]);
    expect(sent).toMatchObject({
      model: 'deepseek-chat',
      max_tokens: 4096,
      tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }],
    });
    expect(events.map((one) => (one.type === 'extension' ? one.extType : one.type))).toEqual([
      WEB_SEARCH_REQUEST_EVENT,
    ]);
    expect(events[0]).toMatchObject({ payload: { query: '甲', results: 2, status: 200 } });
  });

  it('端点回 3xx 不跟随；回 401 报服务商错误；没有密钥报 WEB_PROVIDER_CREDENTIAL_MISSING', async () => {
    const server = await startServer((request, response) => {
      if (request.url === '/moved') {
        response.writeHead(302, { location: '/elsewhere' });
        response.end();
        return;
      }
      response.writeHead(401);
      response.end();
    });
    servers.push(server);
    const providerAt = (path: string, apiKey = 'sk') =>
      createDeepSeekSearchProvider({
        endpoint: `http://127.0.0.1:${String(server.port)}${path}`,
        apiKey,
        model: 'm',
        fetchImpl: fetch,
      });
    const signal = new AbortController().signal;
    const codeOf = (run: Promise<unknown>) =>
      run.then(
        () => 'ok',
        (error: unknown) => (error instanceof WebError ? error.code : 'raw-error'),
      );

    expect(await codeOf(providerAt('/moved').search({ query: 'q', maxResults: 8 }, signal))).toBe(
      'raw-error',
    );
    expect(await codeOf(providerAt('/denied').search({ query: 'q', maxResults: 8 }, signal))).toBe(
      'WEB_PROVIDER_ERROR',
    );
    expect(
      await codeOf(providerAt('/denied', ' ').search({ query: 'q', maxResults: 8 }, signal)),
    ).toBe('WEB_PROVIDER_CREDENTIAL_MISSING');
    expect(server.requests.map((one) => one.url)).toEqual(['/moved', '/denied']);
  });

  it('失败类别（结果卡用）：401/403 凭据被拒、其他状态错误、非 JSON 与无结果块都是回包无法识别', async () => {
    const server = await startServer((request, response) => {
      const answers: Record<string, [number, string]> = {
        '/denied': [403, '{}'],
        '/broken': [502, '{}'],
        '/html': [200, '<html></html>'],
        '/empty': [200, '{"content":[]}'],
      };
      const [status, body] = answers[request.url ?? ''] ?? [404, ''];
      response.writeHead(status);
      response.end(body);
    });
    servers.push(server);
    const reasonAt = (path: string) =>
      createDeepSeekSearchProvider({
        endpoint: `http://127.0.0.1:${String(server.port)}${path}`,
        apiKey: 'sk',
        model: 'm',
        fetchImpl: fetch,
      })
        .search({ query: 'q', maxResults: 8 }, new AbortController().signal)
        .then(
          () => 'ok',
          (error: unknown) => (error instanceof WebError ? error.reason : 'raw-error'),
        );

    expect([
      await reasonAt('/denied'),
      await reasonAt('/broken'),
      await reasonAt('/html'),
      await reasonAt('/empty'),
    ]).toEqual([
      'credential-rejected',
      'service-error',
      'unrecognized-response',
      'unrecognized-response',
    ]);
  });
});
