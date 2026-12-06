/**
 * OAuth 授权回调的本机接收端：只绑 `127.0.0.1` 的随机端口，只认 `GET /callback`。
 *
 * 判据各一句：
 *
 *  - 对端不是本机回环地址：拒绝（403），不解析参数。
 *  - `state` 与本次发出的不一致（含缺失）：拒绝（400），继续等——陈旧页签或别的进程送来的
 *    回调既不能换令牌，也不能替用户结束这次授权。比较用 `timingSafeEqual`。
 *  - `state` 一致且带 `code`：收下，结束等待。
 *  - `state` 一致且带 `error`：服务拒绝了授权，结束等待并带回服务原文。
 *
 * 回显给浏览器的页面不含 code、state 或任何服务原文。
 */
import { timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export const MCP_OAUTH_CALLBACK_PATH = '/callback';

export type McpOAuthCallbackResult =
  | { readonly kind: 'code'; readonly code: string; readonly iss?: string | undefined }
  | { readonly kind: 'denied'; readonly error: string; readonly description?: string | undefined };

export type McpOAuthCallbackOutcome =
  | { readonly kind: 'reject'; readonly status: 400 | 403 | 404 }
  | { readonly kind: 'accept'; readonly result: McpOAuthCallbackResult };

export interface McpOAuthCallbackRequest {
  readonly remoteAddress: string | undefined;
  readonly method: string | undefined;
  readonly url: string | undefined;
}

export function isLoopbackAddress(address: string | undefined): boolean {
  return address === '127.0.0.1' || address === '::ffff:127.0.0.1' || address === '::1';
}

function sameState(received: string | null, expected: string): boolean {
  if (received === null) {
    return false;
  }
  const left = Buffer.from(received, 'utf8');
  const right = Buffer.from(expected, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

/** 一次回调请求该怎么处理；不做任何 I/O，便于逐条核对判据。 */
export function mcpOAuthCallbackOutcome(
  request: McpOAuthCallbackRequest,
  expectedState: string,
): McpOAuthCallbackOutcome {
  if (!isLoopbackAddress(request.remoteAddress)) {
    return { kind: 'reject', status: 403 };
  }
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  if (request.method !== 'GET' || url.pathname !== MCP_OAUTH_CALLBACK_PATH) {
    return { kind: 'reject', status: 404 };
  }
  if (!sameState(url.searchParams.get('state'), expectedState)) {
    return { kind: 'reject', status: 400 };
  }
  const error = url.searchParams.get('error');
  if (error !== null) {
    const description = url.searchParams.get('error_description') ?? undefined;
    return { kind: 'accept', result: { kind: 'denied', error, description } };
  }
  const code = url.searchParams.get('code');
  if (code === null || code === '') {
    return { kind: 'reject', status: 400 };
  }
  const iss = url.searchParams.get('iss') ?? undefined;
  return { kind: 'accept', result: { kind: 'code', code, iss } };
}

export interface McpOAuthCallbackServer {
  readonly redirectUrl: string;
  /** 收到第一个合格回调时兑现；`close()` 之后永不兑现。 */
  readonly result: Promise<McpOAuthCallbackResult>;
  close(): Promise<void>;
}

/** 结果页的文字（已批准文案：授权成功「已授权」、失败沿用授权失败那一句）。 */
const PAGE_AUTHORIZED = '已授权';
const PAGE_DENIED =
  '授权未完成：服务拒绝了授权请求。请重新授权；如仍失败，请确认您的账户有权使用该服务。';

function page(text: string): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${text}</title></head><body><p>${text}</p></body></html>`;
}

function respond(response: ServerResponse, status: number, body?: string): void {
  response.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
  });
  response.end(body);
}

export async function startMcpOAuthCallbackServer(
  expectedState: string,
): Promise<McpOAuthCallbackServer> {
  let settle: (result: McpOAuthCallbackResult) => void = () => undefined;
  let settled = false;
  const result = new Promise<McpOAuthCallbackResult>((resolve) => {
    settle = resolve;
  });
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const outcome = mcpOAuthCallbackOutcome(
      { remoteAddress: request.socket.remoteAddress, method: request.method, url: request.url },
      expectedState,
    );
    if (outcome.kind === 'reject' || settled) {
      respond(response, outcome.kind === 'reject' ? outcome.status : 409);
      return;
    }
    settled = true;
    respond(response, 200, page(outcome.result.kind === 'code' ? PAGE_AUTHORIZED : PAGE_DENIED));
    settle(outcome.result);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const { port } = server.address() as AddressInfo;
  return {
    redirectUrl: `http://127.0.0.1:${String(port)}${MCP_OAUTH_CALLBACK_PATH}`,
    result,
    close: () =>
      new Promise<void>((resolve) => {
        settled = true;
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
