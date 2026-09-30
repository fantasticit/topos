import { expect, it } from 'vitest';
import { handleMcp } from '@/mcp-rpc.js';
import { withHost } from '@/../test/support.js';

it('注册的提供方进入用户可见的连接器目录', async () => {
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
  await withHost(
    async (host) => {
      expect(await handleMcp(host, 'mcp.connectors', {})).toEqual([
        expect.objectContaining({
          id: 'fixture',
          setup: { kind: 'oauth', introduction: '完成测试授权。' },
        }),
      ]);
    },
    { mcpConnectors: [provider] },
  );
});
