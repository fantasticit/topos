import {
  Client,
  SdkErrorCode,
  SdkHttpError,
  SUPPORTED_PROTOCOL_VERSIONS,
  SSEClientTransport,
  StreamableHTTPClientTransport,
  type Tool as RemoteTool,
  type Transport,
} from '@modelcontextprotocol/client';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/client/stdio';

import { createMcpElicitationHandler } from './elicitation.js';
import { createStoredMcpOAuthProvider } from './oauth-provider.js';
import {
  boundedMcpFetch,
  MAX_MCP_TRANSPORT_RESPONSE_BYTES,
  type McpClientFactoryOptions,
  type McpClientSession,
} from './sdk-client.js';
import type { McpSecretValue, McpServerConfig } from './types.js';

export async function connectWithLegacyFallback(
  server: McpServerConfig,
  options: McpClientFactoryOptions,
): Promise<McpClientSession> {
  if (server.transport === 'streamable-http' && server.legacySse === true) {
    // 只提供 HTTP+SSE 的都是旧时代的服务器：不做新协议探测，直接按旧协议协商。
    return connectSdkMcpClient(server, options, 'legacy');
  }
  try {
    return await connectSdkMcpClient(server, options, 'auto');
  } catch (error) {
    if (server.transport !== 'streamable-http' || !isLegacyProbeServerError(error)) {
      throw error;
    }
    return connectSdkMcpClient(server, options, 'legacy');
  }
}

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
  const transport = await transportOf(server, options);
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

async function transportOf(
  server: McpServerConfig,
  options: McpClientFactoryOptions,
): Promise<Transport> {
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
  // 没配固定凭据的远程服务器接 OAuth：带存好的令牌，401 时由 SDK 刷新；没有令牌则记为需要授权。
  const authProvider =
    options.oauth === undefined
      ? undefined
      : await createStoredMcpOAuthProvider(options.oauth, server);
  const http = {
    requestInit: { headers },
    fetch: boundedMcpFetch(url.origin, credentialed || authProvider !== undefined),
    ...(authProvider === undefined ? {} : { authProvider }),
  };
  // SSE 传输的事件流与每条消息都经同一个受限 fetch，请求头两处都带。
  return server.legacySse === true
    ? new SSEClientTransport(url, http)
    : new StreamableHTTPClientTransport(url, http);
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

export function checkedHttpUrl(raw: string, allowInsecure: boolean): URL {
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

function recordOrEmpty(input: unknown): Record<string, unknown> {
  return typeof input === 'object' && input !== null && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};
}
