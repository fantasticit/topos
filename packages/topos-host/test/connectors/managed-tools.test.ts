import { builtinMcpConnectors } from '@/mcp-connectors/builtin.js';
import { createMcpConnectorRegistry } from '@topos/plugin-mcp/connectors';
const registry = createMcpConnectorRegistry();
for (const provider of builtinMcpConnectors) {
  registry.register('builtin', provider);
}
import { describe, expect, it } from 'vitest';
import { managedConnectorDraft, resolveManagedConnector } from '@/connectors/managed-tools.js';
import { upsertMcpServer } from '@topos/plugin-mcp';

describe('外部工具与消息集成分离', () => {
  it('Notion 保存停用配置并使用独立 OAuth 缓存连接官方端点', () => {
    const saved = upsertMcpServer(
      { version: 1, servers: [] },
      managedConnectorDraft(registry, 'notion', {}),
    ).servers[0]!;
    expect(saved.enabled).toBe(false);
    const resolved = resolveManagedConnector(registry, saved, '/tmp/topos-managed');
    if (resolved.transport !== 'stdio') {
      throw new Error('transport');
    }
    expect(resolved.args).toContain('https://mcp.notion.com/mcp');
    expect(resolved.env?.MCP_REMOTE_CONFIG_DIR).toMatchObject({
      source: 'literal',
      value: expect.stringContaining('/notion/'),
    });
    expect(resolved.command).toBe(process.execPath);
  });
  it('Canva 使用可搬迁的宿主管理标识并解析为随包 Node 代理', () => {
    const config = upsertMcpServer(
      { version: 1, servers: [] },
      managedConnectorDraft(registry, 'canva', {}),
    );
    const saved = config.servers[0]!;
    expect(saved.enabled).toBe(false);
    const resolved = resolveManagedConnector(registry, saved, '/tmp/topos-managed');
    expect(resolved).toMatchObject({ command: process.execPath, transport: 'stdio' });
    if (resolved.transport !== 'stdio') {
      throw new Error('transport');
    }
    expect(resolved.args).toContain('https://mcp.canva.com/mcp');
    expect(resolved.args?.[0]).toMatch(/proxy\.js$/);
  });
  it('飞书业务凭据通过进程环境传入，不出现在 argv', () => {
    const config = upsertMcpServer(
      { version: 1, servers: [] },
      managedConnectorDraft(registry, 'feishu', {
        appId: 'app-1',
        appSecret: 'private-secret',
      }),
    );
    const resolved = resolveManagedConnector(registry, config.servers[0]!, '/tmp/topos-managed');
    if (resolved.transport !== 'stdio') {
      throw new Error('transport');
    }
    expect(resolved.args).toContain('mcp');
    expect(JSON.stringify(resolved.args)).not.toContain('private-secret');
    expect(resolved.env?.APP_SECRET).toEqual({ source: 'literal', value: 'private-secret' });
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
