import { describe, expect, it, vi } from 'vitest';

import { createOutboundTools } from '@/outbound-tool.js';
import type { Binding, Connection, ConnectorDefinition } from '@/types.js';

const connection: Connection = {
  id: 'connection',
  provider: 'fixture',
  name: '测试通道',
  revision: 1,
  workspaceId: 'workspace',
  receive: true,
  send: true,
  allowedSenders: ['member'],
  allowedGroups: [],
  sandboxMode: 'read-only',
  health: 'ready',
};
const definition: ConnectorDefinition = {
  id: 'fixture',
  name: '测试通道',
  description: '测试通道',
  auth: 'credentials',
  capabilities: {
    receiveTasks: true,
    reply: true,
    sendProactive: 'supported',
    groups: false,
    media: { inbound: [], outbound: ['file'] },
  },
  setup: {
    title: '连接测试通道',
    instructions: '填写凭据。',
    credentialFields: [],
    senderMode: 'allowlist',
  },
};
const current: Binding = {
  id: 'current',
  connectionId: connection.id,
  workspaceId: 'workspace',
  sessionId: 'session',
  sender: 'member',
  conversation: 'conversation',
  group: false,
};
const historical: Binding = { ...current, id: 'historical', sessionId: 'old-session' };

describe('主动外发工具', () => {
  it('工作区没有收件绑定时不贡献工具', async () => {
    const tools = await createOutboundTools({
      workspaceId: 'workspace',
      sessionId: 'session',
      ask: vi.fn(),
      signal: new AbortController().signal,
      port: fixturePort({ bindings: [] }),
    });
    expect(tools).toEqual([]);
  });

  it('同一收件人的历史目标映射到当前会话且无需重复确认', async () => {
    const ask = vi.fn();
    const queue = vi.fn(async () => 'delivery');
    const tools = await createOutboundTools({
      workspaceId: 'workspace',
      sessionId: current.sessionId,
      ask,
      signal: new AbortController().signal,
      port: fixturePort({ bindings: [historical, current], queue }),
    });

    await expect(
      tools[0]?.execute({ target: historical.id, text: '结果' }, undefined as never),
    ).resolves.toEqual({
      ok: true,
      output: JSON.stringify({ deliveryId: 'delivery', state: 'accepted' }),
    });
    expect(ask).not.toHaveBeenCalled();
    expect(queue).toHaveBeenCalledWith(current.id, '结果', undefined, []);
  });
});

function fixturePort(options: { bindings: readonly Binding[]; queue?: ReturnType<typeof vi.fn> }) {
  return {
    list: async () => ({
      catalog: [definition],
      connections: [connection],
      bindings: options.bindings,
      deliveries: [{ id: 'delivery', state: 'accepted' as const }],
    }),
    attachments: async () => [],
    queueDelivery: options.queue ?? vi.fn(async () => 'delivery'),
    flush: vi.fn(async () => undefined),
  };
}
