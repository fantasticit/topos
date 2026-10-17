/**
 * `web_search` 结果卡（spec R4，design §3.1）接在真实运行上：真会话日志、真事件总线、真工具分派。
 * 唯一的替身是搜索服务商。判事件形状与描述符结构，不判措辞。
 */
import { AsyncLocalStorage } from 'node:async_hooks';

import { afterEach, describe, expect, it } from 'vitest';

import type { RunInterceptor, SessionEvent, Tool, ToolExtension } from '@topos/core';
import { replayEvents, TOOLS_POST_EXECUTE, TOOLS_PRE_EXECUTE } from '@topos/core';
import type { ExtensionDisplay } from '@topos/core/extension';
import {
  makeAgentFixture,
  textStep,
  toolStep,
  userInput,
  type AgentFixture,
  type ScriptedCall,
} from '@topos/core/testing';

import {
  searchCardDisplayOf,
  WEB_SEARCH_CARD_EVENT,
  webSearchCardInterceptor,
} from '@/search-card';
import { createSearchTool } from '@/search-tool';
import { WebError, type WebSearchProvider, type WebSearchResult } from '@/types';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const TARGET = { kind: 'network', protocol: 'https', host: 'search.test', port: 443 } as const;

function provider(answer: (query: string) => WebSearchResult | Error): WebSearchProvider {
  return {
    id: 'fake',
    async search({ query }) {
      const result = answer(query);
      if (result instanceof Error) {
        throw result;
      }
      return result;
    },
  };
}

function found(query: string, count = 1): WebSearchResult {
  return {
    content: `服务商摘要-${query}`,
    sources: Array.from({ length: count }, (_, index) => ({
      url: `https://site${String(index)}.test/${encodeURIComponent(query)}`,
      title: `标题 ${query} ${String(index)}`,
      snippet: `摘要句-${query}`,
      publishedAt: '2026-10-01',
    })),
    truncated: false,
  };
}

function searchTool(search: WebSearchProvider, extra: Partial<Tool> = {}): ToolExtension {
  return ({ run }) => [
    {
      ...createSearchTool({ provider: search, target: TARGET, signal: () => run.signal }),
      ...extra,
    },
  ];
}

interface Run {
  readonly records: readonly SessionEvent[];
  readonly cards: readonly ExtensionDisplay[];
  readonly live: number;
}

async function run(
  calls: readonly ScriptedCall[],
  search: WebSearchProvider,
  interceptors: readonly RunInterceptor[] = [],
): Promise<Run> {
  fixture = await makeAgentFixture({ attempts: [toolStep(calls), textStep('好')] });
  const agent = fixture.agent({
    systemPrompt: false,
    toolExtensions: [searchTool(search)],
    runInterceptors: [webSearchCardInterceptor, ...interceptors],
  });
  await agent.start({ input: userInput('搜') });
  const records = await fixture.records();
  const cards = records.flatMap((event) => {
    if (event.type !== 'extension' || event.extType !== WEB_SEARCH_CARD_EVENT) {
      return [];
    }
    const presentation = event.uiPresentation as
      { readonly kind: string; readonly descriptor?: ExtensionDisplay } | undefined;
    return presentation?.descriptor === undefined ? [] : [presentation.descriptor];
  });
  const live = fixture.events.filter(
    (event) => event.type === '$unknown' && event.unknownType === WEB_SEARCH_CARD_EVENT,
  ).length;
  return { records, cards, live };
}

const call = (callId: string, queries: readonly string[]): ScriptedCall => ({
  callId,
  name: 'web_search',
  input: { queries },
});

function markdownOf(card: ExtensionDisplay | undefined): string {
  const block = card?.blocks?.[0];
  return block?.kind === 'text' ? block.text : '';
}

describe('前提（design §3.1）：执行不在执行后拦截点 next() 的异步上下文里', () => {
  it('工具先执行完，执行后链条才开始；包在 next() 外的 AsyncLocalStorage 在执行时取不到值', async () => {
    const storage = new AsyncLocalStorage<string>();
    const order: string[] = [];
    let seen: string | undefined = 'unset';
    const probe: RunInterceptor = {
      id: 'probe',
      order: 101,
      attach({ run: current }) {
        return current.session.workspace.process.registry.events.use(
          TOOLS_POST_EXECUTE,
          async (_payload, next) => {
            order.push('post');
            return storage.run('in-post', next);
          },
        );
      },
    };
    const search = provider((query) => {
      order.push('execute');
      seen = storage.getStore();
      return found(query);
    });

    await run([call('c1', ['甲'])], search, [probe]);

    expect([order, seen]).toEqual([['execute', 'post'], undefined]);
  });
});

