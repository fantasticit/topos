/**
 * 经 HTTP `CONNECT` 隧道的 `fetch`——**冒烟专用，且只在这台机器需要代理时才启用**。
 *
 * 为什么非写不可（全是实测，2026-08-14）：
 *
 *  - 本机 shell 配了 `https_proxy=http://127.0.0.1:<port>`，`curl` 认它，走代理 200；
 *  - 关掉代理后 `curl` 直连该端点：`SSL_connect: SSL_ERROR_SYSCALL`，握手就被重置；
 *  - 而 **Node 22 的全局 `fetch` 根本不读 `https_proxy`**（`--use-env-proxy` 是 Node 24
 *    才有的开关，`NODE_USE_ENV_PROXY=1` 在 22 上没有任何效果，已实测），
 *    于是 vitest 里的每一次真实调用都直连、都在 TLS 握手阶段断开，
 *    报出来的是 `TypeError: fetch failed` —— 一个看不出根因的通用错误。
 *
 * 也就是说：**不接这条隧道，冒烟在这台机器上必然红，而且会被误读成"端点故障"。**
 * 没配代理的机器（CI）走原生 `fetch`，本文件形同不存在。
 *
 * 刻意只做冒烟需要的那点事：单次连接、不复用、不跟随重定向、只支持 https 目标与
 * `http://` 代理（`socks5://` 的 `all_proxy` 不在此列，CONNECT 隧道谈不了 SOCKS）。
 */
import http from 'node:http';
import { Readable } from 'node:stream';
import tls from 'node:tls';

/** 从环境里取 HTTP 代理。**只认 `http(s)://` 形态**：SOCKS 谈不了 CONNECT。 */
export function proxyUrlFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | undefined {
  const raw = env.https_proxy ?? env.HTTPS_PROXY ?? env.http_proxy ?? env.HTTP_PROXY ?? '';
  return raw.startsWith('http://') || raw.startsWith('https://') ? raw : undefined;
}

function headersOf(init: RequestInit | undefined): Record<string, string> {
  const headers: Record<string, string> = {};
  new Headers(init?.headers ?? {}).forEach((value, name) => {
    headers[name] = value;
  });
  return headers;
}

/** 先跟代理谈一条到目标主机的隧道，拿到的是一条**还没上 TLS 的裸 socket**。 */
async function openTunnel(
  proxy: URL,
  host: string,
  port: number,
): Promise<import('node:net').Socket> {
  return new Promise((resolve, reject) => {
    const request = http.request({
      host: proxy.hostname,
      port: Number(proxy.port === '' ? 80 : proxy.port),
      method: 'CONNECT',
      path: `${host}:${port}`,
    });
    request.once('connect', (response, socket) => {
      if (response.statusCode === 200) {
        resolve(socket);
        return;
      }
      socket.destroy();
      reject(new Error(`代理拒绝了 CONNECT ${host}:${port}，状态码 ${response.statusCode}`));
    });
    request.once('error', reject);
    request.end();
  });
}

function responseOf(message: http.IncomingMessage): Response {
  const headers = new Headers();
  for (const [name, value] of Object.entries(message.headers)) {
    if (typeof value === 'string') {
      headers.set(name, value);
    }
  }
  // Readable → web 流：传输层要的是能边收边读的 `response.body`，攒完再给等于退化成非流式。
  const body = Readable.toWeb(message) as ReadableStream<Uint8Array>;
  return new Response(body, { status: message.statusCode ?? 0, headers });
}

/**
 * 一次请求 = 一条隧道 + 一次 TLS 握手 + 一次 HTTP/1.1 往返。
 *
 * 中止信号必须真的落到 socket 上：只在上层 `race` 掉这次等待，连接会继续挂着，
 * 而冒烟正是靠超时来区分"端点没回应"与"断言不成立"。
 */
export function tunnelFetch(proxyUrl: string): typeof fetch {
  const proxy = new URL(proxyUrl);

  const call = async (
    input: Parameters<typeof fetch>[0],
    init?: RequestInit,
  ): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : String(input));
    const port = url.port === '' ? 443 : Number(url.port);
    const socket = await openTunnel(proxy, url.hostname, port);

    return new Promise<Response>((resolve, reject) => {
      const request = http.request({
        method: init?.method ?? 'GET',
        path: `${url.pathname}${url.search}`,
        headers: { host: url.hostname, ...headersOf(init) },
        // **不要写 `agent: false`**：`createConnection` 只在「没有用 agent 选项」时才生效，
        // 而 `agent: false` 也算用了——它会让 Node 忽略这里的连接工厂，转而去连默认的
        // localhost:80，报出来是一个 `AggregateError`/`ECONNREFUSED`（已实测踩过）。
        createConnection: () => tls.connect({ socket, servername: url.hostname }),
      });
      const abort = (): void => {
        request.destroy();
        reject(Object.assign(new Error('请求被中止'), { name: 'AbortError' }));
      };
      init?.signal?.addEventListener('abort', abort, { once: true });
      request.once('response', (message) => {
        init?.signal?.removeEventListener('abort', abort);
        resolve(responseOf(message));
      });
      request.once('error', reject);
      request.end(typeof init?.body === 'string' ? init.body : undefined);
    });
  };

  return call as typeof fetch;
}
