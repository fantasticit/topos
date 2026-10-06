import { describe, expect, it, vi } from 'vitest';

import { subscribePluginTopic } from '@/platform/host/plugin-topic.js';
import type { HostBridge, PluginTopicSubscription } from '@/platform/host/host-bridge.js';

function subscription(pluginId: string, topic: string): PluginTopicSubscription {
  return {
    subscriptionId: `subscription-${pluginId}`,
    plugin: { id: pluginId, version: '1.0.0', generation: 1, topic },
    close: () => undefined,
    closed: new Promise(() => undefined),
  };
}

describe('按主题订阅插件', () => {
  it('每次订阅都实时读取目录发现唯一 owner，不保存插件标识', async () => {
    let owner = 'publisher-a';
    const call = vi.fn(async () => [{ id: owner, state: 'active', topics: ['tasks.changed'] }]);
    const openPluginTopic = vi.fn(async ({ pluginId, topic }) => subscription(pluginId, topic));
    const bridge = { call, openPluginTopic } as unknown as HostBridge;

    await subscribePluginTopic(bridge, { topic: 'tasks.changed', listener: () => undefined });
    owner = 'publisher-b';
    await subscribePluginTopic(bridge, { topic: 'tasks.changed', listener: () => undefined });

    expect(call.mock.calls).toEqual([['plugin.list'], ['plugin.list']]);
    expect(openPluginTopic.mock.calls.map(([request]) => request.pluginId)).toEqual([
      'publisher-a',
      'publisher-b',
    ]);
  });

  it('停用声明者不参与 owner 唯一性，只选择可调用的活跃插件', async () => {
    const call = vi.fn(async () => [
      { id: 'retired', state: 'disabled', topics: ['tasks.changed'] },
      { id: 'publisher', state: 'degraded', topics: ['tasks.changed'] },
    ]);
    const openPluginTopic = vi.fn(async ({ pluginId, topic }) => subscription(pluginId, topic));

    await subscribePluginTopic(
      { call, openPluginTopic },
      {
        topic: 'tasks.changed',
        listener: () => undefined,
      },
    );

    expect(openPluginTopic.mock.calls[0]?.[0].pluginId).toBe('publisher');
  });
});