describe('结果卡', () => {
  it('成功：封存描述符的会话事件 + 实时帧，键与吸收指向这一次调用，缺省收起，不进模型', async () => {
    const { records, cards, live } = await run(
      [call('c1', ['甲', '乙'])],
      provider((q) => found(q, 2)),
    );

    const event = records.find(
      (one) => one.type === 'extension' && one.extType === WEB_SEARCH_CARD_EVENT,
    );
    expect(event).toMatchObject({ modelProjection: { version: 1, kind: 'none' } });
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      key: 'tool:c1',
      absorbsToolCallId: 'c1',
      initiallyExpanded: false,
    });
    expect(cards[0]?.status).toBeUndefined();
    expect(live).toBe(1);
    // 合并后 4 条来源各一行编号链接。
    expect(markdownOf(cards[0]).match(/^\d+\. \[/gmu)).toHaveLength(4);
  });

  it('卡里只有来源：没有来源摘要句与服务商摘要回答（裁决 Q4）', async () => {
    const { cards } = await run(
      [call('c1', ['甲'])],
      provider((q) => found(q)),
    );

    const text = JSON.stringify(cards[0]);
    expect(text).not.toContain('摘要句-');
    expect(text).not.toContain('服务商摘要-');
  });

  it('同一次响应里两个入参逐字相同的调用：各发各的卡，不串', async () => {
    const { cards } = await run(
      [call('c1', ['同']), call('c2', ['同'])],
      provider((q) => found(q, 1)),
    );

    expect(cards.map((card) => card.absorbsToolCallId).sort()).toEqual(['c1', 'c2']);
  });

  it('失败：卡级状态 failed + callout 说明，描述符里没有错误码', async () => {
    const { cards } = await run(
      [call('c1', ['甲'])],
      provider(() => new WebError('WEB_PROVIDER_ERROR', '拒绝', 'credential-rejected')),
    );

    expect(cards[0]?.status).toBe('failed');
    expect(cards[0]?.blocks?.[0]).toMatchObject({ kind: 'text', format: 'callout' });
    expect(JSON.stringify(cards[0])).not.toMatch(/WEB_[A-Z_]+/u);
  });

  it('无结果：摘要说明、无正文、无状态标记', async () => {
    const { cards } = await run(
      [call('c1', ['甲'])],
      provider(() => ({ sources: [], truncated: false })),
    );

    expect([cards[0]?.blocks, cards[0]?.status]).toEqual([undefined, undefined]);
  });

  it('别的工具与别的运行不发卡；侧通道没有数据（被替代执行）时保留通用工具行', async () => {
    const substitute: RunInterceptor = {
      id: 'substitute',
      order: 102,
      attach({ run: current }) {
        return current.session.workspace.process.registry.events.use(
          TOOLS_PRE_EXECUTE,
          async () => ({ kind: 'substitute' as const, result: { ok: true, output: '缓存' } }),
        );
      },
    };

    const { cards, records } = await run([call('c1', ['甲'])], provider(found), [substitute]);

    expect(cards).toHaveLength(0);
    expect(records.some((event) => event.type === 'tool.result')).toBe(true);
  });

  it('输出被外层拦截器改写（溢出策略那一类）：卡片照常，来自侧通道而非正文', async () => {
    const rewrite: RunInterceptor = {
      id: 'rewrite',
      order: 20,
      attach({ run: current }) {
        return current.session.workspace.process.registry.events.use(
          TOOLS_POST_EXECUTE,
          async (_payload, next) => {
            const outcome = await next();
            return { ...outcome, result: { ...outcome.result, output: '已改写' } };
          },
        );
      },
    };

    const { cards } = await run(
      [call('c1', ['甲'])],
      provider((q) => found(q, 3)),
      [rewrite],
    );

    expect(markdownOf(cards[0]).match(/^\d+\. \[/gmu)).toHaveLength(3);
  });

  it('回放由封存描述符还原，不需要在线插件', async () => {
    const { records } = await run(
      [call('c1', ['甲'])],
      provider((q) => found(q)),
    );

    const replayed = replayEvents(records.map((value, index) => ({ seq: index + 1, value })));
    expect(
      replayed.filter(
        (event) => event.type === '$unknown' && event.unknownType === WEB_SEARCH_CARD_EVENT,
      ),
    ).toHaveLength(1);
  });
});

describe('描述符纯函数', () => {
  it('回包无法识别是失败，不是无结果；取消是 stopped', () => {
    const failed = searchCardDisplayOf('c1', {
      kind: 'failed',
      queries: ['甲'],
      reason: 'unrecognized-response',
    });
    const cancelled = searchCardDisplayOf('c1', {
      kind: 'failed',
      queries: ['甲'],
      reason: 'cancelled',
    });

    expect([failed.status, cancelled.status]).toEqual(['failed', 'stopped']);
  });

  it('截断或超出正文预算：只列放得下的，末尾多一段说明；非网页地址不做成链接', () => {
    const long = 'x'.repeat(600);
    const sources = Array.from({ length: 8 }, (_, index) => ({
      url: `https://site.test/${String(index)}/${long}`,
      title: `标题${String(index)}`,
    }));
    const card = searchCardDisplayOf('c1', {
      kind: 'done',
      queries: ['甲'],
      sources,
      truncated: false,
    });
    const text = markdownOf(card);
    const listed = text.match(/^\d+\. /gmu)?.length ?? 0;

    expect(listed).toBeLessThan(8);
    expect(text.length).toBeLessThan(4_000);
    expect(text.split('\n\n')).toHaveLength(2);

    const unsafe = searchCardDisplayOf('c1', {
      kind: 'done',
      queries: ['甲'],
      sources: [{ url: 'javascript:alert(1)', title: '脚本' }],
      truncated: true,
    });
    expect(markdownOf(unsafe)).not.toContain('](');
    expect(markdownOf(unsafe).split('\n\n')).toHaveLength(2);
  });

  it('回包里的日期与非网页地址按纯文字转义，不能塞进图片或链接语法；超长地址的第一条也列得出', () => {
    const card = searchCardDisplayOf('c1', {
      kind: 'done',
      queries: ['甲'],
      sources: [
        { url: 'https://site.test/a', title: '甲', publishedAt: '![x](https://evil.test/p.png)' },
        { url: 'mailto:(x)', title: '乙' },
      ],
      truncated: false,
    });
    const long = searchCardDisplayOf('c1', {
      kind: 'done',
      queries: ['甲'],
      sources: [{ url: `https://site.test/${'x'.repeat(5_000)}`, title: '长' }],
      truncated: false,
    });

    expect(markdownOf(card)).not.toContain('![');
    expect(markdownOf(card).match(/\]\(/gu)).toHaveLength(1);
    expect(markdownOf(long).match(/^\d+\. /gmu)).toHaveLength(1);
  });
});
