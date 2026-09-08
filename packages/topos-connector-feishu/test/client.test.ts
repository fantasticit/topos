import { afterEach, expect, it, vi } from 'vitest';
import { openLarkClient } from '@/client.js';
import { runLark } from '@/process.js';
import { upsertMcpServer } from '@topos/plugin-mcp';
vi.mock('@/process.js', () => ({ runLark: vi.fn() }));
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
it('实际用户身份和授权决定工具发现，调用前再核对身份', async () => {
  vi.mocked(runLark).mockImplementation(async (args) =>
    args[0] === 'auth' ? status() : JSON.stringify([method]),
  );
  const client = await openLarkClient('/tmp/topos-lark', server, { workspaceRoot: '/tmp' });
  const found = await client.callTool('search', { query: 'drive' }, undefined);
  expect(JSON.stringify(found)).toContain(method.name);
  await client.callTool('execute', { method: method.name, input: { params: {} } }, undefined);
  expect(runLark).toHaveBeenLastCalledWith(
    ['drive', 'files', 'list', '--as', 'user', '--format', 'json', '--params', '{}'],
    expect.anything(),
  );
  vi.mocked(runLark).mockResolvedValueOnce(status('different'));
  await expect(
    client.callTool('execute', { method: method.name, input: {} }, undefined),
  ).rejects.toThrow();
  await client.close();
  await expect(client.callTool('search', {}, undefined)).rejects.toThrow();
});
it('缺失配置、无效身份与无业务权限均拒绝建立工具会话', async () => {
  if (server.transport !== 'stdio') {
    throw new Error('需要 stdio 配置');
  }
  await expect(
    openLarkClient('/tmp/topos-lark', { ...server, env: {} }, { workspaceRoot: '/tmp' }),
  ).rejects.toThrow();
  vi.mocked(runLark).mockResolvedValueOnce('{}');
  await expect(
    openLarkClient('/tmp/topos-lark', server, { workspaceRoot: '/tmp' }),
  ).rejects.toThrow();
  vi.mocked(runLark).mockResolvedValueOnce(status('other'));
  await expect(
    openLarkClient('/tmp/topos-lark', server, { workspaceRoot: '/tmp' }),
  ).rejects.toThrow();
  vi.mocked(runLark).mockImplementation(async (args) => (args[0] === 'auth' ? status() : '[]'));
  await expect(
    openLarkClient('/tmp/topos-lark', server, { workspaceRoot: '/tmp' }),
  ).rejects.toThrow();
});
it('拒绝未发现的方法与非对象参数，不执行业务命令', async () => {
  vi.mocked(runLark).mockImplementation(async (args) =>
    args[0] === 'auth' ? status() : JSON.stringify([method]),
  );
  const client = await openLarkClient('/tmp/topos-lark', server, { workspaceRoot: '/tmp' });
  try {
    vi.mocked(runLark).mockClear();
    await expect(client.callTool('execute', { method: 'unknown' }, undefined)).rejects.toThrow();
    await expect(client.callTool('search', [], undefined)).rejects.toThrow();
    expect(runLark).not.toHaveBeenCalled();
  } finally {
    await client.close();
  }
});
