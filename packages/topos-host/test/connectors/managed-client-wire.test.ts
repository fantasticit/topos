import { connectorState } from '@/mcp-connectors/state.js';
import { withHost } from '@/../test/support.js';
import { expect, it, vi } from 'vitest';
import { upsertMcpServer, openMcpRuntime, updateMcpConfig } from '@topos/plugin-mcp';
import type { McpConnectorProvider } from '@topos/plugin-mcp/connectors';
import { managedMcpClientFactory } from '@/connectors/managed-tools.js';

const close = vi.fn(async () => undefined);
const connector: McpConnectorProvider = {
  definition: {
    id: 'fixture',
    name: 'Fixture',
    description: '测试连接器',
    serverIds: ['managed-fixture'],
    setup: { kind: 'oauth', introduction: '测试接入。' },
  },
  commands: ['topos-managed:fixture'],
  createDraft: () => ({
    id: 'managed-fixture',
    name: 'Fixture',
    transport: 'stdio',
    command: 'topos-managed:fixture',
    toolApproval: 'ask',
  }),
  openClient: async () => ({
    instructions: undefined,
    protocolVersion: undefined,
    listTools: async () => [method, { ...method, name: 'drive files get' }],
    callTool: vi.fn(),
    close,
  }),
};
const server = upsertMcpServer(
  { version: 1, servers: [] },
  {
    id: 'managed-fixture',
    name: 'Fixture',
    transport: 'stdio',
    command: 'topos-managed:fixture',
    toolApproval: 'ask',
  },
).servers[0]!;
const method = {
  name: 'drive files list',
  description: '读取目录',
  inputSchema: { type: 'object' as const, properties: { params: { type: 'object' } } },
  _meta: { access_tokens: ['user'], scopes: ['drive:read'], risk: 'read' },
};
it('两个普通对话通过同一用户配置建立各自可关闭的工具会话', async () => {
  const config = { version: 1 as const, servers: [{ ...server, enabled: true }] };
  await withHost(
    async (host) => {
      await updateMcpConfig(host.process.docs, () => config);
      const factory = managedMcpClientFactory(
        connectorState(host).registry,
        '/tmp/topos-managed-fixture',
        host.process.docs,
      );
      const runtimes = await Promise.all(
        ['/tmp/work-a', '/tmp/work-b'].map((workspaceRoot) =>
          openMcpRuntime(config, { workspaceRoot, clientFactory: factory }),
        ),
      );
      try {
        expect(runtimes.map((runtime) => runtime.servers.length)).toEqual([1, 1]);
        expect(runtimes.map((runtime) => runtime.tools.length)).toEqual([2, 2]);
        await runtimes[0]!.close();
        expect(runtimes[1]!.tools.length).toBe(2);
      } finally {
        await Promise.all(runtimes.map((runtime) => runtime.close()));
      }
    },
    { mcpConnectors: [connector] },
  );
});
