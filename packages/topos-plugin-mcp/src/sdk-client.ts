import {
  Client,
  SdkErrorCode,
  SdkHttpError,
  SUPPORTED_PROTOCOL_VERSIONS,
  StreamableHTTPClientTransport,
  type CallToolResult,
  type Tool as RemoteTool,
  type Transport,
} from '@modelcontextprotocol/client';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/client/stdio';
import type { InputResponder } from '@topos/core';

import { createMcpElicitationHandler } from './elicitation.js';
import type { McpSecretValue, McpServerConfig } from './types.js';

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
}

export type McpClientFactory = (
  server: McpServerConfig,
  options: McpClientFactoryOptions,
) => Promise<McpClientSession>;

export const MAX_MCP_TRANSPORT_RESPONSE_BYTES = 8 * 1024 * 1024;

export const createSdkMcpClient: McpClientFactory = async (server, options) => {
  try {
    return await connectSdkMcpClient(server, options, 'auto');
  } catch (error) {
    if (server.transport !== 'streamable-http' || !isLegacyProbeServerError(error)) {
      throw error;
    }
    return connectSdkMcpClient(server, options, 'legacy');
  }
};

async function connectSdkMcpClient(
  server: McpServerConfig,
  options: McpClientFactoryOptions,
  negotiationMode: 'auto' | 'legacy',
): Promise<McpClientSession> {
  const client = new Client(
    { name: 'topos', version: '0.0.1' },
    {
      capabilities: { elicitation: { form: {}, url: {} } },
      supportedProtocolVersions: ['2026-07-28', ...SUPPORTED_PROTOCOL_VERSIONS],
      versionNegotiation: { mode: negotiationMode },
      inputRequired: { autoFulfill: true, maxRounds: 10 },
    },
  );
  client.setRequestHandler(
    'elicitation/create',
    createMcpElicitationHandler(options.input, options.signal),
  );
  const transport = transportOf(server, options);
  try {
    await client.connect(transport, {
      timeout: server.connectTimeoutMs ?? 30_000,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
  } catch (error) {
    await client.close().catch(() => undefined);
    throw error;
  }
  return {
    instructions: client.getInstructions(),
    protocolVersion: client.getNegotiatedProtocolVersion(),
    async listTools(): Promise<readonly RemoteTool[]> {
      return (await client.listTools(undefined, requestOptions(server, options.signal))).tools;
    },
    callTool: (name, input, signal) =>
      client.callTool(
        { name, arguments: recordOrEmpty(input) },
        requestOptions(server, signal ?? options.signal),
      ),
    close: () => client.close(),
  };
}

function isLegacyProbeServerError(error: unknown): boolean {
  return (
    SdkHttpError.isInstance(error) &&
    error.code === SdkErrorCode.EraNegotiationFailed &&
    error.status >= 500
  );
}

function transportOf(server: McpServerConfig, options: McpClientFactoryOptions): Transport {
  if (server.transport === 'stdio') {
    const explicit = resolveSecretMap(server.env, options.environment);
    return new StdioClientTransport({
      command: server.command,
      ...(server.args === undefined ? {} : { args: [...server.args] }),
      cwd: server.cwd ?? options.workspaceRoot,
      env: { ...getDefaultEnvironment(), ...explicit },
      stderr: 'pipe',
      maxBufferSize: MAX_MCP_TRANSPORT_RESPONSE_BYTES,
    });
  }
  const url = checkedHttpUrl(server.url, server.allowInsecureHttp === true);
  const headers = resolveSecretMap(server.headers, options.environment);
  if (server.bearer !== undefined) {
    headers.Authorization = `Bearer ${resolveSecret(server.bearer, options.environment)}`;
  }
  const credentialed = Object.keys(headers).length > 0;
  return new StreamableHTTPClientTransport(url, {
    requestInit: { headers },
    fetch: boundedMcpFetch(url.origin, credentialed),
  });
}

function requestOptions(server: McpServerConfig, signal: AbortSignal | undefined) {
  return {
    timeout: server.callTimeoutMs ?? 60_000,
    maxTotalTimeout: server.callTimeoutMs ?? 60_000,
    ...(signal === undefined ? {} : { signal }),
  };
}

function resolveSecretMap(
  values: Readonly<Record<string, McpSecretValue>> | undefined,
  environment: Readonly<Record<string, string | undefined>> | undefined,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(values ?? {}).map(([name, value]) => [name, resolveSecret(value, environment)]),
  );
}

function resolveSecret(
  value: McpSecretValue,
  environment: Readonly<Record<string, string | undefined>> | undefined,
): string {
  if (value.source === 'literal') {
    return value.value;
  }
  const resolved = (environment ?? process.env)[value.name];
  if (resolved === undefined) {
    throw new Error(`MCP 凭据引用的环境变量 ${value.name} 未设置。`);
  }
  return resolved;
}

function checkedHttpUrl(raw: string, allowInsecure: boolean): URL {
  const url = new URL(raw);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('MCP URL 只支持 http 或 https。');
  }
  const loopback =
    url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  if (url.protocol === 'http:' && !loopback && !allowInsecure) {
    throw new Error('非本机明文 HTTP 必须显式允许。');
  }
  if (url.username !== '' || url.password !== '') {
    throw new Error('MCP URL 不得内嵌凭据。');
  }
  return url;
}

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

function recordOrEmpty(input: unknown): Record<string, unknown> {
  return typeof input === 'object' && input !== null && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};
}
