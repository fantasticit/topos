/**
 * DeepSeek 原生搜索（design §3.3，报告 §3.1）。
 *
 * 搜索在 DeepSeek 服务端完成：往它的 Anthropic 格式端点发一次带服务端工具
 * `web_search_20250305` 的 messages 请求，从回包里取结果块。
 *
 * - **凭据与端点来自绑定的模型档案**：密钥是该档案渠道的密钥，端点由渠道 origin 推出
 *   （`<origin>/anthropic/v1/messages`），可在用户配置 `topos.web.search.baseUrl` 覆盖。
 *   渠道不是 DeepSeek 且没有覆盖值时没有端点，`web_search` 不装（`runtime.ts` 的 `searchServiceOf`）。
 * - **解析只认结果块**：取 `web_search_tool_result` 里各项的 `url` / `title` / `page_age`；
 *   摘要不在结果项里，在 `text` 块的 `citations[]` 中按 URL 关联 `cited_text`（同一 URL 取第一次）。
 *   **一个结果块都没有就报错**，不退回到从回答正文里抠链接——那样得到的链接没有经过搜索。
 * - 每次请求落一条审计事件（端点、查询词、结果数、耗时），不含响应正文。
 */
import type { AuditSink } from './events.js';
import { searchRequestAuditEvent } from './events.js';
import type { SearchHttp } from './routed-http.js';
import { WebError, type WebSearchProvider, type WebSearchResult, type WebSource } from './types.js';

export const DEEPSEEK_PROVIDER_ID = 'deepseek';
const DEEPSEEK_ORIGIN = 'https://api.deepseek.com';
const MESSAGES_PATH = '/anthropic/v1/messages';
const MAX_TOKENS = 4096;
const MAX_USES = 5;

function originOf(url: string): string | undefined {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

function httpsUrl(url: string): string | undefined {
  try {
    return new URL(url).protocol === 'https:' ? url : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 渠道是不是 DeepSeek（按渠道地址的 origin 判）。端点推导与配置页的状态细分（`search-status.ts`）共用这一处。
 */
export function isDeepSeekChannel(channelBaseUrl: string): boolean {
  return originOf(channelBaseUrl) === DEEPSEEK_ORIGIN;
}

/** 推不出搜索端点的两种原因：覆盖值不是 https 地址，或渠道不是 DeepSeek 且未显式确认覆盖。 */
export type SearchEndpointProblem = 'invalid-override' | 'unsupported-channel';

export type SearchEndpointResult =
  { readonly endpoint: string } | { readonly problem: SearchEndpointProblem };

/**
 * 搜索端点，或推不出来的原因。
 *
 * - 渠道是 DeepSeek：缺省由 origin 推出；覆盖值只收 https；
 * - 渠道不是 DeepSeek：**必须同时**给 https 覆盖值与显式确认（`allowNonDeepseekChannel`）——
 *   否则那个渠道的密钥会被发到一个与渠道无关的端点上，而用户未必意识到；
 * - 都不满足给出原因，`web_search` 不装，「插件」页卡片按原因说明（`readiness.ts`）。
 */
export function deepSeekSearchEndpointOf(
  channelBaseUrl: string,
  override: string | undefined,
  allowNonDeepseekChannel = false,
): SearchEndpointResult {
  const trimmed = override?.trim() ?? '';
  const explicit = trimmed === '' ? undefined : httpsUrl(trimmed);
  if (trimmed !== '' && explicit === undefined) {
    return { problem: 'invalid-override' };
  }
  if (isDeepSeekChannel(channelBaseUrl)) {
    return { endpoint: explicit ?? `${DEEPSEEK_ORIGIN}${MESSAGES_PATH}` };
  }
  return allowNonDeepseekChannel && explicit !== undefined
    ? { endpoint: explicit }
    : { problem: 'unsupported-channel' };
}

export interface DeepSeekProviderOptions {
  readonly endpoint: string;
  readonly apiKey: string;
  readonly model: string;
  readonly fetchImpl: SearchHttp;
  readonly audit?: AuditSink | undefined;
  readonly now?: (() => number) | undefined;
}

type Json = Readonly<Record<string, unknown>>;

function recordOf(value: unknown): Json | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Json)
    : undefined;
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function blocksOf(body: unknown): readonly Json[] {
  const content = recordOf(body)?.content;
  if (!Array.isArray(content)) {
    return [];
  }
  return content.flatMap((one): Json[] => {
    const block = recordOf(one);
    return block === undefined ? [] : [block];
  });
}

/** `text` 块里的引文：URL → 第一次出现的 `cited_text`。 */
function citedTextByUrl(blocks: readonly Json[]): ReadonlyMap<string, string> {
  const cited = new Map<string, string>();
  for (const block of blocks) {
    if (block.type !== 'text' || !Array.isArray(block.citations)) {
      continue;
    }
    for (const raw of block.citations) {
      const citation = recordOf(raw);
      const url = stringOf(citation?.url);
      const text = stringOf(citation?.cited_text);
      if (url !== undefined && text !== undefined && !cited.has(url)) {
        cited.set(url, text);
      }
    }
  }
  return cited;
}

/** 解析一份回包。没有任何结果块抛 `WEB_PROVIDER_ERROR`。 */
export function parseSearchResponse(body: unknown, maxResults: number): WebSearchResult {
  const blocks = blocksOf(body);
  const resultBlocks = blocks.filter((block) => block.type === 'web_search_tool_result');
  if (resultBlocks.length === 0) {
    throw new WebError(
      'WEB_PROVIDER_ERROR',
      '搜索端点的回包里没有搜索结果。换一个说法再搜一次；仍然没有就请用户检查网页搜索的模型指派。',
      'unrecognized-response',
    );
  }
  const cited = citedTextByUrl(blocks);
  const sources: WebSource[] = [];
  const seen = new Set<string>();
  for (const block of resultBlocks) {
    const items = Array.isArray(block.content) ? block.content : [];
    for (const raw of items) {
      const item = recordOf(raw);
      const url = stringOf(item?.url);
      if (item?.type !== 'web_search_result' || url === undefined || seen.has(url)) {
        continue;
      }
      seen.add(url);
      sources.push(sourceOf(item, url, cited.get(url)));
    }
  }
  const text = blocks
    .filter((block) => block.type === 'text')
    .map((block) => stringOf(block.text) ?? '')
    .join('')
    .trim();
  return {
    ...(text === '' ? {} : { content: text }),
    sources: sources.slice(0, maxResults),
    truncated: sources.length > maxResults,
  };
}

function sourceOf(item: Json, url: string, snippet: string | undefined): WebSource {
  const title = stringOf(item.title);
  const publishedAt = stringOf(item.page_age);
  return {
    url,
    ...(title === undefined ? {} : { title }),
    ...(snippet === undefined ? {} : { snippet }),
    ...(publishedAt === undefined ? {} : { publishedAt }),
  };
}

function requestBody(model: string, query: string): string {
  return JSON.stringify({
    model,
    max_tokens: MAX_TOKENS,
    messages: [
      {
        role: 'user',
        content: [{ type: 'text', text: `Perform a web search for the query: ${query}` }],
      },
    ],
    tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: MAX_USES }],
  });
}

