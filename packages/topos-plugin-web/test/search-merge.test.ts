import { describe, expect, it } from 'vitest';

import { mergeResults, normalizeQueries, runQueries, type QueryOutcome } from '@/search-merge';
import { WebError, type WebSearchProvider, type WebSearchResult } from '@/types';

function outcome(
  query: string,
  urls: string[],
  extra: Partial<WebSearchResult> = {},
): QueryOutcome {
  return { query, result: { sources: urls.map((url) => ({ url })), truncated: false, ...extra } };
}

describe('查询词校验', () => {
  it('1–4 个、非空、去重保序', () => {
    expect(normalizeQueries([' 甲 ', '乙', '甲'])).toEqual(['甲', '乙']);
    expect(typeof normalizeQueries([])).toBe('string');
    expect(typeof normalizeQueries(['a', 'b', 'c', 'd', 'e'])).toBe('string');
    expect(typeof normalizeQueries(['a', '  '])).toBe('string');
    expect(typeof normalizeQueries('甲')).toBe('string');
    expect(typeof normalizeQueries([1])).toBe('string');
  });
});

describe('合并', () => {
  it('按名次轮流取，按 URL 去重', () => {
    const merged = mergeResults(
      [
        outcome('甲', ['https://a.test/1', 'https://a.test/2', 'https://shared.test/']),
        outcome('乙', ['https://shared.test/', 'https://b.test/1']),
      ],
      8,
    );

    expect(merged.sources.map((one) => one.url)).toEqual([
      'https://a.test/1',
      'https://shared.test/',
      'https://a.test/2',
      'https://b.test/1',
    ]);
    expect(merged.truncated).toBe(false);
  });

  it('取满上限为止，丢过的标截断；单个查询的截断也传上来', () => {
    const many = mergeResults(
      [
        outcome('甲', ['https://a.test/1', 'https://a.test/2']),
        outcome('乙', ['https://b.test/1']),
      ],
      2,
    );
    const single = mergeResults([outcome('甲', ['https://a.test/1'], { truncated: true })], 8);

    expect(many.sources.map((one) => one.url)).toEqual(['https://a.test/1', 'https://b.test/1']);
    expect(many.truncated).toBe(true);
    expect(single.truncated).toBe(true);
  });

  it('多查询的摘要按「### 查询词」分段；单查询原样', () => {
    const multi = mergeResults(
      [
        outcome('甲', [], { content: '甲的摘要' }),
        outcome('乙', []),
        outcome('丙', [], { content: '丙的摘要' }),
      ],
      8,
    );
    const single = mergeResults([outcome('甲', [], { content: ' 只有一段 ' })], 8);

    expect(multi.content).toBe('### 甲\n\n甲的摘要\n\n### 丙\n\n丙的摘要');
    expect(single.content).toBe('只有一段');
  });
});

describe('并发与取消', () => {
  it('并发发出；一个失败就取消其余，抛第一个错误', async () => {
    const started: string[] = [];
    const aborted: string[] = [];
    const provider: WebSearchProvider = {
      id: 'fixture',
      search: ({ query }, signal) => {
        started.push(query);
        if (query === '坏') {
          return Promise.reject(new WebError('WEB_PROVIDER_ERROR', '第一个错误'));
        }
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            aborted.push(query);
            reject(new Error('被取消'));
          });
        });
      },
    };

    const failure = await runQueries(
      ['慢1', '坏', '慢2'],
      provider,
      8,
      new AbortController().signal,
    ).catch((error: unknown) => error);

    expect(started).toEqual(['慢1', '坏', '慢2']);
    expect(aborted.sort()).toEqual(['慢1', '慢2']);
    expect((failure as WebError).message).toBe('第一个错误');
  });

  it('全部成功时按查询顺序交回', async () => {
    const provider: WebSearchProvider = {
      id: 'fixture',
      search: async ({ query }) => ({
        sources: [{ url: `https://${query}.test/` }],
        truncated: false,
      }),
    };

    const outcomes = await runQueries(['a', 'b'], provider, 8, new AbortController().signal);

    expect(outcomes.map((one) => one.query)).toEqual(['a', 'b']);
  });
});
