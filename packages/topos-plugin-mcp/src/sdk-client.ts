import type { CallToolResult, Tool as RemoteTool } from '@modelcontextprotocol/client';
import type { InputResponder } from '@topos/core';

import type { McpOAuthBinding } from './oauth-store.js';
import type { McpServerConfig } from './types.js';

export interface McpClientSession {
  readonly instructions: string | undefined;
  readonly protocolVersion: string | undefined;
  listTools(): Promise<readonly RemoteTool[]>;
  callTool(name: string, input: unknown, signal: AbortSignal | undefined): Promise<CallToolResult>;
  close(): Promise<void>;
}

export interface McpClientFactoryOptions {
  readonly workspaceRoot: string;
  readonly environment?: Readonly<Record<string, string | undefined>> | undefined;
  readonly input?: InputResponder | undefined;
  readonly signal?: AbortSignal | undefined;
  /** 远程服务器的 OAuth 凭据落点；缺席时连接不接 OAuth（与改动之前一致）。 */
  readonly oauth?: McpOAuthBinding | undefined;
}

export type McpClientFactory = (
  server: McpServerConfig,
  options: McpClientFactoryOptions,
) => Promise<McpClientSession>;

export const MAX_MCP_TRANSPORT_RESPONSE_BYTES = 8 * 1024 * 1024;

/*
 * **SDK 只在第一次连接时才载入。** 它连同校验器有上百个文件，而没配置服务器的用户永远走不到
 * 这里；真正用 SDK 的代码都在 `sdk-connection.ts`，本文件不许出现它的值导入。
 */
export const createSdkMcpClient: McpClientFactory = async (server, options) => {
  const { connectWithLegacyFallback } = await import('./sdk-connection.js');
  return connectWithLegacyFallback(server, options);
};

export function boundedMcpFetch(origin: string, credentialed: boolean): typeof fetch {
  return async (input, init) => {
    if (!credentialed) {
      return boundedMcpResponse(await fetch(input, init));
    }
    const replayable = await replayableRequestInit(init);
    let next = requestUrl(input);
    for (let redirects = 0; redirects <= 5; redirects += 1) {
      const response = await fetch(next, { ...replayable, redirect: 'manual' });
      const location = response.headers.get('location');
      if (response.status < 300 || response.status >= 400 || location === null) {
        return boundedMcpResponse(response);
      }
      next = new URL(location, next);
      if (next.origin !== origin) {
        await response.body?.cancel();
        throw new Error('带凭据的 MCP 请求拒绝跨源重定向。');
      }
      await response.body?.cancel();
    }
    throw new Error('MCP HTTP 重定向次数超过上限。');
  };
}

async function replayableRequestInit(
  init: RequestInit | undefined,
): Promise<RequestInit | undefined> {
  if (!(init?.body instanceof ReadableStream)) {
    return init;
  }
  const buffered = await boundedMcpResponse(new Response(init.body)).arrayBuffer();
  return { ...init, body: new Uint8Array(buffered) };
}

export function boundedMcpResponse(response: Response): Response {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_MCP_TRANSPORT_RESPONSE_BYTES) {
    void response.body?.cancel();
    throw new Error('MCP HTTP 响应超过大小限制。');
  }
  if (response.body === null) {
    return response;
  }
  const reader = response.body.getReader();
  let received = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await reader.read();
      if (next.done) {
        controller.close();
        return;
      }
      received += next.value.byteLength;
      if (received > MAX_MCP_TRANSPORT_RESPONSE_BYTES) {
        await reader.cancel();
        controller.error(new Error('MCP HTTP 响应超过大小限制。'));
        return;
      }
      controller.enqueue(next.value);
    },
    cancel: (reason) => reader.cancel(reason),
  });
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

function requestUrl(input: Parameters<typeof fetch>[0]): URL {
  if (input instanceof URL) {
    return input;
  }
  return new URL(typeof input === 'string' ? input : input.url);
}
