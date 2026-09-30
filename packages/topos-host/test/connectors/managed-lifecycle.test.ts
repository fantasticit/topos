import { connectorState } from '@/mcp-connectors/state.js';
import { stat } from 'node:fs/promises';
import { managedMcpClientFactory } from '@/connectors/managed-tools.js';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { readMcpConfig } from '@topos/plugin-mcp';
import { handleMcp } from '@/mcp-rpc.js';
import { openManagedSession, managedGeneration } from '@/connectors/managed-session.js';
import { withHost } from '@/../test/support.js';

const provider = {
  definition: {
    id: 'fixture',
    name: 'Fixture',
    description: '测试连接器',
    serverIds: ['managed-fixture'],
    setup: { kind: 'oauth' as const, introduction: '完成测试授权。' },
  },
  commands: ['topos-managed:fixture'],
  createDraft: () => ({
    id: 'managed-fixture',
    name: 'Fixture',
    transport: 'stdio' as const,
    command: 'topos-managed:fixture',
    toolApproval: 'ask' as const,
  }),
};

it('批量替换配置会关闭已覆盖连接器的所有会话', async () => {
  await withHost(
    async (host) => {
      await handleMcp(host, 'mcp.configure-managed', { provider: 'fixture' });
      const server = (await readMcpConfig(host.process.docs)).servers[0]!;
      const close = vi.fn(async () => undefined);
      const client = await openManagedSession(
        join(host.process.home, 'users', host.userId, 'integrations'),
        server,
        { workspaceRoot: host.process.home },
        async () => ({
          instructions: undefined,
          protocolVersion: undefined,
          listTools: vi.fn(),
          callTool: vi.fn(),
          close,
        }),
      );
      try {
        await handleMcp(host, 'mcp.import', {
          replace: true,
          document: { mcpServers: { 'managed-fixture': { command: 'node' } } },
        });
        expect(close).toHaveBeenCalledOnce();
      } finally {
        await client.close();
      }
    },
    { mcpConnectors: [provider] },
  );
});

it('删除后到达的旧测试快照不得创建登录进程或凭据目录', async () => {
  await withHost(
    async (host) => {
      await handleMcp(host, 'mcp.configure-managed', { provider: 'fixture' });
      const server = (await readMcpConfig(host.process.docs)).servers[0]!;
      await handleMcp(host, 'mcp.remove', { id: server.id });
      const root = join(host.process.home, 'users', host.userId, 'integrations');
      const factory = managedMcpClientFactory(
        connectorState(host).registry,
        root,
        host.process.docs,
        true,
      );
      await expect(
        factory({ ...server, enabled: true }, { workspaceRoot: host.process.home }),
      ).rejects.toThrow();
      await expect(stat(root)).rejects.toMatchObject({ code: 'ENOENT' });
    },
    { mcpConnectors: [provider] },
  );
});

it('停用会使原本停用配置上的旧登录测试失效', async () => {
  await withHost(
    async (host) => {
      await handleMcp(host, 'mcp.configure-managed', { provider: 'fixture' });
      const server = (await readMcpConfig(host.process.docs)).servers[0]!;
      const root = join(host.process.home, 'users', host.userId, 'integrations');
      const generation = managedGeneration(root, server.id);
      await handleMcp(host, 'mcp.set-enabled', { id: server.id, enabled: false });
      const factory = managedMcpClientFactory(
        connectorState(host).registry,
        root,
        host.process.docs,
        true,
        generation,
      );
      await expect(
        factory({ ...server, enabled: true }, { workspaceRoot: host.process.home }),
      ).rejects.toThrow();
      await expect(stat(root)).rejects.toMatchObject({ code: 'ENOENT' });
    },
    { mcpConnectors: [provider] },
  );
});
