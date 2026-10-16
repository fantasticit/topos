import type { SessionEvent, ToolContext } from '@topos/core';
import { untrustedContentNote } from '@topos/core/extension';
import { afterEach, describe, expect, it } from 'vitest';

import { WEB_FETCH_EVENT } from '@/events';
import {
  createFetchTool,
  fetchTarget,
  MAX_BODY_CHARS,
  MAX_OUTPUT_CHARS,
  renderPage,
  TRUNCATED_NOTE,
} from '@/fetch-tool';
import type { FetchOptions } from '@/fetch';
import { classifyAddress } from '@/validate';

import { startServer, type LocalServer } from './support/server';

const servers: LocalServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((one) => one.close()));
});

const CONTEXT = {} as ToolContext;

function toolWith(options: Partial<FetchOptions> = {}) {
  const events: SessionEvent[] = [];
  const tool = createFetchTool({
    options: () => ({
      proxy: { noProxy: [] },
      lookup: async () => [{ address: '127.0.0.1', family: 4 }],
      allowFakeIp: false,
      classify: (address, allowFakeIp) =>
        address === '127.0.0.1' ? 'public' : classifyAddress(address, allowFakeIp),
      ...options,
    }),
    signal: () => new AbortController().signal,
    audit: async (event) => {
      events.push(event);
    },
  });
  return { tool, events };
}

describe('web_fetch', () => {
  it('HTML 转 Markdown；输出依次是抓取行、外部内容前缀、正文；审计记下状态与字节', async () => {
    const server = await startServer((_request, response) => {
      response.setHeader('content-type', 'text/html; charset=utf-8');
      response.end('<h1>标题</h1><script>bad()</script><p>正文</p>');
    });
    servers.push(server);
    const { tool, events } = toolWith();
    const url = `http://site.test:${String(server.port)}/doc`;

    const result = await tool.execute({ url }, CONTEXT);
    const paragraphs = result.output.split('\n\n');

    expect(result.ok).toBe(true);
    expect(paragraphs[0]).toContain(url);
    expect(paragraphs.slice(1)).toEqual([untrustedContentNote(), '# 标题', '正文']);
    expect(events).toMatchObject([
      { extType: WEB_FETCH_EVENT, payload: { url, finalUrl: url, status: 200, truncated: false } },
    ]);
  });

  it('内网地址被拒时返回带码的失败，不抛；审计记下失败码', async () => {
    const { tool, events } = toolWith({
      classify: undefined,
      lookup: async () => [{ address: '10.0.0.1', family: 4 }],
    });

    const result = await tool.execute({ url: 'http://internal.test/' }, CONTEXT);

    expect([result.ok, result.code, result.output.startsWith('WEB_BLOCKED_URL')]).toEqual([
      false,
      'external-tool-failed',
      true,
    ]);
    expect(events).toMatchObject([
      { payload: { url: 'http://internal.test/', code: 'WEB_BLOCKED_URL' } },
    ]);
  });

  it('缺 url 或 URL 写错是 invalid-input', async () => {
    const { tool } = toolWith();

    expect((await tool.execute({}, CONTEXT)).code).toBe('invalid-input');
    expect((await tool.execute({ url: 'ftp://site.test/' }, CONTEXT)).code).toBe('invalid-input');
  });
});

describe('输出上限', () => {
  const page = (text: string, truncated = false) =>
    ({
      url: 'https://docs.test/',
      status: 200,
      kind: 'text',
      text,
      bytes: text.length,
      truncated,
    }) as const;

  it('正文超过 10 万字符截断并在末尾说明', async () => {
    const output = await renderPage(page('x'.repeat(MAX_BODY_CHARS + 10)));

    expect(output.endsWith(TRUNCATED_NOTE)).toBe(true);
    expect(output.split('\n\n')[2]).toHaveLength(MAX_BODY_CHARS);
  });

  it('读正文时已截断的也说明；整段不超过 20 万字符', async () => {
    expect((await renderPage(page('短', true))).endsWith(TRUNCATED_NOTE)).toBe(true);
    expect((await renderPage(page('短'))).endsWith(TRUNCATED_NOTE)).toBe(false);
    expect(MAX_OUTPUT_CHARS).toBeGreaterThan(MAX_BODY_CHARS + TRUNCATED_NOTE.length);
  });
});

describe('审批目标', () => {
  it('声明为只读网络取用', () => {
    const { tool } = toolWith();

    expect([tool.security?.effect, tool.security?.networkAccess]).toEqual(['external', 'read']);
  });

  it('协议、主机、端口；缺省端口按协议补；解析不了不给', () => {
    expect(fetchTarget({ url: 'https://Docs.Test/a' })).toEqual({
      kind: 'network',
      protocol: 'https',
      host: 'docs.test',
      port: 443,
    });
    expect(fetchTarget({ url: 'http://[::1]:8080/' })).toEqual({
      kind: 'network',
      protocol: 'http',
      host: '::1',
      port: 8080,
    });
    expect(fetchTarget({ url: '不是地址' })).toBeUndefined();
    expect(fetchTarget({})).toBeUndefined();
  });
});
