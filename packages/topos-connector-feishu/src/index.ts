import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { createSdkMcpClient, type McpServerConfig } from '@topos/plugin-mcp';
import { FEISHU_ICON } from './icon.js';
import type { McpConnectorProvider, McpConnectorRegistry } from '@topos/plugin-mcp/connectors';
import { openLarkClient, larkProfile } from './client.js';
import { clearLarkProfile } from './cleanup.js';
import { verifyFeishuApplication } from './preflight.js';
import { LarkSetup } from './setup.js';
const require = createRequire(import.meta.url);
export const connector: McpConnectorProvider = {
  definition: {
    id: 'feishu',
    name: '飞书连接器',
    icon: FEISHU_ICON,
    description: '调用飞书文档、多维表格及其他已授权业务工具。此接入不会接收机器人消息。',
    serverIds: ['managed-feishu-cli', 'managed-feishu'],
    setup: {
      kind: 'flow',
      introduction: '授权后，可在不同任务中使用飞书文档、表格、日程等已授权能力。',
      steps: [
        {
          id: 'installing',
          title: '安装组件',
          message: '首次使用需要安装连接器组件，正在下载并校验…',
        },
        {
          id: 'creating-app',
          title: '创建应用',
          message: '请在飞书官方页面创建应用，完成后将自动继续。',
          actionLabel: '打开飞书创建应用',
          qr: true,
        },
        {
          id: 'authorizing',
          title: '账号授权',
          message: '请使用飞书扫码，确认账号与授权范围。',
          actionLabel: '打开飞书授权页面',
          qr: true,
        },
        { id: 'checking', title: '检测连接', message: '正在验证账号并检查可用能力…' },
      ],
    },
  },
  commands: ['topos-managed:feishu-cli', 'topos-managed:feishu'],
  createDraft: (fields) => ({
    id: 'managed-feishu',
    name: '飞书连接器',
    transport: 'stdio',
    command: 'topos-managed:feishu',
    toolApproval: 'ask',
    connectTimeoutMs: 180000,
    callTimeoutMs: 120000,
    env: {
      APP_ID: field(fields, 'appId'),
      APP_SECRET: field(fields, 'appSecret'),
      LARK_TOKEN_MODE: {
        operation: 'replace',
        value: { source: 'literal', value: 'tenant_access_token' },
      },
      LARK_DOMAIN: {
        operation: 'replace',
        value: { source: 'literal', value: 'https://open.feishu.cn' },
      },
    },
  }),
  resolve: resolveLegacy,
  openClient: async (root, server, options) => {
    if (server.transport === 'stdio' && server.command === 'topos-managed:feishu-cli') {
      return openLarkClient(root, server, options);
    }
    await verifyFeishuApplication(server, options);
    return createSdkMcpClient(resolveLegacy(server, root), options);
  },
  createSetup: (root, save) => new LarkSetup(root, save),
  cleanup: async (root, server) => {
    if (server.transport === 'stdio' && server.command === 'topos-managed:feishu-cli') {
      await clearLarkProfile(root, larkProfile(server));
    }
  },
};
function field(fields: Record<string, unknown>, key: string) {
  const value = fields[key];
  if (typeof value !== 'string' || !value.trim() || value.length > 8192) {
    throw new Error('请填写有效的飞书应用凭据。');
  }
  return {
    operation: 'replace' as const,
    value: { source: 'literal' as const, value: value.trim() },
  };
}
export function activate(registry: McpConnectorRegistry): void {
  registry.addMcpConnector(connector);
}

export {
  createFeishuAdapter,
  FEISHU_CHANNEL_DEFINITION,
  feishuChannelProvider,
} from './channel-adapter.js';

function resolveLegacy(server: McpServerConfig, root: string): McpServerConfig {
  return {
    ...server,
    transport: 'stdio',
    command: process.execPath,
    args: [
      join(dirname(require.resolve('@larksuiteoapi/lark-mcp/package.json')), 'dist/cli.js'),
      'mcp',
    ],
    cwd: root,
    env: {
      ...(server.transport === 'stdio' ? server.env : {}),
      LARK_TOKEN_MODE: { source: 'literal', value: 'tenant_access_token' },
      LARK_DOMAIN: { source: 'literal', value: 'https://open.feishu.cn' },
    },
  };
}
