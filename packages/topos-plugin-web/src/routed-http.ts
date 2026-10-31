/**
 * 网页搜索的出站请求（裁决 Q2，`openspec/changes/topos-web-config-ui` design §3.2）：与 `web_fetch`
 * **同一个选路函数**（`route.ts` 的 `routeFor`）——同一套代理来源优先级与例外表、同一套地址校验、直连时钉 IP、
 * 经代理时 CONNECT 到已校验的 IP（`wireTarget`，Host 头保留原主机名）。这里不复制任何一条判据。
 *
 * 只给服务商用的那一点形状（`SearchHttp`）：POST 一次、读完整个正文。不跟随重定向（3xx 即非 2xx，
 * 服务商按「服务返回错误状态」处理，与原先 `redirect: 'error'` 同义）。
 */

import { routeFor, wireTarget, type RouteOptions } from './route.js';

export interface SearchHttpInit {
  readonly method: 'POST';
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly signal: AbortSignal;
  readonly redirect?: 'error';
}

export interface SearchHttpResponse {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}

/** 服务商发请求的口子。全局 `fetch` 结构上满足它（用例里替身就是它）。 */
export type SearchHttp = (url: string, init: SearchHttpInit) => Promise<SearchHttpResponse>;

export function routedHttp(options: RouteOptions): SearchHttp {
  return async (raw, init) => {
    const url = new URL(raw);
    const route = await routeFor(url, options);
    try {
      const wire = wireTarget(url, route);
      const { request } = await import('undici');
      const response = await request(wire.url, {
        method: init.method,
        dispatcher: route.dispatcher,
        signal: init.signal,
        headers: { ...init.headers, ...(wire.host === undefined ? {} : { host: wire.host }) },
        body: init.body,
      });
      const text = await response.body.text();
      return {
        ok: response.statusCode >= 200 && response.statusCode < 300,
        status: response.statusCode,
        json: async () => JSON.parse(text) as unknown,
      };
    } finally {
      await route.dispatcher.close().catch(() => undefined);
    }
  };
}
