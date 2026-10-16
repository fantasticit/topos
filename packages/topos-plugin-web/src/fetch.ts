/**
 * 抓一个网页：选路 → GET → 只跟同源重定向 → 读正文（限额、计时）→ 按字符集解码。
 *
 * 转 Markdown 不在这里（`convert.ts`）；这里只交出解码后的文本与它是不是 HTML。
 *
 * 限额与报告 §3.2 一致：声明长度超过 5 MB 直接拒；边读边计时，超时或读满 5 MB 就截断并标
 * `truncated`；整体 30 秒。请求不带 cookie 与任何本机凭据，UA 写产品名，不伪装浏览器。
 */
import { TextDecoder } from 'node:util';

import { request, type Dispatcher } from 'undici';

import { routeFor, type HostLookup, type ProxySettings, type Route } from './route.js';
import { WebError } from './types.js';
import { PAC_ONLY_NOTE, parseFetchUrl, type AddressClassifier } from './validate.js';

export const FETCH_TIMEOUT_MS = 30_000;
export const MAX_FETCH_BYTES = 5 * 1024 * 1024;
export const MAX_REDIRECTS = 5;
export const USER_AGENT = 'Topos/0.0.1 (web_fetch)';
const ACCEPT = 'text/html,application/xhtml+xml,text/*;q=0.9,application/json;q=0.8';

export interface FetchOptions {
  readonly proxy: ProxySettings;
  readonly lookup: HostLookup;
  readonly allowFakeIp: boolean;
  readonly classify?: AddressClassifier | undefined;
  /** 系统只配了自动代理配置脚本：网络失败时把这件事告诉用户。 */
  readonly pacOnly?: boolean | undefined;
  readonly timeoutMs?: number | undefined;
  readonly maxBytes?: number | undefined;
}

export interface FetchedPage {
  readonly url: string;
  readonly status: number;
  readonly kind: 'html' | 'text';
  readonly text: string;
  readonly bytes: number;
  readonly truncated: boolean;
}

type BodyKind = 'html' | 'text';

/** 只收 HTML 与文本两类。缺省 Content-Type 按纯文本处理。 */
export function bodyKindOf(contentType: string | undefined): BodyKind | undefined {
  const mime = (contentType ?? 'text/plain').split(';')[0]?.trim().toLowerCase() ?? '';
  if (mime === 'text/html' || mime === 'application/xhtml+xml') {
    return 'html';
  }
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime.endsWith('+json') ||
    mime.endsWith('+xml')
  ) {
    return 'text';
  }
  return undefined;
}

function charsetOf(contentType: string | undefined): string | undefined {
  const match = /charset\s*=\s*"?([^";\s]+)"?/iu.exec(contentType ?? '');
  return match?.[1];
}

/** HTML 没在响应头里声明字符集时，看前 1024 字节里的 `<meta>`。 */
function metaCharsetOf(bytes: Uint8Array): string | undefined {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  const match = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/iu.exec(head);
  return match?.[1];
}

/** 按字符集解码；不认识的字符集报 `WEB_UNSUPPORTED_CONTENT_TYPE`。 */
export function decodeBody(
  bytes: Uint8Array,
  contentType: string | undefined,
  kind: BodyKind,
): string {
  const label =
    charsetOf(contentType) ?? (kind === 'html' ? metaCharsetOf(bytes) : undefined) ?? 'utf-8';
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(label);
  } catch {
    throw new WebError(
      'WEB_UNSUPPORTED_CONTENT_TYPE',
      `网页声明的字符集 ${label} 无法识别，读不出正文。换一个页面再试。`,
    );
  }
  return decoder.decode(bytes);
}

function headerOf(headers: Dispatcher.ResponseData['headers'], name: string): string | undefined {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
}

interface Body {
  readonly bytes: Uint8Array;
  readonly truncated: boolean;
}

/** 边读边数：读满上限或超时就停，已读到的照样交出去，标截断。 */
async function readBody(
  body: Dispatcher.ResponseData['body'],
  maxBytes: number,
  timedOut: () => boolean,
): Promise<Body> {
  const chunks: Buffer[] = [];
  let total = 0;
  let truncated = false;
  try {
    for await (const chunk of body as AsyncIterable<Buffer>) {
      const room = maxBytes - total;
      chunks.push(chunk.length > room ? chunk.subarray(0, room) : chunk);
      total += Math.min(chunk.length, room);
      if (chunk.length >= room) {
        truncated = true;
        break;
      }
    }
  } catch (error) {
    if (!timedOut()) {
      throw error;
    }
    truncated = true;
  } finally {
    body.destroy();
  }
  return { bytes: Buffer.concat(chunks, total), truncated };
}

interface Attempt {
  readonly url: URL;
  readonly route: Route;
  readonly signal: AbortSignal;
}

