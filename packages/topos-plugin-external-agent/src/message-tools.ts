export const MESSAGE_TOOLS = [
  {
    name: 'conversation_read',
    description: '分页读取当前对话公开消息，长消息使用 id 与 offset 补读。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string' },
        afterId: { type: 'string' },
        offset: { type: 'integer', minimum: 0 },
      },
    },
  },
  {
    name: 'agent_post_message',
    description: '向当前对话发布结论，不唤起其他执行者。同一请求重试须复用 requestId。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['requestId', 'text'],
      properties: { requestId: { type: 'string' }, text: { type: 'string' } },
    },
  },
  {
    name: 'agent_handoff',
    description:
      '提交交接任务，默认本轮完成后执行。只允许本对话已授权参与者；parallel=true 表示目标任务相互独立。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['requestId', 'targets', 'text'],
      properties: {
        requestId: { type: 'string' },
        text: { type: 'string' },
        targets: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'string' } },
        parallel: { type: 'boolean' },
        expected: { type: 'string' },
        dependencies: {
          type: 'array',
          maxItems: 8,
          items: { type: 'string' },
          description: '当前对话中已完成的依赖任务标识；未完成依赖会拒绝交接。',
        },
        messages: {
          type: 'array',
          maxItems: 32,
          items: { type: 'string' },
          description: 'conversation_read 返回的公开消息标识。',
        },
        files: {
          type: 'array',
          maxItems: 16,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['path'],
            properties: { path: { type: 'string' }, revision: { type: 'string' } },
          },
        },
      },
    },
  },
] as const;

export type MessageToolHandler = (name: string, args: Record<string, unknown>) => Promise<unknown>;

export interface MessageBridge {
  readonly url: string;
  readonly token: string;
  readonly geminiSettingsPath?: string;
  readonly claudeConfigPath?: string;
  close(): Promise<void>;
}

export type MessageBridgeFactory = (handler: MessageToolHandler) => Promise<MessageBridge>;
