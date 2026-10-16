import { createRequire } from 'node:module';

import { describe, expect, it, vi } from 'vitest';

import { createOutboundTools, outboundToolDescription } from '@/outbound-tool.js';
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

const { INTERNAL_JARGON_WORDS } = createRequire(import.meta.url)(
  'eslint-plugin-topos/internal-jargon-patterns.cjs',
) as { readonly INTERNAL_JARGON_WORDS: readonly string[] };

/**
 * 写给模型的那段话里不许出现的词：宿主形态（本工具在命令行与桌面两端都装）、
 * 内部词，以及一条把文件引到别处去的路——产物不会回传到绑定的消息会话，
 * 发文件给对方只有本工具这一条路，描述里再提别的工具名就是两种走法。
 */
/** 事实源（`tools/eslint-plugin-topos/internal-jargon-patterns.cjs`）+ 本工具追加。 */
const FORBIDDEN_IN_MODEL_TEXT: readonly string[] = [
  ...INTERNAL_JARGON_WORDS,
  '桌面端',
  '模型',
  'artifact_publish',
];

describe('主动外发工具', () => {
  it('描述逐个列出目标并按会话标出 current，不含宿主形态与第二种文件走法', () => {
    const description = outboundToolDescription([historical, current], current.sessionId);
    const listed = JSON.parse(description.slice(description.indexOf('['))) as {
      id: string;
      current: boolean;
    }[];

    expect(listed.map((one) => [one.id, one.current])).toEqual([
      ['historical', false],
      ['current', true],
    ]);
    expect(FORBIDDEN_IN_MODEL_TEXT.filter((word) => description.includes(word))).toEqual([]);
  });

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
