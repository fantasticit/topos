import type { McpConnectorProvider, McpConnectorRegistry } from '@topos/plugin-mcp/connectors';
import { openNeteaseMailClient, validatedCredentials } from './client.js';
import { NETEASE_MAIL_ICON } from './icon.js';

const patch = (value: string) => ({
  operation: 'replace' as const,
  value: { source: 'literal' as const, value },
});

export const connector: McpConnectorProvider = {
  definition: {
    id: 'netease-mail',
    name: '网易邮箱',
    icon: NETEASE_MAIL_ICON,
    description: '搜索和阅读邮件，通过已授权邮箱发送邮件。',
    serverIds: ['managed-netease-mail'],
    setup: {
      kind: 'credentials',
      introduction: '使用邮箱地址和客户端授权码建立加密连接。请先在网易邮箱中开启 IMAP/SMTP。',
      fields: [
        {
          key: 'email',
          label: '邮箱地址',
          placeholder: '***@***',
          description: '支持 163.com、126.com 和 yeah.net 邮箱。',
        },
        {
          key: 'authorizationCode',
          label: '客户端授权码',
          secret: true,
          description: '请使用客户端授权码，不要填写网易邮箱登录密码。',
        },
      ],
    },
  },
  commands: ['topos-managed:netease-mail'],
  createDraft: (fields) => {
    const credentials = validatedCredentials(fields);
    return {
      id: 'managed-netease-mail',
      name: '网易邮箱',
      toolApproval: 'ask',
      transport: 'stdio',
      command: 'topos-managed:netease-mail',
      connectTimeoutMs: 30000,
      callTimeoutMs: 120000,
      env: {
        NETEASE_EMAIL: patch(credentials.email),
        NETEASE_AUTHORIZATION_CODE: patch(credentials.authorizationCode),
      },
    };
  },
  openClient: (_root, server, options) => openNeteaseMailClient(server, options),
};

export function activate(registry: McpConnectorRegistry): void {
  registry.addMcpConnector(connector);
}
