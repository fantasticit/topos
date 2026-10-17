/**
 * `web_search`：搜索网页，返回来源列表与可选摘要（design §3.4）。
 *
 * 工具层只管参数、并发、合并与渲染；搜索本身由服务商完成（`types.ts` 的
 * `WebSearchProvider`），这里不认识任何具体服务商。
 *
 * 工具级超时 30 秒，不是模型参数。
 */
import type { ApprovalMatcher, Tool, ToolInputSchema, ToolResult } from '@topos/core';
import { fieldOf, toolFailure, untrustedContentNote } from '@topos/core/extension';

import { searchAuditEvent, type AuditSink } from './events.js';
import {
  DEFAULT_MAX_RESULTS,
  mergeResults,
  normalizeQueries,
  runQueries,
  type MergedResults,
} from './search-merge.js';
import { recordAudit, webErrorOf, webFailure } from './tool-result.js';
import { recordSearchCapture, type SearchCapture } from './search-capture.js';
import {
  failureReasonOf,
  WEB_SEARCH_TOOL_NAME,
  WebError,
  type WebSearchProvider,
  type WebSource,
} from './types.js';

export const SEARCH_TIMEOUT_MS = 30_000;
export const CITE_NOTE = '回答里引用时把相关 URL 写成 Markdown 链接。';

const DESCRIPTION =
  '搜索网页，返回来源列表与可选摘要。queries 给 1–4 个查询词，结果合并。' +
  '要某一页的全文用 web_fetch。';

const SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    queries: {
      type: 'array',
      items: { type: 'string' },
      description: '1–4 个查询词，各自搜索后合并结果。',
    },
  },
  required: ['queries'],
};

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function oneLine(text: string, limit: number): string {
  const flat = text.replace(/\s+/gu, ' ').trim();
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat;
}

function sourceLine(source: WebSource): string {
  const title = linkLabelOf(source.title ?? hostOf(source.url), 200);
  const link = linkTargetOf(source.url);
  const snippet = source.snippet === undefined ? '' : ` — ${oneLine(source.snippet, 300)}`;
  const date = source.publishedAt === undefined ? '' : `（${source.publishedAt}）`;
  return `- [${title}](${link})${snippet}${date}`;
}

/** 渲染给模型的那一段。 */
export function renderSearch(merged: MergedResults): string {
  if (merged.sources.length === 0) {
    return '没有找到结果。换一种说法，或拆成更具体的查询词再搜。';
  }
  return [
    untrustedContentNote(),
    ...(merged.content === undefined ? [] : [merged.content]),
    ['来源：', ...merged.sources.map(sourceLine)].join('\n'),
    ...(merged.truncated
      ? [`（只列了前 ${String(merged.sources.length)} 条，收窄查询词可得更多。）`]
      : []),
    CITE_NOTE,
  ].join('\n\n');
}

export interface SearchToolDeps {
  readonly provider: WebSearchProvider;
  /** 搜索端点的审批目标；用户可按域名加拒绝规则。 */
  readonly target: ApprovalMatcher;
  readonly signal: () => AbortSignal;
  readonly audit?: AuditSink | undefined;
  readonly maxResults?: number | undefined;
  readonly timeoutMs?: number | undefined;
  /** 结构化结果的侧通道（结果卡用，design §3.1）；缺省写进本插件的进程内登记。 */
  readonly capture?: ((input: unknown, capture: SearchCapture) => void) | undefined;
}

async function searchAll(queries: readonly string[], deps: SearchToolDeps): Promise<MergedResults> {
  const maxResults = deps.maxResults ?? DEFAULT_MAX_RESULTS;
  const upstream = deps.signal();
  const timeout = AbortSignal.timeout(deps.timeoutMs ?? SEARCH_TIMEOUT_MS);
  try {
    const outcomes = await runQueries(
      queries,
      deps.provider,
      maxResults,
      AbortSignal.any([upstream, timeout]),
    );
    return mergeResults(outcomes, maxResults);
  } catch (error) {
    if (error instanceof WebError) {
      throw error;
    }
    if (timeout.aborted && !upstream.aborted) {
      throw new WebError(
        'WEB_PROVIDER_ERROR',
        '搜索在 30 秒内没有返回。减少查询词数量后再试。',
        'timeout',
      );
    }
    if (upstream.aborted) {
      throw new WebError('WEB_ABORTED', '搜索被取消。');
    }
    throw webErrorOf(error);
  }
}

/** 进 Markdown 链接文字的标题：压成一行、截长、去掉方括号。结果卡与写给模型的正文共用。 */
export function linkLabelOf(text: string, limit: number): string {
  return oneLine(text, limit).replace(/[[\]]/gu, '');
}

/** 进 Markdown 链接目标的地址：圆括号与空白转义，免得截断链接。 */
export function linkTargetOf(url: string): string {
  return url.replace(
    /[()\s]/gu,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`,
  );
}

export function createSearchTool(deps: SearchToolDeps): Tool {
  const capture = deps.capture ?? recordSearchCapture;
  return {
    name: WEB_SEARCH_TOOL_NAME,
    kind: 'search',
    uiPresentation: { title: '搜索网页', tone: 'cyan', icon: 'search' },
    description: DESCRIPTION,
    inputSchema: SCHEMA,
    security: { effect: 'external', networkAccess: 'read', target: () => deps.target },
    async execute(input: unknown): Promise<ToolResult> {
      const queries = normalizeQueries(fieldOf(input, 'queries'));
      if (typeof queries === 'string') {
        return toolFailure('invalid-input', queries);
      }
      let merged: MergedResults;
      try {
        merged = await searchAll(queries, deps);
      } catch (error) {
        const failure = webErrorOf(error);
        capture(input, { kind: 'failed', queries, reason: failureReasonOf(failure) });
        await recordAudit(
          deps.audit,
          searchAuditEvent({ queries, results: 0, provider: deps.provider.id, code: failure.code }),
        );
        return webFailure(failure);
      }
      capture(input, {
        kind: 'done',
        queries,
        sources: merged.sources,
        truncated: merged.truncated,
      });
      await recordAudit(
        deps.audit,
        searchAuditEvent({ queries, results: merged.sources.length, provider: deps.provider.id }),
      );
      return { ok: true, output: renderSearch(merged) };
    },
  };
}
