import type { McpConnectorProvider } from '@topos/plugin-mcp/connectors';

import { readRepositoryItems, RepositoryAccessError } from './reader.js';

const githubSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#181717"/><path fill="#fff" d="M32 13a19 19 0 0 0-6 37c1 .2 1.4-.4 1.4-1v-3.6c-5.7 1.2-6.9-2.4-6.9-2.4-.9-2.4-2.3-3-2.3-3-1.9-1.3.1-1.3.1-1.3 2.1.1 3.2 2.1 3.2 2.1 1.9 3.2 4.9 2.3 6.1 1.8.2-1.4.7-2.3 1.3-2.8-4.6-.5-9.4-2.3-9.4-10.3 0-2.3.8-4.1 2.1-5.6-.2-.5-.9-2.6.2-5.5 0 0 1.7-.6 5.7 2.1a19.7 19.7 0 0 1 10.4 0c4-2.7 5.7-2.1 5.7-2.1 1.1 2.9.4 5 .2 5.5 1.3 1.5 2.1 3.3 2.1 5.6 0 8-4.9 9.8-9.5 10.3.7.6 1.4 1.9 1.4 3.8V49c0 .7.4 1.2 1.4 1A19 19 0 0 0 32 13Z"/></svg>`;
const GITHUB_ICON = `data:image/svg+xml;base64,${Buffer.from(githubSvg).toString('base64')}`;
const tokenPatch = (fields: Record<string, unknown>) => {
  const value = fields.token;
  if (typeof value !== 'string' || value.trim() === '' || value.length > 8192) {
    throw new Error('请填写有效的 GitHub 访问令牌。');
  }
  return {
    operation: 'replace' as const,
    value: { source: 'literal' as const, value: value.trim() },
  };
};

export const connector: McpConnectorProvider = {
  definition: {
    id: 'github',
    name: 'GitHub',
    icon: GITHUB_ICON,
    description: '查询仓库、议题与拉取请求，并执行已授权的代码协作操作。',
    serverIds: ['managed-github'],
    setup: {
      kind: 'credentials',
      introduction:
        '通过 GitHub 细粒度访问令牌连接官方 MCP 服务。最终权限由令牌的仓库范围和权限决定。',
      fields: [
        {
          key: 'token',
          label: '细粒度访问令牌',
          secret: true,
          placeholder: 'github_pat_…',
          description: '建议只授权当前工作所需的仓库和操作；令牌保存后不在界面回显。',
        },
      ],
    },
  },
  commands: ['topos-managed:github'],
  read: async (config, input, signal) =>
    readRepositoryItems(
      config.transport === 'stdio' ? config : { transport: config.transport },
      input,
      signal,
    ).catch((error: unknown) => {
      if (input.number === undefined && error instanceof RepositoryAccessError) {
        return { accessError: error.message };
      }
      throw error;
    }),
  createDraft: (fields) => ({
    id: 'managed-github',
    name: 'GitHub',
    toolApproval: 'ask',
    transport: 'stdio',
    command: 'topos-managed:github',
    connectTimeoutMs: 180000,
    callTimeoutMs: 120000,
    env: { GITHUB_TOKEN: tokenPatch(fields) },
  }),
  resolve: (server) => {
    const token = server.transport === 'stdio' ? server.env?.GITHUB_TOKEN : undefined;
    if (token?.source !== 'literal' || token.value.trim() === '') {
      throw new Error('GitHub 访问令牌缺失，请重新配置连接。');
    }
    return {
      id: server.id,
      name: server.name,
      enabled: server.enabled,
      toolApproval: server.toolApproval,
      transport: 'streamable-http',
      url: 'https://api.githubcopilot.com/mcp/',
      bearer: token,
      ...(server.connectTimeoutMs === undefined
        ? {}
        : { connectTimeoutMs: server.connectTimeoutMs }),
      ...(server.callTimeoutMs === undefined ? {} : { callTimeoutMs: server.callTimeoutMs }),
    };
  },
};
