import { describe, expect, it } from 'vitest';

import { createExternalMonitorChangeFeed } from '@/monitor-change-feed.js';

describe('外部 Agent 监控变化流', () => {
  it('慢订阅者只保留同一工作区的最新失效通知', async () => {
    const feed = createExternalMonitorChangeFeed('epoch-a');
    const stream = feed.subscribe(undefined, new AbortController().signal);
    const iterator = stream[Symbol.asyncIterator]();

    for (let version = 1; version <= 1_000; version += 1) {
      feed.publish('workspace-a', version);
    }

    await expect(iterator.next()).resolves.toEqual({
      done: false,
      value: {
        cursor: 'epoch-a:1000',
        payload: { epoch: 'epoch-a', workspaceId: 'workspace-a', version: 1_000 },
      },
    });
    await iterator.return?.();
  });

  it('不同工作区的积压超过硬上限时终止订阅并要求重读快照', async () => {
    const feed = createExternalMonitorChangeFeed('epoch-a');
    const stream = feed.subscribe(undefined, new AbortController().signal);
    const iterator = stream[Symbol.asyncIterator]();

    for (let index = 0; index <= 256; index += 1) {
      feed.publish(`workspace-${String(index)}`, 1);
    }

    await expect(iterator.next()).rejects.toThrow('积压已超限');
  });

  it('首次 next 前取消也立即注销订阅者，不留下永久积压槽', async () => {
    const feed = createExternalMonitorChangeFeed('epoch-a');
    const stream = feed.subscribe(undefined, new AbortController().signal);
    const iterator = stream[Symbol.asyncIterator]();

    expect(feed.subscriberCount()).toBe(1);
    await iterator.return?.();

    expect(feed.subscriberCount()).toBe(0);
  });
});
