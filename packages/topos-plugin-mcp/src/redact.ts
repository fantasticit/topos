import type {
  McpConfigDoc,
  McpRedactedConfigDoc,
  McpRedactedHttpServer,
  McpRedactedStdioServer,
  McpSecretSummary,
  McpSecretValue,
} from './types.js';

export function redactMcpConfig(config: McpConfigDoc): McpRedactedConfigDoc {
  return {
    version: 1,
    servers: config.servers.map((server) => {
      if (server.transport === 'stdio') {
        const { args, env, ...visible } = server;
        const redacted: McpRedactedStdioServer = {
          ...visible,
          ...(args === undefined ? {} : { args: { configured: true, count: args.length } }),
          ...(env === undefined ? {} : { env: redactMap(env) }),
        };
        return redacted;
      }
      const visible = {
        id: server.id,
        name: server.name,
        enabled: server.enabled,
        toolApproval: server.toolApproval,
        ...(server.toolLoading === undefined ? {} : { toolLoading: server.toolLoading }),
        transport: server.transport,
        ...(server.connectTimeoutMs === undefined
          ? {}
          : { connectTimeoutMs: server.connectTimeoutMs }),
        ...(server.callTimeoutMs === undefined ? {} : { callTimeoutMs: server.callTimeoutMs }),
        ...(server.allowInsecureHttp === undefined
          ? {}
          : { allowInsecureHttp: server.allowInsecureHttp }),
      };
      const redacted: McpRedactedHttpServer = {
        ...visible,
        url: { configured: true },
        ...(server.bearer === undefined ? {} : { bearer: summaryOf(server.bearer) }),
        ...(server.headers === undefined ? {} : { headers: redactMap(server.headers) }),
      };
      return redacted;
    }),
  };
}

function redactMap(
  values: Readonly<Record<string, McpSecretValue>>,
): Readonly<Record<string, McpSecretSummary>> {
  return Object.fromEntries(
    Object.entries(values).map(([name, value]) => [name, summaryOf(value)] as const),
  );
}

function summaryOf(value: McpSecretValue): McpSecretSummary {
  return value.source === 'env'
    ? { configured: true, source: 'environment', name: value.name }
    : { configured: true, source: 'stored' };
}
