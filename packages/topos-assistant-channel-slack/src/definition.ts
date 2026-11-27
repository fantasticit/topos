import type { ConnectorDefinition } from '@topos/plugin-assistant-channels/transport';
export const DEFINITION: ConnectorDefinition = {
  id: 'slack',
  name: 'Slack',
  description: '使用自己的机器人凭据接收消息与回复。',
  auth: 'credentials',
  setup: {
    title: '接入 Slack',
    instructions: '填写您在渠道开发平台创建的机器人凭据，并授权允许的发送者与群。',
    credentialFields: [
      {
        key: 'token',
        label: 'Bot token',
        secret: true,
        required: true,
      },
      {
        key: 'appToken',
        label: 'App token',
        secret: true,
        required: true,
      },
    ],
    senderMode: 'allowlist',
    requireAllowlist: true,
  },
  capabilities: {
    receiveTasks: true,
    reply: true,
    sendProactive: 'supported',
    groups: true,
  },
};
