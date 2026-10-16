/**
 * `web_search` 工具层：入参、超时、失败翻译、输出结构与审计。
 *
 * 输出断言按**段落结构与引用常量**比，不抄文案：外部内容前缀用 core 的 `untrustedContentNote()`，
 * 引用提示用本包导出的常量。
 */
import type { SessionEvent, ToolContext } from '@topos/core';
import { untrustedContentNote } from '@topos/core/extension';
import { describe, expect, it } from 'vitest';

import { WEB_SEARCH_EVENT } from '@/events';
import { CITE_NOTE, createSearchTool, renderSearch } from '@/search-tool';
import { WebError, type WebSearchProvider } from '@/types';

const TARGET = { kind: 'network', protocol: 'https', host: 'search.test', port: 443 } as const;
const CONTEXT = {} as ToolContext;

function toolWith(provider: WebSearchProvider, extra: { timeoutMs?: number } = {}) {
  const events: SessionEvent[] = [];
  const tool = createSearchTool({
    provider,
    target: TARGET,
    signal: () => new AbortController().signal,
    audit: async (event) => {
      events.push(event);
    },
    ...extra,
  });
  return { tool, events };
}

const fixed: WebSearchProvider = {
  id: 'fixture',
  search: async ({ query }) => ({
    content: `${query} 的摘要`,
    sources: [
      {
        url: `https://${query}.test/1`,
        title: `${query} 一`,
        snippet: '片段',
        publishedAt: '2026-10-01',
      },
      { url: 'https://shared.test/' },
    ],
    truncated: false,
  }),
};

describe('输出结构', () => {
  it('外部内容前缀在最前，摘要、来源、引用提示依次成段', async () => {
    const { tool } = toolWith(fixed);

    const result = await tool.execute({ queries: ['a', 'b'] }, CONTEXT);
    const paragraphs = result.output.split('\n\n');

    expect(result.ok).toBe(true);
    expect(paragraphs[0]).toBe(untrustedContentNote());
    expect(paragraphs.at(-1)).toBe(CITE_NOTE);
    const sources = paragraphs.find((one) => one.includes('https://a.test/1'))?.split('\n') ?? [];
    // 来源段：一行标题 + 每个去重后的来源一行。
    expect(sources).toHaveLength(4);
    expect(sources.filter((line) => line.includes('](https://shared.test/)'))).toHaveLength(1);
  });

  it('没有标题时用域名；URL 里的括号与空格被转义，链接不断', () => {
    const output = renderSearch({
      sources: [{ url: 'https://docs.test/a (b)' }],
      truncated: false,
    });

    expect(output).toContain('[docs.test](https://docs.test/a%20%28b%29)');
  });

  it('截断时多一段提示；没有结果时只有一句，不带外部内容前缀', () => {
    const truncated = renderSearch({ sources: [{ url: 'https://a.test/' }], truncated: true });
    const empty = renderSearch({ sources: [], truncated: false });

    expect(truncated.split('\n\n')).toHaveLength(4);
    expect(empty.includes(untrustedContentNote())).toBe(false);
    expect(empty.split('\n')).toHaveLength(1);
  });
});

describe('失败与审计', () => {
  it('入参不合格是 invalid-input，不发搜索', async () => {
    let called = 0;
    const { tool } = toolWith({
      id: 'fixture',
      search: async () => {
        called += 1;
        return { sources: [], truncated: false };
      },
    });

    const result = await tool.execute({ queries: [] }, CONTEXT);

    expect([result.ok, result.code, called]).toEqual([false, 'invalid-input', 0]);
  });

  it('服务商的 WebError 原样带码返回，不抛；审计记下失败码', async () => {
    const { tool, events } = toolWith({
      id: 'fixture',
      search: async () => {
        throw new WebError('WEB_PROVIDER_CREDENTIAL_MISSING', '没有密钥');
      },
    });

    const result = await tool.execute({ queries: ['q'] }, CONTEXT);

    expect([result.ok, result.code]).toEqual([false, 'external-tool-failed']);
    expect(result.output.startsWith('WEB_PROVIDER_CREDENTIAL_MISSING')).toBe(true);
    expect(events).toMatchObject([
      {
        type: 'extension',
        extType: WEB_SEARCH_EVENT,
        payload: { queries: ['q'], results: 0, code: 'WEB_PROVIDER_CREDENTIAL_MISSING' },
      },
    ]);
  });

  it('工具级超时：服务商不返回时按时收场，报服务商错误', async () => {
    const { tool } = toolWith(
      {
        id: 'fixture',
        search: (_input, signal) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      },
      { timeoutMs: 50 },
    );

    const result = await tool.execute({ queries: ['q'] }, CONTEXT);

    expect([result.ok, result.output.startsWith('WEB_PROVIDER_ERROR')]).toEqual([false, true]);
  });

  it('成功时审计记下查询词、结果数与服务商', async () => {
    const { tool, events } = toolWith(fixed);

    await tool.execute({ queries: ['a', 'a', 'b'] }, CONTEXT);

    expect(events).toMatchObject([
      {
        extType: WEB_SEARCH_EVENT,
        payload: { queries: ['a', 'b'], results: 3, provider: 'fixture' },
      },
    ]);
  });

  it('审批目标是搜索端点的 network 目标', () => {
    const { tool } = toolWith(fixed);

    expect(tool.security?.effect).toBe('external');
    expect(tool.security?.networkAccess).toBe('read');
    expect(tool.security?.target?.({ queries: ['q'] }, CONTEXT)).toEqual(TARGET);
  });
});
