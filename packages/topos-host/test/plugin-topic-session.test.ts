import { topicContribution, type PluginIdentity } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { describe, expect, it } from 'vitest';

import { createPluginTopicSession } from '@/plugin-topic-session.js';
import type { PluginTopicServerFrame } from '@/plugin-topic-wire.js';
import { withHost } from '@test/support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from '@test/synthetic-plugin.js';

const OWNER_ID = '@fixture/topic-owner';
const TOPIC = 'tasks.changed';
const OWNER: PluginIdentity = { id: OWNER_ID, version: '1.0.0', generation: 1 };
const MANIFEST = syntheticPluginManifest({
  id: OWNER_ID,
  key: 'topic-owner',
  topics: [TOPIC],
});

async function waitUntil(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (predicate()) {
      return;
    }
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }
  throw new Error('等待插件主题测试条件超时。');
}

function registryWithTopic(
  subscribe: Parameters<typeof topicContribution>[0],
  options: Parameters<typeof topicContribution>[1] = { dataScope: 'user' },
): ReturnType<typeof createPluginContributionRegistry> {
  const registry = createPluginContributionRegistry();
  registry.register(OWNER, 'topic', TOPIC, topicContribution(subscribe, options));
  return registry;
}

describe('插件主题订阅', () => {
  it('按 owner user scope 打开并投递可恢复事件', async () => {
    const contexts: unknown[] = [];
    const requests: unknown[] = [];
    const registry = registryWithTopic(async function* (context, request) {
      contexts.push(context.userScope?.assertActive());
      requests.push({ cursor: request.cursor, aborted: request.signal.aborted });
      yield { cursor: 'cursor-2', payload: { changed: true } };
    });

    await withHost(
      async (host) => {
        const sent: PluginTopicServerFrame[] = [];
        const session = createPluginTopicSession(host, (frame) => sent.push(frame));
        session.handle({
          type: 'plugin-subscribe',
          requestId: 'request-1',
          pluginId: OWNER_ID,
          topic: TOPIC,
          cursor: 'cursor-1',
        });
        await waitUntil(() => sent.some((frame) => frame.type === 'plugin-topic'));
        await new Promise<void>((resolve) => {
          setImmediate(resolve);
        });
        expect(sent.some((frame) => frame.type === 'plugin-subscription-closed')).toBe(false);
        session.handle({
          type: 'plugin-topic-ack',
          subscriptionId: 'plugin-topic-1',
          through: 1,
        });
        await waitUntil(() => sent.some((frame) => frame.type === 'plugin-subscription-closed'));

        expect(contexts).toEqual([{ plugin: OWNER, kind: 'user', id: 'local', epoch: 0 }]);
        expect(requests).toEqual([{ cursor: 'cursor-1', aborted: false }]);
        expect(sent).toEqual([
          {
            type: 'plugin-subscription-opened',
            requestId: 'request-1',
            subscriptionId: 'plugin-topic-1',
            plugin: OWNER,
          },
          {
            type: 'plugin-topic',
            subscriptionId: 'plugin-topic-1',
            pluginId: OWNER_ID,
            topic: TOPIC,
            generation: 1,
            deliveryId: 1,
            cursor: 'cursor-2',
            payload: { changed: true },
          },
          {
            type: 'plugin-subscription-closed',
            subscriptionId: 'plugin-topic-1',
            code: 'completed',
            message: '插件主题订阅已结束。',
          },
        ]);
        await session.close();
      },
      { pluginCatalog: syntheticPluginCatalog([MANIFEST]), pluginContributions: registry },
    );
  });

  it('未声明 dataScope 的主题不创建 user scope', async () => {
    const contexts: unknown[] = [];
    const registry = registryWithTopic(async (context) => {
      contexts.push(context.userScope);
      return {
        async *[Symbol.asyncIterator]() {
          yield* [];
        },
      };
    }, {});

    await withHost(
      async (host) => {
        const sent: PluginTopicServerFrame[] = [];
        const session = createPluginTopicSession(host, (frame) => sent.push(frame));
        session.handle({
          type: 'plugin-subscribe',
          requestId: 'request-platform',
          pluginId: OWNER_ID,
          topic: TOPIC,
        });
        await waitUntil(() => sent.some((frame) => frame.type === 'plugin-subscription-closed'));

        expect(contexts).toEqual([undefined]);
        expect(sent.at(-1)).toMatchObject({ code: 'completed' });
        await session.close();
      },
      { pluginCatalog: syntheticPluginCatalog([MANIFEST]), pluginContributions: registry },
    );
  });

  it('subscribe 尚在 await 时紧随的 unsubscribe 会中止 pending 且只 return 一次', async () => {
    let resolveSubscribe:
      ((value: AsyncIterable<{ cursor: string; payload: unknown }>) => void) | undefined;
    let returns = 0;
    const registry = registryWithTopic(
      (_context, request) =>
        new Promise((resolve) => {
          resolveSubscribe = resolve;
          request.signal.addEventListener('abort', () => undefined);
        }),
    );

    await withHost(
      async (host) => {
        const sent: PluginTopicServerFrame[] = [];
        const session = createPluginTopicSession(host, (frame) => sent.push(frame));
        session.handle({
          type: 'plugin-subscribe',
          requestId: 'request-race',
          pluginId: OWNER_ID,
          topic: TOPIC,
        });
        await waitUntil(() => resolveSubscribe !== undefined);
        session.handle({ type: 'plugin-unsubscribe', requestId: 'request-race' });
        resolveSubscribe?.({
          [Symbol.asyncIterator]() {
            return {
              next: async () => ({ done: true, value: undefined }),
              return: async () => {
                returns += 1;
                return { done: true, value: undefined };
              },
            };
          },
        });
        await waitUntil(() => sent.some((frame) => frame.type === 'plugin-subscription-closed'));

        expect(sent).toEqual([
          {
            type: 'plugin-subscription-closed',
            requestId: 'request-race',
            subscriptionId: 'plugin-topic-1',
            code: 'unsubscribed',
            message: '插件主题订阅已取消。',
          },
        ]);
        expect(returns).toBe(1);
        await session.close();
        expect(returns).toBe(1);
      },
      { pluginCatalog: syntheticPluginCatalog([MANIFEST]), pluginContributions: registry },
    );
  });

  it('窗口满 16 条后停止 next，旧 ACK 不重复推进，未来 ACK 关闭订阅', async () => {
    let nextCalls = 0;
    let returns = 0;
    const registry = registryWithTopic(async () => ({
      [Symbol.asyncIterator]() {
        return {
          async next() {
            nextCalls += 1;
            return {
              done: false as const,
              value: { cursor: `cursor-${String(nextCalls)}`, payload: nextCalls },
            };
          },
          async return() {
            returns += 1;
            return { done: true as const, value: undefined };
          },
        };
      },
    }));

    await withHost(
      async (host) => {
        const sent: PluginTopicServerFrame[] = [];
        const session = createPluginTopicSession(host, (frame) => sent.push(frame));
        session.handle({
          type: 'plugin-subscribe',
          requestId: 'request-window',
          pluginId: OWNER_ID,
          topic: TOPIC,
        });
        await waitUntil(() => sent.filter((frame) => frame.type === 'plugin-topic').length === 16);
        expect(nextCalls).toBe(16);

        session.handle({ type: 'plugin-topic-ack', subscriptionId: 'plugin-topic-1', through: 8 });
        await waitUntil(() => sent.filter((frame) => frame.type === 'plugin-topic').length === 24);
        session.handle({ type: 'plugin-topic-ack', subscriptionId: 'plugin-topic-1', through: 8 });
        await new Promise<void>((resolve) => {
          setImmediate(resolve);
        });
        expect(nextCalls).toBe(24);

        session.handle({ type: 'plugin-topic-ack', subscriptionId: 'plugin-topic-1', through: 25 });
        await waitUntil(() => sent.some((frame) => frame.type === 'plugin-subscription-closed'));
        expect(sent.at(-1)).toMatchObject({ code: 'ack-ahead', subscriptionId: 'plugin-topic-1' });
        expect(returns).toBe(1);
        await session.close();
      },
      { pluginCatalog: syntheticPluginCatalog([MANIFEST]), pluginContributions: registry },
    );
  });

  it('第 16 条投递回调里同步 ACK 不丢唤醒，继续推进下一窗口', async () => {
    let nextCalls = 0;
    const registry = registryWithTopic(async function* () {
      while (true) {
        nextCalls += 1;
        yield { cursor: `cursor-${String(nextCalls)}`, payload: nextCalls };
      }
    });

    await withHost(
      async (host) => {
        const sent: PluginTopicServerFrame[] = [];
        const box: { session?: ReturnType<typeof createPluginTopicSession> } = {};
        const session = createPluginTopicSession(host, (frame) => {
          sent.push(frame);
          if (frame.type === 'plugin-topic' && frame.deliveryId === 16) {
            box.session?.handle({
              type: 'plugin-topic-ack',
              subscriptionId: frame.subscriptionId,
              through: 8,
            });
          }
        });
        box.session = session;
        session.handle({
          type: 'plugin-subscribe',
          requestId: 'request-sync-ack',
          pluginId: OWNER_ID,
          topic: TOPIC,
        });
        await waitUntil(() => sent.filter((frame) => frame.type === 'plugin-topic').length === 24);

        expect(nextCalls).toBe(24);
        await session.close();
      },
      { pluginCatalog: syntheticPluginCatalog([MANIFEST]), pluginContributions: registry },
    );
  });

  it('单条连接最多持有 64 条订阅，额外请求不再增长资源表', async () => {
    const registry = registryWithTopic(async () => ({
      [Symbol.asyncIterator]() {
        let finish: (() => void) | undefined;
        return {
          next: () =>
            new Promise<IteratorResult<never>>((resolve) => {
              finish = () => resolve({ done: true, value: undefined });
            }),
          return: async () => {
            finish?.();
            return { done: true as const, value: undefined };
          },
        };
      },
    }));

    await withHost(
      async (host) => {
        const sent: PluginTopicServerFrame[] = [];
        const session = createPluginTopicSession(host, (frame) => sent.push(frame));
        for (let index = 1; index <= 65; index += 1) {
          session.handle({
            type: 'plugin-subscribe',
            requestId: `request-${String(index)}`,
            pluginId: OWNER_ID,
            topic: TOPIC,
          });
        }
        await waitUntil(
          () => sent.filter((frame) => frame.type === 'plugin-subscription-opened').length === 64,
        );

        expect(sent).toContainEqual({
          type: 'plugin-subscription-closed',
          requestId: 'request-65',
          code: 'invalid-request',
          message: '插件主题请求无效。',
        });
        await session.close();
      },
      { pluginCatalog: syntheticPluginCatalog([MANIFEST]), pluginContributions: registry },
    );
  });

  it('drain 先 return 解阻忽略 signal 的 next，并等待清理完成', async () => {
    let releaseNext: (() => void) | undefined;
    let returns = 0;
    const registry = registryWithTopic(async () => ({
      [Symbol.asyncIterator]() {
        return {
          next: () =>
            new Promise<IteratorResult<{ cursor: string; payload: unknown }>>((resolve) => {
              releaseNext = () => resolve({ done: true, value: undefined });
            }),
          async return() {
            returns += 1;
            releaseNext?.();
            return { done: true as const, value: undefined };
          },
        };
      },
    }));

    await withHost(
      async (host) => {
        const sent: PluginTopicServerFrame[] = [];
        const session = createPluginTopicSession(host, (frame) => sent.push(frame));
        session.handle({
          type: 'plugin-subscribe',
          requestId: 'request-drain',
          pluginId: OWNER_ID,
          topic: TOPIC,
        });
        await waitUntil(() => releaseNext !== undefined);
        const result = await registry.drain(OWNER, { deadlineMs: 50 });

        expect(result.state).toBe('disabled');
        expect(returns).toBe(1);
        expect(sent.at(-1)).toMatchObject({ code: 'plugin-unavailable' });
        await session.close();
      },
      { pluginCatalog: syntheticPluginCatalog([MANIFEST]), pluginContributions: registry },
    );
  });

  it('撤销 live topic record 后，在飞 next 的结果不得继续投递', async () => {
    let resolveNext:
      ((result: IteratorResult<{ cursor: string; payload: unknown }>) => void) | undefined;
    const registry = createPluginContributionRegistry();
    const revoke = registry.register(
      OWNER,
      'topic',
      TOPIC,
      topicContribution(
        async () => ({
          [Symbol.asyncIterator]() {
            return {
              next: () => new Promise((resolve) => void (resolveNext = resolve)),
              return: async () => ({ done: true as const, value: undefined }),
            };
          },
        }),
        { dataScope: 'user' },
      ),
    );

    await withHost(
      async (host) => {
        const sent: PluginTopicServerFrame[] = [];
        const session = createPluginTopicSession(host, (frame) => sent.push(frame));
        session.handle({
          type: 'plugin-subscribe',
          requestId: 'request-revoke',
          pluginId: OWNER_ID,
          topic: TOPIC,
        });
        await waitUntil(() => resolveNext !== undefined);
        revoke();
        resolveNext?.({ done: false, value: { cursor: 'cursor-late', payload: true } });
        await waitUntil(() => sent.some((frame) => frame.type === 'plugin-subscription-closed'));

        expect(sent.filter((frame) => frame.type === 'plugin-topic')).toEqual([]);
        expect(sent.at(-1)).toMatchObject({ code: 'plugin-unavailable' });
        await session.close();
      },
      { pluginCatalog: syntheticPluginCatalog([MANIFEST]), pluginContributions: registry },
    );
  });

  it('取消帧的 requestId 与 subscriptionId 指向不同订阅时关闭两条真实订阅', async () => {
    const pending = new Set<() => void>();
    const registry = registryWithTopic(async () => ({
      [Symbol.asyncIterator]() {
        let release: (() => void) | undefined;
        return {
          next: () =>
            new Promise<IteratorResult<{ cursor: string; payload: unknown }>>((resolve) => {
              release = () => resolve({ done: true, value: undefined });
              pending.add(release);
            }),
          async return() {
            if (release !== undefined) {
              pending.delete(release);
              release();
            }
            return { done: true as const, value: undefined };
          },
        };
      },
    }));

    await withHost(
      async (host) => {
        const sent: PluginTopicServerFrame[] = [];
        const session = createPluginTopicSession(host, (frame) => sent.push(frame));
        for (const requestId of ['request-a', 'request-b']) {
          session.handle({ type: 'plugin-subscribe', requestId, pluginId: OWNER_ID, topic: TOPIC });
        }
        await waitUntil(
          () => sent.filter((frame) => frame.type === 'plugin-subscription-opened').length === 2,
        );
        session.handle({
          type: 'plugin-unsubscribe',
          requestId: 'request-a',
          subscriptionId: 'plugin-topic-2',
        });
        await waitUntil(() => sent.some((frame) => frame.type === 'plugin-subscription-closed'));

        const closed = sent.filter((frame) => frame.type === 'plugin-subscription-closed');
        expect(closed).toHaveLength(2);
        expect(closed).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ code: 'invalid-request', subscriptionId: 'plugin-topic-1' }),
            expect.objectContaining({ code: 'invalid-request', subscriptionId: 'plugin-topic-2' }),
          ]),
        );
        expect(pending.size).toBe(0);
        await session.close();
      },
      { pluginCatalog: syntheticPluginCatalog([MANIFEST]), pluginContributions: registry },
    );
  });

  it('owner subscribe 抛错按流失败关闭，不伪装成插件不可用', async () => {
    const registry = registryWithTopic(async () => {
      throw new Error('injected subscribe failure');
    });

    await withHost(
      async (host) => {
        const sent: PluginTopicServerFrame[] = [];
        const session = createPluginTopicSession(host, (frame) => sent.push(frame));
        session.handle({
          type: 'plugin-subscribe',
          requestId: 'request-failure',
          pluginId: OWNER_ID,
          topic: TOPIC,
        });
        await waitUntil(() => sent.some((frame) => frame.type === 'plugin-subscription-closed'));

        expect(sent.at(-1)).toMatchObject({ code: 'failed' });
        await session.close();
      },
      { pluginCatalog: syntheticPluginCatalog([MANIFEST]), pluginContributions: registry },
    );
  });

  it('iterator return 抛错仍清账并发送 closed，不留下未处理 rejection', async () => {
    const registry = registryWithTopic(async () => ({
      [Symbol.asyncIterator]() {
        return {
          next: async () => ({ done: true as const, value: undefined }),
          return: async () => {
            throw new Error('injected return failure');
          },
        };
      },
    }));

    await withHost(
      async (host) => {
        const sent: PluginTopicServerFrame[] = [];
        const session = createPluginTopicSession(host, (frame) => sent.push(frame));
        session.handle({
          type: 'plugin-subscribe',
          requestId: 'request-return-failure',
          pluginId: OWNER_ID,
          topic: TOPIC,
        });
        await waitUntil(() => sent.some((frame) => frame.type === 'plugin-subscription-closed'));
        await new Promise<void>((resolve) => {
          setImmediate(resolve);
        });

        expect(sent.at(-1)).toMatchObject({ code: 'completed' });
        await session.close();
      },
      { pluginCatalog: syntheticPluginCatalog([MANIFEST]), pluginContributions: registry },
    );
  });
});
