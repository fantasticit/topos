import { describe, expect, expectTypeOf, it } from 'vitest';

import {
  topicContribution,
  type PluginControlContext,
  type PluginTopicContribution,
  type PluginTopicEvent,
  type PluginTopicRequest,
} from '@/index.js';

describe('插件订阅主题贡献', () => {
  it('固定平台协议并保留用户作用域约束', async () => {
    const events: readonly PluginTopicEvent[] = [
      { cursor: 'cursor-1', payload: { changed: true } },
    ];
    const subscribe = async function* (
      _context: PluginControlContext,
      request: PluginTopicRequest,
    ): AsyncIterable<PluginTopicEvent> {
      expect(request.cursor).toBe('cursor-0');
      yield* events;
    };
    const contribution = topicContribution(subscribe, { dataScope: 'user' });

    expect(contribution.api).toBe('topos.platform-topic.v1');
    expect(contribution.dataScope).toBe('user');
    const received: PluginTopicEvent[] = [];
    const stream = await contribution.subscribe({} as PluginControlContext, {
      cursor: 'cursor-0',
      signal: new AbortController().signal,
    });
    for await (const event of stream) {
      received.push(event);
    }
    expect(received).toEqual(events);
  });

  it('允许订阅函数异步交付事件流', () => {
    const contribution: PluginTopicContribution = topicContribution(async () =>
      (async function* () {
        yield { cursor: 'cursor-1', payload: null };
      })(),
    );

    expectTypeOf(contribution.subscribe).returns.toEqualTypeOf<
      AsyncIterable<PluginTopicEvent> | Promise<AsyncIterable<PluginTopicEvent>>
    >();
    expect(Object.isFrozen(contribution)).toBe(true);
  });
});
