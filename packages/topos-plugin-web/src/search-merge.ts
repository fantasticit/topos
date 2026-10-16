/**
 * 多个查询词：校验、并发、合并（报告 §3.1）。
 *
 * - 校验：1–4 个，空串拒，去重后保持原顺序。
 * - 并发：共用一个取消信号；任一个失败就取消其余，等全部落定后抛**第一个**错误——
 *   被取消的那几个随后也会失败，它们的错误不是原因。
 * - 合并：按名次轮流取（各查询第 1 条，再各查询第 2 条……），按 URL 去重，取满上限为止；
 *   有被丢掉的就标截断。各查询的摘要回答按「### 查询词」分段。
 */
import type { WebSearchProvider, WebSearchResult, WebSource } from './types.js';

export const MAX_QUERIES = 4;
export const DEFAULT_MAX_RESULTS = 8;

/** 校验并规整 `queries`。不合格返回一句给模型的话。 */
export function normalizeQueries(raw: unknown): readonly string[] | string {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_QUERIES) {
    return `queries 必须是 1–${String(MAX_QUERIES)} 个查询词组成的数组。`;
  }
  if (raw.some((one) => typeof one !== 'string' || one.trim() === '')) {
    return 'queries 里每一项都必须是非空字符串。';
  }
  return [...new Set((raw as string[]).map((one) => one.trim()))];
}

export interface QueryOutcome {
  readonly query: string;
  readonly result: WebSearchResult;
}

/** 并发跑全部查询；一个失败取消其余，抛第一个错误。 */
export async function runQueries(
  queries: readonly string[],
  provider: WebSearchProvider,
  maxResults: number,
  signal: AbortSignal,
): Promise<readonly QueryOutcome[]> {
  const controller = new AbortController();
  const shared = AbortSignal.any([signal, controller.signal]);
  const failures: unknown[] = [];
  const settled = await Promise.all(
    queries.map(async (query) => {
      try {
        return { query, result: await provider.search({ query, maxResults }, shared) };
      } catch (error) {
        failures.push(error);
        controller.abort();
        return undefined;
      }
    }),
  );
  if (failures.length > 0) {
    throw failures[0];
  }
  return settled.filter((one): one is QueryOutcome => one !== undefined);
}

export interface MergedResults {
  readonly content?: string | undefined;
  readonly sources: readonly WebSource[];
  readonly truncated: boolean;
}

function mergedContent(outcomes: readonly QueryOutcome[]): string | undefined {
  const parts = outcomes.filter((one) => (one.result.content ?? '').trim() !== '');
  if (parts.length === 0) {
    return undefined;
  }
  if (outcomes.length === 1) {
    return parts[0]?.result.content?.trim();
  }
  return parts.map((one) => `### ${one.query}\n\n${one.result.content?.trim() ?? ''}`).join('\n\n');
}

/** 按名次轮流取、按 URL 去重、取满上限。 */
export function mergeResults(outcomes: readonly QueryOutcome[], maxResults: number): MergedResults {
  const seen = new Set<string>();
  const sources: WebSource[] = [];
  let dropped = outcomes.some((one) => one.result.truncated);
  const longest = Math.max(0, ...outcomes.map((one) => one.result.sources.length));
  for (let rank = 0; rank < longest; rank += 1) {
    for (const outcome of outcomes) {
      const source = outcome.result.sources[rank];
      if (source === undefined || seen.has(source.url)) {
        continue;
      }
      seen.add(source.url);
      if (sources.length >= maxResults) {
        dropped = true;
        continue;
      }
      sources.push(source);
    }
  }
  const content = mergedContent(outcomes);
  return { ...(content === undefined ? {} : { content }), sources, truncated: dropped };
}
