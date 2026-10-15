import { describe, expect, it } from 'vitest';

import { parsePluginTopicServerFrame } from '@/platform/host/contracts/plugin-topic-wire.js';

describe('插件主题服务端帧', () => {
  it('逐字段接收订阅建立、主题投递与订阅关闭帧', () => {
    expect([
      parsePluginTopicServerFrame({
        type: 'plugin-subscription-opened',
        requestId: 'r1',
        subscriptionId: 's1',
        plugin: { id: 'publisher', version: '1.0.0', generation: 3, ignored: true },
      }),
      parsePluginTopicServerFrame({
        type: 'plugin-topic',
        subscriptionId: 's1',
        pluginId: 'publisher',
        topic: 'tasks.changed',
        generation: 3,
        deliveryId: 8,
        cursor: 'cursor-8',
        payload: { taskId: 't1' },
      }),
      parsePluginTopicServerFrame({
        type: 'plugin-subscription-closed',
        subscriptionId: 's1',
        code: 'PLUGIN_DISABLED',
        message: '插件已停用',
      }),
    ]).toEqual([
      {
        type: 'plugin-subscription-opened',
        requestId: 'r1',
        subscriptionId: 's1',
        plugin: { id: 'publisher', version: '1.0.0', generation: 3 },
      },
      {
        type: 'plugin-topic',
        subscriptionId: 's1',
        pluginId: 'publisher',
        topic: 'tasks.changed',
        generation: 3,
        deliveryId: 8,
        cursor: 'cursor-8',
        payload: { taskId: 't1' },
      },
      {
        type: 'plugin-subscription-closed',
        subscriptionId: 's1',
        code: 'PLUGIN_DISABLED',
        message: '插件已停用',
      },
    ]);
  });
});
