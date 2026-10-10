import { describe, expect, it } from 'vitest';

import { createLibraryChangeFeed } from '@/library/change-feed.js';

async function take<T>(iterator: AsyncIterator<T>): Promise<T> {
  const result = await iterator.next();
  if (result.done === true) {
    throw new Error('订阅已结束');
  }
  return result.value;
}

describe('资料库变更源', () => {
  it('订阅之后的发布逐一送达，同一工作区积压的只留最新一条', async () => {
    const feed = createLibraryChangeFeed();
    const abort = new AbortController();
    const iterator = feed.subscribe(abort.signal)[Symbol.asyncIterator]();
    feed.publish('w1');
    feed.publish('w2');
    feed.publish('w1');

    const first = await take(iterator);
    const second = await take(iterator);
    expect([first.payload, second.payload]).toEqual([{ workspaceId: 'w2' }, { workspaceId: 'w1' }]);
    expect(first.cursor).not.toBe(second.cursor);

    const pending = take(iterator);
    feed.publish('w3');
    expect((await pending).payload).toEqual({ workspaceId: 'w3' });
    abort.abort();
  });

  it('订阅之前的发布不补发；中止后订阅结束并摘掉', async () => {
    const feed = createLibraryChangeFeed();
    feed.publish('before');
    const abort = new AbortController();
    const iterator = feed.subscribe(abort.signal)[Symbol.asyncIterator]();
    expect(feed.subscriberCount()).toBe(1);
    const pending = iterator.next();
    abort.abort();
    expect(await pending).toEqual({ done: true, value: undefined });
    expect(feed.subscriberCount()).toBe(0);
    feed.publish('after');
    expect(await iterator.next()).toEqual({ done: true, value: undefined });
  });
});
