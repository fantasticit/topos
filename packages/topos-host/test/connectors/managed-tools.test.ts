import { upsertMcpServer } from '@topos/plugin-mcp';
import { createMcpConnectorRegistry } from '@topos/plugin-mcp/connectors';
import { describe, expect, it } from 'vitest';

import { managedConnectorDraft, resolveManagedConnector } from '@/connectors/managed-tools.js';

const registry = createMcpConnectorRegistry();
registry.register('fixture', {
  definition: {
    id: 'fixture',
    name: 'Fixture',
    description: '测试连接器',
    serverIds: ['managed-fixture'],
    setup: {
      kind: 'credentials',
      introduction: '填写接入凭据。',
      fields: [{ key: 'token', label: '令牌', secret: true }],
    },
  },
  commands: ['topos-managed:fixture'],
  createDraft: (fields) => ({
    id: 'managed-fixture',
    name: 'Fixture',
    toolApproval: 'ask',
    transport: 'stdio',
    command: 'topos-managed:fixture',
    env: {
      TOKEN: { operation: 'replace', value: { source: 'literal', value: String(fields.token) } },
    },
  }),
  resolve: (server, root) => ({
    ...server,
    command: process.execPath,
    args: [`${root}/fixture-proxy.js`],
  }),
});

describe('宿主管理连接器', () => {
  it('由注册表中的提供方生成配置并解析宿主管理命令', () => {
    const saved = upsertMcpServer(
      { version: 1, servers: [] },
      managedConnectorDraft(registry, 'fixture', { token: 'private-secret' }),
    ).servers[0]!;
    expect(saved.enabled).toBe(false);
    const resolved = resolveManagedConnector(registry, saved, '/tmp/topos-managed');
    if (resolved.transport !== 'stdio') {
      throw new Error('transport');
    }
    expect(resolved.command).toBe(process.execPath);
    expect(resolved.args?.[0]).toMatch(/fixture-proxy\.js$/);
    expect(JSON.stringify(resolved.args)).not.toContain('private-secret');
    expect(resolved.env?.TOKEN).toEqual({ source: 'literal', value: 'private-secret' });
  });

  it('不修改用户自定义 MCP 命令', () => {
    const server = {
      id: 'custom',
      name: 'custom',
      enabled: false,
      toolApproval: 'ask' as const,
      transport: 'stdio' as const,
      command: 'custom-command',
    };
    expect(resolveManagedConnector(registry, server, '/tmp/topos-managed')).toBe(server);
  });
});
