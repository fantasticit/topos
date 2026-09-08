import { expect, it, vi } from 'vitest';
import { connector, activate } from '@/index.js';
import { upsertMcpServer } from '@topos/plugin-mcp';
it('注册提供方，配置缺省停用，凭据路径按实例隔离', () => {
  const addMcpConnector = vi.fn();
  activate({ addMcpConnector });
  expect(addMcpConnector).toHaveBeenCalledWith(connector);
  expect(connector.definition).toMatchObject({
    listed: true,
    icon: expect.stringMatching(/^data:image\/png;base64,/u),
  });
  const server = upsertMcpServer({ version: 1, servers: [] }, connector.createDraft!({}))
    .servers[0]!;
  expect(server.enabled).toBe(false);
  const resolved = connector.resolve!(server, '/tmp/topos', 'Topos');
  const other = connector.resolve!({ ...server, id: 'other' }, '/tmp/topos', 'Topos');
  expect(resolved).toMatchObject({ transport: 'stdio', command: process.execPath });
  if (resolved.transport !== 'stdio' || other.transport !== 'stdio') {
    throw new Error('transport');
  }
  expect(resolved.args).toContain('https://mcp.canva.com/mcp');
  expect(resolved.env?.MCP_REMOTE_CONFIG_DIR).not.toEqual(other.env?.MCP_REMOTE_CONFIG_DIR);
});
