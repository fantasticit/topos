import { connectorState } from '@/mcp-connectors/state.js';
import { withHost } from '@/../test/support.js';
import { afterEach, expect, it, vi } from 'vitest';
import { runLark } from '@topos/connector-feishu/process';
import { connector } from '@topos/connector-feishu';
import { upsertMcpServer, openMcpRuntime, updateMcpConfig } from '@topos/plugin-mcp';
import { managedMcpClientFactory } from '@/connectors/managed-tools.js';
vi.mock('@topos/connector-feishu/process', () => ({ runLark: vi.fn() }));
afterEach(() => vi.resetAllMocks());
const server = upsertMcpServer(
  { version: 1, servers: [] },
  {
    id: 'managed-feishu-cli',
    name: '飞书',
    transport: 'stdio',
    command: 'topos-managed:feishu-cli',
    toolApproval: 'ask',
    env: {
      TOPOS_LARK_PROFILE: {
        operation: 'replace',
        value: { source: 'literal', value: '00000000-0000-0000-0000-000000000001' },
      },
      TOPOS_LARK_IDENTITY: {
        operation: 'replace',
        value: { source: 'literal', value: 'app/user' },
      },
    },
  },
).servers[0]!;
const method = {
  name: 'drive files list',
  description: '读取目录',
  inputSchema: { type: 'object', properties: { params: { type: 'object' } } },
  _meta: { access_tokens: ['user'], scopes: ['drive:read'], risk: 'read' },
};
const status = (id = 'user') =>
  JSON.stringify({
    appId: 'app',
    identity: 'user',
    identities: { user: { available: true, verified: true, openId: id, scope: 'drive:read' } },
  });
it('两个普通对话通过同一用户配置建立各自可关闭的工具会话', async () => {
  vi.mocked(runLark).mockImplementation(async (args) =>
    args[0] === 'auth' ? status() : JSON.stringify([method]),
  );
  const config = { version: 1 as const, servers: [{ ...server, enabled: true }] };
  await withHost(
    async (host) => {
      await updateMcpConfig(host.process.docs, () => config);
      const factory = managedMcpClientFactory(
        connectorState(host).registry,
        '/tmp/topos-lark',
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
