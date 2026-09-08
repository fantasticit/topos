import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { rm } from 'node:fs/promises';
import type { McpConnectorProvider, McpConnectorRegistry } from '@topos/plugin-mcp/connectors';
import { CANVA_ICON } from './icon.js';
const require = createRequire(import.meta.url);
const credentialPath = (root: string, id: string) =>
  join(root, 'canva', createHash('sha256').update(id).digest('hex'));
export const connector: McpConnectorProvider = {
  definition: {
    id: 'canva',
    name: 'Canva',
    icon: CANVA_ICON,
    description: '创建和编辑设计，搜索素材与品牌内容，并导出已授权作品。',
    serverIds: ['managed-canva'],
    listed: true,
    setup: {
      kind: 'oauth',
      introduction:
        '保存后，在管理页面选择“测试并启用”，并通过浏览器登录个人 Canva 账号完成授权。授权和工具检测成功后才能使用；可用操作由账号方案和内容权限决定。',
    },
  },
  commands: ['topos-managed:canva'],
  createDraft: () => ({
    id: 'managed-canva',
    name: 'Canva',
    toolApproval: 'ask',
    transport: 'stdio',
    command: 'topos-managed:canva',
    connectTimeoutMs: 180000,
    callTimeoutMs: 120000,
  }),
  resolve: (server, root, clientName) => ({
    ...server,
    transport: 'stdio',
    command: process.execPath,
    args: [
      join(dirname(require.resolve('mcp-remote/package.json')), 'dist/proxy.js'),
      'https://mcp.canva.com/mcp',
      '--static-oauth-client-metadata',
      JSON.stringify({ client_name: clientName }),
    ],
    cwd: root,
    env: { MCP_REMOTE_CONFIG_DIR: { source: 'literal', value: credentialPath(root, server.id) } },
  }),
  cleanup: async (root, server) =>
    rm(credentialPath(root, server.id), { recursive: true, force: true }),
};
export function activate(registry: McpConnectorRegistry): void {
  registry.addMcpConnector(connector);
}
