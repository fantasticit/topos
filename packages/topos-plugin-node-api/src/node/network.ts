import {
  PluginPortError,
  type PluginNetworkAccess,
  type PluginNetworkRequest,
} from '../network.js';

const MAX_BYTES = 64 * 1024 * 1024;
const MAX_TIMEOUT = 60_000;
const HEADERS = new Set([
  'accept',
  'content-type',
  'authorization',
  'if-none-match',
  'if-modified-since',
]);
const RESPONSE_HEADERS = [
  'content-type',
  'retry-after',
  'etag',
  'ratelimit-reset',
  'x-ratelimit-reset',
];
export interface PluginNetworkOptions {
  readonly hosts: readonly string[] | undefined;
  readonly authorizedHosts?: (() => Promise<readonly string[]>) | undefined;
  readonly fetch?: ((url: string, init: RequestInit) => Promise<Response>) | undefined;
  readonly signal?: AbortSignal | undefined;
}
function failure(code: string, reason: string): never {
  throw new PluginPortError(code, `${reason}。请检查来源设置或稍后重试。`);
}
export function networkHost(value: string): string {
  const parsed = new URL(`https://${value}`);
  if (
    value.includes('*') ||
    parsed.host !== value.toLowerCase() ||
    parsed.pathname !== '/' ||
    parsed.username ||
    parsed.password
  ) {
    return failure('NETWORK_HOST_INVALID', '网络域名格式无效');
  }
  return parsed.host;
}
function destination(raw: string, hosts: Set<string>, deniedCode = 'NETWORK_HOST_DENIED'): URL {
  const url = new URL(raw);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:'))
  ) {
    return failure('NETWORK_PROTOCOL_DENIED', '该网络地址不支持安全访问');
  }
  if (!hosts.has(url.host)) {
    throw Object.assign(
      new PluginPortError(
        deniedCode,
        `来源域名 ${url.host} 未获得访问授权。请确认来源可信后授权并重试。`,
      ),
      { host: url.host },
    );
  }
  return url;
}
function requestHeaders(input: PluginNetworkRequest): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(input.headers ?? {})) {
    if (
      typeof value !== 'string' ||
      !HEADERS.has(key.toLowerCase()) ||
      value.length > 8192 ||
      /[\r\n]/u.test(value)
    ) {
      return failure('NETWORK_HEADER_DENIED', '请求头不在允许范围内');
    }
    result[key.toLowerCase()] = value;
  }
  return result;
}
async function boundedBody(response: Response, maximum: number, signal: AbortSignal) {
  if (Number(response.headers.get('content-length')) > maximum) {
    await response.body?.cancel();
    return failure('NETWORK_RESPONSE_LIMIT', '来源响应超过大小限制');
  }
  const reader = response.body?.getReader();
  if (reader === undefined) {
    return new Uint8Array();
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const abort = () => {
    void reader.cancel(signal.reason);
  };
  signal.addEventListener('abort', abort, { once: true });
  try {
    for (;;) {
      signal.throwIfAborted();
      const next = await reader.read();
      signal.throwIfAborted();
      if (next.done) {
        break;
      }
      size += next.value.length;
      if (size > maximum) {
        await reader.cancel();
        return failure('NETWORK_RESPONSE_LIMIT', '来源响应超过大小限制');
      }
      chunks.push(next.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return bytes;
  } finally {
    signal.removeEventListener('abort', abort);
    reader.releaseLock();
  }
}
async function follow(
  options: PluginNetworkOptions,
  input: PluginNetworkRequest,
  signal: AbortSignal,
) {
  if (options.hosts === undefined) {
    return failure('NETWORK_UNDECLARED', '插件未声明网络访问能力');
  }
  const hosts = new Set(
    [...options.hosts, ...((await options.authorizedHosts?.()) ?? [])].map(networkHost),
  );
  let url = destination(input.url, hosts);
  let method = input.method ?? 'GET';
  if (method !== 'GET' && method !== 'POST') {
    return failure('NETWORK_METHOD_DENIED', '请求方法不受支持');
  }
  let body = method === 'POST' ? input.body : undefined;
  if (body !== undefined && Buffer.byteLength(body) > 1024 * 1024) {
    return failure('NETWORK_REQUEST_LIMIT', '请求内容过大');
  }
  const headers = requestHeaders(input);
  for (let redirects = 0; redirects <= 5; redirects += 1) {
    signal.throwIfAborted();
    const response = await (options.fetch ?? globalThis.fetch)(url.href, {
      method,
      headers,
      ...(body === undefined ? {} : { body }),
      signal,
      redirect: 'manual',
      credentials: 'omit',
    });
    if (![301, 302, 303, 307, 308].includes(response.status)) {
      const maximum = Math.min(MAX_BYTES, Math.max(1, input.maxBytes ?? MAX_BYTES));
      const bytes = await boundedBody(response, maximum, signal);
      return {
        status: response.status,
        bytes,
        headers: Object.fromEntries(
          RESPONSE_HEADERS.flatMap((key) => {
            const value = response.headers.get(key);
            return value === null ? [] : [[key, value]];
          }),
        ),
      };
    }
    await response.body?.cancel();
    const location = response.headers.get('location');
    if (location === null) {
      return failure('NETWORK_REDIRECT_INVALID', '来源返回了无效重定向');
    }
    const next = destination(new URL(location, url).href, hosts, 'NETWORK_REDIRECT_BLOCKED');
    if (next.origin !== url.origin) {
      delete headers.authorization;
    }
    if (
      response.status === 303 ||
      ((response.status === 301 || response.status === 302) && method === 'POST')
    ) {
      method = 'GET';
      body = undefined;
      delete headers['content-type'];
    }
    url = next;
  }
  return failure('NETWORK_REDIRECT_LIMIT', '来源重定向次数过多');
}
export function createPluginNetwork(options: PluginNetworkOptions): PluginNetworkAccess {
  return Object.freeze({
    async fetch(input: PluginNetworkRequest) {
      if (!Number.isFinite(input.maxBytes ?? 1) || !Number.isFinite(input.timeoutMs ?? 1)) {
        return failure('NETWORK_LIMIT_INVALID', '网络请求限制无效');
      }
      const controller = new AbortController();
      const timer = setTimeout(
        () =>
          controller.abort(new PluginPortError('NETWORK_TIMEOUT', '来源请求超时。请稍后重试。')),
        Math.min(MAX_TIMEOUT, Math.max(1, input.timeoutMs ?? 15_000)),
      );
      const signal = AbortSignal.any([
        controller.signal,
        ...[options.signal, input.signal].filter((one): one is AbortSignal => one !== undefined),
      ]);
      try {
        return await follow(options, input, signal);
      } catch (error) {
        if (signal.aborted) {
          throw signal.reason;
        }
        if (error instanceof PluginPortError) {
          throw error;
        }
        return failure('NETWORK_UNAVAILABLE', '无法连接来源，网络或服务暂时不可用');
      } finally {
        clearTimeout(timer);
      }
    },
  });
}
