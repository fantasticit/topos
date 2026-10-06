import { describe, expect, it } from 'vitest';

import {
  materializePluginTopicEvent,
  parsePluginTopicClientFrame,
  PluginTopicWireError,
} from '@/plugin-topic-wire.js';

describe('插件主题客户端帧', () => {
  it('解析订阅、确认与取消三类帧', () => {
    expect(
      parsePluginTopicClientFrame({
        type: 'plugin-subscribe',
        requestId: 'request-1',
        pluginId: '@fixture/topic-owner',
        topic: 'tasks.changed',
        cursor: 'cursor-1',
      }),
    ).toEqual({
      type: 'plugin-subscribe',
      requestId: 'request-1',
      pluginId: '@fixture/topic-owner',
      topic: 'tasks.changed',
      cursor: 'cursor-1',
    });
    expect(
      parsePluginTopicClientFrame({
        type: 'plugin-topic-ack',
        subscriptionId: 'subscription-1',
        through: 16,
      }),
    ).toEqual({
      type: 'plugin-topic-ack',
      subscriptionId: 'subscription-1',
      through: 16,
    });
    expect(
      parsePluginTopicClientFrame({
        type: 'plugin-unsubscribe',
        requestId: 'request-2',
        subscriptionId: 'subscription-1',
      }),
    ).toEqual({
      type: 'plugin-unsubscribe',
      requestId: 'request-2',
      subscriptionId: 'subscription-1',
    });
  });

  it('拒绝空标识、非整数确认位置与超长 cursor', () => {
    for (const raw of [
      { type: 'plugin-subscribe', requestId: '', pluginId: 'owner', topic: 'changed' },
      { type: 'plugin-topic-ack', subscriptionId: 'subscription-1', through: 1.5 },
      {
        type: 'plugin-subscribe',
        requestId: 'request-1',
        pluginId: 'owner',
        topic: 'changed',
        cursor: '中'.repeat(171),
      },
    ]) {
      expect(() => parsePluginTopicClientFrame(raw)).toThrow(PluginTopicWireError);
    }
  });

  it('payload 只序列化一次并物化成稳定 JSON 值', () => {
    let calls = 0;
    const event = materializePluginTopicEvent({
      cursor: 'cursor-1',
      payload: {
        toJSON() {
          calls += 1;
          if (calls > 1) {
            throw new Error('不允许第二次序列化');
          }
          return { stable: true };
        },
      },
    });

    expect(event).toEqual({ cursor: 'cursor-1', payload: { stable: true } });
    expect(JSON.stringify(event.payload)).toBe('{"stable":true}');
    expect(calls).toBe(1);
  });
});
