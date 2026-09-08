import { expect, it, vi } from 'vitest';
import { activate, connector } from '@/index.js';
import { upsertMcpServer } from '@topos/plugin-mcp';

it('注册 GitHub 提供方并把访问令牌封装为官方远程 MCP 配置', () => {
  const addMcpConnector = vi.fn();
  activate({ addMcpConnector });
  expect(addMcpConnector).toHaveBeenCalledWith(connector);
  const draft = connector.createDraft!({ token: 'github_pat_public-test-value' });
  const server = upsertMcpServer({ version: 1, servers: [] }, draft).servers[0]!;
  expect(server.enabled).toBe(false);
  const resolved = connector.resolve!(server, '/tmp/topos', 'Topos');
  expect(resolved).toMatchObject({
    transport: 'streamable-http',
    url: 'https://api.githubcopilot.com/mcp/',
    bearer: { source: 'literal', value: 'github_pat_public-test-value' },
  });
});

it('拒绝空白或异常过长的访问令牌', () => {
  expect(() => connector.createDraft!({ token: ' ' })).toThrow('访问令牌');
  expect(() => connector.createDraft!({ token: 'x'.repeat(8193) })).toThrow('访问令牌');
});