/** 经代理且已校验出地址时，请求打到那个 IP，Host 头保留原主机名（SNI 由 dispatcher 管）。 */
function wireTarget(url: URL, route: Route): { readonly url: URL; readonly host?: string } {
  const pinned = route.connectTo;
  if (pinned === undefined) {
    return { url };
  }
  const target = new URL(url);
  target.hostname = pinned.family === 6 ? `[${pinned.address}]` : pinned.address;
  return { url: target, host: url.host };
}

async function sendOnce(attempt: Attempt): Promise<Dispatcher.ResponseData> {
  const wire = wireTarget(attempt.url, attempt.route);
  return request(wire.url, {
    method: 'GET',
    dispatcher: attempt.route.dispatcher,
    signal: attempt.signal,
    headers: {
      'user-agent': USER_AGENT,
      accept: ACCEPT,
      ...(wire.host === undefined ? {} : { host: wire.host }),
    },
  });
}

function sameOrigin(left: URL, right: URL): boolean {
  return left.origin === right.origin;
}

/** 跟同源重定向，最多 5 跳；跨源就停下，把新地址交给模型重新调一次。 */
async function followRedirects(
  first: Attempt,
): Promise<{ url: URL; response: Dispatcher.ResponseData }> {
  let url = first.url;
  for (let hop = 0; ; hop += 1) {
    const response = await sendOnce({ ...first, url });
    const location = headerOf(response.headers, 'location');
    if (response.statusCode < 300 || response.statusCode >= 400 || location === undefined) {
      return { url, response };
    }
    await response.body.dump();
    const next = new URL(location, url);
    if (!sameOrigin(next, first.url)) {
      throw new WebError(
        'WEB_REDIRECT_BLOCKED',
        `网页跳转到了另一个站点：${next.href}。确认要读它的话，对这个地址重新调用 web_fetch。`,
      );
    }
    if (hop + 1 >= MAX_REDIRECTS) {
      throw new WebError(
        'WEB_REDIRECT_BLOCKED',
        `同站跳转超过 ${String(MAX_REDIRECTS)} 次，停止抓取。`,
      );
    }
    url = next;
  }
}

function failureOf(
  error: unknown,
  upstream: AbortSignal,
  timedOut: boolean,
  pacOnly: boolean,
): WebError {
  if (error instanceof WebError) {
    return error;
  }
  if (timedOut) {
    return new WebError('WEB_FETCH_TIMEOUT', '抓取超时（30 秒）。换一个更具体的页面再试。');
  }
  if (upstream.aborted) {
    return new WebError('WEB_ABORTED', '抓取被取消。');
  }
  const message = error instanceof Error ? error.message : String(error);
  const next = pacOnly ? PAC_ONLY_NOTE : '稍后重试或换一个地址。';
  return new WebError('WEB_PROVIDER_ERROR', `网络请求失败（${message}）。${next}`);
}

/** 抓一个页面。失败一律抛 `WebError`。 */
export async function fetchPage(
  raw: string,
  upstream: AbortSignal,
  options: FetchOptions,
): Promise<FetchedPage> {
  const url = parseFetchUrl(raw);
  const route = await routeFor(url, options);
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs ?? FETCH_TIMEOUT_MS);
  const signal = AbortSignal.any([upstream, controller.signal]);
  try {
    const { url: finalUrl, response } = await followRedirects({ url, route, signal });
    return await pageOf(finalUrl, response, options, () => timedOut);
  } catch (error) {
    throw failureOf(error, upstream, timedOut, options.pacOnly === true);
  } finally {
    clearTimeout(timer);
    await route.dispatcher.close().catch(() => undefined);
  }
}

async function pageOf(
  url: URL,
  response: Dispatcher.ResponseData,
  options: FetchOptions,
  timedOut: () => boolean,
): Promise<FetchedPage> {
  const contentType = headerOf(response.headers, 'content-type');
  const kind = bodyKindOf(contentType);
  if (kind === undefined) {
    await response.body.dump();
    throw new WebError(
      'WEB_UNSUPPORTED_CONTENT_TYPE',
      `网页内容类型是 ${contentType ?? '未知'}，只能读 HTML 与文本。`,
    );
  }
  const maxBytes = options.maxBytes ?? MAX_FETCH_BYTES;
  const declared = Number(headerOf(response.headers, 'content-length') ?? Number.NaN);
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body.dump();
    throw new WebError(
      'WEB_FETCH_TOO_LARGE',
      `网页声明大小 ${String(declared)} 字节，超过 ${String(maxBytes)} 字节上限。抓取更具体的页面。`,
    );
  }
  const body = await readBody(response.body, maxBytes, timedOut);
  return {
    url: url.href,
    status: response.statusCode,
    kind,
    text: decodeBody(body.bytes, contentType, kind),
    bytes: body.bytes.length,
    truncated: body.truncated,
  };
}