function statusFailure(endpoint: string, status: number): WebError {
  const credential = status === 401 || status === 403;
  return new WebError(
    'WEB_PROVIDER_ERROR',
    credential
      ? `搜索端点 ${endpoint} 拒绝了凭据（HTTP ${String(status)}）。只有用户能修复：请在「插件 → 网页访问」为网页搜索指派可用的模型档案，或更新该渠道的密钥。`
      : `搜索端点 ${endpoint} 返回 HTTP ${String(status)}。稍后重试；持续失败请告知用户。`,
    credential ? 'credential-rejected' : 'service-error',
  );
}

/** 回包不是 JSON 与「没有结果块」同一类：服务回包无法识别。 */
async function bodyOf(response: { json(): Promise<unknown> }): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new WebError(
      'WEB_PROVIDER_ERROR',
      '搜索端点的回包不是 JSON。请用户检查网页搜索的搜索端点设置。',
      'unrecognized-response',
    );
  }
}

/** 造 DeepSeek 搜索服务商。 */
export function createDeepSeekSearchProvider(options: DeepSeekProviderOptions): WebSearchProvider {
  const now = options.now ?? Date.now;
  return {
    id: DEEPSEEK_PROVIDER_ID,
    async search({ query, maxResults }, signal) {
      if (options.apiKey.trim() === '') {
        throw new WebError(
          'WEB_PROVIDER_CREDENTIAL_MISSING',
          '网页搜索的模型档案没有可用的密钥。请用户在「设置 → 模型」为该渠道填写密钥。',
        );
      }
      const started = now();
      const response = await options.fetchImpl(options.endpoint, {
        method: 'POST',
        redirect: 'error',
        signal,
        headers: {
          'content-type': 'application/json',
          'anthropic-version': '2023-06-01',
          'x-api-key': options.apiKey,
          authorization: `Bearer ${options.apiKey}`,
          'user-agent': 'Topos/0.0.1 (web_search)',
        },
        body: requestBody(options.model, query),
      });
      const audit = (results: number): Promise<void> =>
        options.audit?.(
          searchRequestAuditEvent({
            endpoint: options.endpoint,
            query,
            results,
            durationMs: now() - started,
            status: response.status,
          }),
        ) ?? Promise.resolve();
      if (!response.ok) {
        await audit(0);
        throw statusFailure(options.endpoint, response.status);
      }
      let parsed: WebSearchResult;
      try {
        parsed = parseSearchResponse(await bodyOf(response), maxResults);
      } catch (error) {
        await audit(0);
        throw error;
      }
      await audit(parsed.sources.length);
      return parsed;
    },
  };
}
