export const MESSAGE_TOOLS = [
  {
    name: 'agent_list_participants',
    description:
      '发现当前对话可交接的参与者，返回稳定 id、显示名、是否启用及授权状态。目标能接收任务不代表能发起交接。',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  },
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
      '提交交接任务，本轮结束后才派发。先用 agent_list_participants 发现目标。已授权参与者可自动接力，新目标须用户授权。返回登记成功不代表目标已执行；parallel=true 表示独立任务。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['requestId', 'targets', 'text'],
      properties: {
        requestId: { type: 'string' },
        text: { type: 'string' },
        targets: {
          type: 'array',
          minItems: 1,
          maxItems: 3,
          items: { type: 'string' },
          description: 'agent_list_participants 返回的 id，不是显示名称。',
        },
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
  readonly instructions?: string;
  readonly url: string;
  readonly token: string;
  readonly geminiSettingsPath?: string;
  readonly claudeConfigPath?: string;
  close(): Promise<void>;
}

export type MessageBridgeFactory = (handler: MessageToolHandler) => Promise<MessageBridge>;

export const COLLABORATION_INSTRUCTIONS =
  '本轮已接入平台协作工具。用户要求由另一位 Agent 执行、核对或继续时，先调用 agent_list_participants 查询目标 id 与授权状态，再调用 agent_handoff 提交任务，不要以自己代答替代指定参与者的工作。targets 使用返回的 id；登记后结束本轮，由平台派发。只可报告已登记，不可声称目标已完成。仅提及名字、引用文字或普通 @ 不构成交接。需要补读用 conversation_read。';
