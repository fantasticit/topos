import { describe, expect, it } from 'vitest';

import { createConnectorStore } from '@/store.js';
import {
  ASSISTANT_CONNECTOR_SLOT,
  assistantChannelSessionProjection,
} from '@/session-projection.js';

function documents() {
  const values = new Map<string, string>();
  return {
    read: async (key: string) => values.get(key) ?? null,
    write: async (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

describe('消息通道会话展示投影', () => {
  it('按持久绑定识别任意会话标识，并带上提供方图标与远程通知策略', async () => {
    const docs = documents();
    await createConnectorStore(docs, 'local').update((state) => {
      state.connections.push({
        id: 'c1',
        provider: 'fixture',
        name: '固定助理',
        revision: 1,
        workspaceId: 'w1',
        receive: true,
        send: true,
        allowedSenders: [],
        allowedGroups: [],
        sandboxMode: 'read-only',
        health: 'ready',
      });
      state.bindings.push({
        id: 'b1',
        connectionId: 'c1',
        workspaceId: 'w1',
        sessionId: 'opaque-session',
        conversation: 'chat',
        sender: 'owner',
        group: false,
      });
    });
    const icon = 'data:image/png;base64,AA==';
    const presentation = await assistantChannelSessionProjection.project({
      runtime: { docs } as never,
      userId: 'local',
      extensionSlots: {
        consumers: (id) =>
          id === ASSISTANT_CONNECTOR_SLOT
            ? [
                {
                  owner: { id: '@fixture/provider', version: '1.0.0', generation: 1 },
                  value: () => ({
                    version: '1.0.0',
                    definition: {
                      id: 'fixture',
                      name: 'Fixture',
                      description: '测试提供方',
                      icon,
                      auth: 'credentials',
                      capabilities: {
                        receiveTasks: true,
                        reply: true,
                        sendProactive: 'supported',
                        groups: false,
                      },
                    },
                    createAdapter: () => {
                      throw new Error('本用例不创建适配器。');
                    },
                  }),
                  release() {},
                },
              ]
            : [],
      },
      session: { sessionId: 'opaque-session', workspaceId: 'w1' },
    });

    expect(presentation).toEqual({
      title: '固定助理',
      icon,
      pinned: true,
      notifyNeedsInput: false,
    });
  });
});
