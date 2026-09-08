import type { McpConnectorDefinition } from '@topos/plugin-mcp/connectors';
export const connectorDefinitions: readonly McpConnectorDefinition[] = [
  {
    id: 'feishu',
    name: '飞书连接器',
    description: '文档工具',
    serverIds: ['managed-feishu-cli'],
    setup: {
      kind: 'flow',
      introduction: '账号授权',
      steps: [
        { id: 'creating-app', title: '创建应用', message: '等待授权', qr: true },
        { id: 'authorizing', title: '账号授权', message: '等待授权' },
      ],
    },
  },
  {
    id: 'notion',
    name: 'Notion',
    description: '页面工具',
    serverIds: ['managed-notion'],
    setup: { kind: 'oauth', introduction: '保存后继续检测' },
  },
  {
    id: 'tencent-meeting',
    name: '腾讯会议',
    description: '会议工具',
    serverIds: ['managed-tencent-meeting'],
    setup: {
      kind: 'flow',
      introduction: '账号授权',
      steps: [{ id: 'authorizing', title: '账号授权', message: '等待授权' }],
    },
  },
  {
    id: 'github',
    name: 'GitHub',
    description: '代码协作工具',
    serverIds: ['managed-github'],
    setup: {
      kind: 'credentials',
      introduction: '使用细粒度访问令牌连接。',
      fields: [{ key: 'token', label: '细粒度访问令牌', secret: true }],
    },
  },
  {
    id: 'canva',
    name: 'Canva',
    description: '设计工具',
    serverIds: ['managed-canva'],
    setup: { kind: 'oauth', introduction: '保存后通过浏览器完成个人账号授权' },
  },
];
