import type { PluginPeerAccess } from '@topos/plugin-node-api';
import { expect, it, vi } from 'vitest';
import { createMcpConnectionControl } from '@/connectors/connection-control.js';
import type { McpConnectorProvider } from '@/connectors/types.js';
const provider: McpConnectorProvider = {
  definition: {
    id: 'fixture',
    name: '示例服务',
    description: '连接测试',
    serverIds: ['managed-fixture'],
    setup: {
      kind: 'credentials',
      introduction: '配置凭据',
      fields: [{ key: 'token', label: '令牌', secret: true }],
    },
  },
  commands: [],
  createDraft: (fields) => ({
    id: 'managed-fixture',
    name: '示例服务',
    transport: 'stdio',
    command: 'node',
    env: {
      TOKEN: { operation: 'replace', value: { source: 'literal', value: String(fields.token) } },
    },
    toolApproval: 'ask',
  }),
};
it('声明的 peers 持有凭据，测试成功才连接，断开清理对应服务且不影响其他连接', async () => {
  let servers = [{ id: 'other', enabled: true }];
  const call = vi.fn(async (_owner: string, method: string, params: Record<string, unknown>) => {
    if (method === 'mcp.list') {
      return { servers };
    }
    if (method === 'mcp.upsert') {
      servers.push({ id: 'managed-fixture', enabled: false });
      return {};
    }
    if (method === 'mcp.activate') {
      servers = servers.map((row) => ({ ...row, enabled: true }));
      return { test: { ok: true } };
    }
    if (method === 'mcp.remove') {
      servers = servers.filter((row) => row.id !== params.id);
      return {};
    }
    throw new Error('unexpected');
  });
  const connection = createMcpConnectionControl(provider);
  const context = {
    home: '/tmp',
    workspaceId: 'w',
    peers: { call } as unknown as PluginPeerAccess,
  };
  expect(await connection.status(context)).toMatchObject({ state: 'needs-config' });
  expect(await connection.connect(context, { token: 'private-value' })).toEqual({
    state: 'connected',
  });
  expect(call).toHaveBeenCalledWith(
    '@topos/plugin-mcp',
    'mcp.upsert',
    expect.objectContaining({
      server: expect.objectContaining({
        env: {
          TOKEN: { operation: 'replace', value: { source: 'literal', value: 'private-value' } },
        },
      }),
    }),
    expect.anything(),
  );
  expect(JSON.stringify(await connection.status(context))).not.toContain('private-value');
  await connection.disconnect(context);
  expect(servers).toEqual([{ id: 'other', enabled: true }]);
});
it('外部授权未接入与依赖缺失不冒充已连接', async () => {
  const connection = createMcpConnectionControl({
    ...provider,
    definition: { ...provider.definition, setup: { kind: 'oauth', introduction: '浏览器授权' } },
  });
  const context = {
    home: '/tmp',
    peers: { call: vi.fn(async () => ({ servers: [] })) } as unknown as PluginPeerAccess,
  };
  expect(await connection.status(context)).toMatchObject({ state: 'unavailable' });
  expect(await connection.connect({ home: '/tmp' }, {})).toMatchObject({ state: 'unavailable' });
});
it('连接验证失败不会报告成功，缺少工作区时不保存凭据', async () => {
  const call = vi.fn(async (_owner: string, method: string) =>
    method === 'mcp.activate' ? { test: { ok: false } } : { servers: [] },
  );
  const connection = createMcpConnectionControl(provider);
  expect(
    await connection.connect(
      { home: '/tmp', peers: { call } as unknown as PluginPeerAccess },
      { token: 'private' },
    ),
  ).toMatchObject({ state: 'unavailable' });
  expect(call).not.toHaveBeenCalled();
  expect(
    await connection.connect(
      { home: '/tmp', workspaceId: 'w', peers: { call } as unknown as PluginPeerAccess },
      { token: 'private' },
    ),
  ).toMatchObject({ state: 'error' });
});
