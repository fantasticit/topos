import { describe, expect, it } from 'vitest';
import { observeHostSubscribers, setHostSubscriberCount } from '@/plugin-subscribers.js';
import type { ToposHost } from '@/host.js';

describe('宿主订阅者事实', () => {
  it('立刻交付当前占用数，变化隔离宿主并按句柄注销', () => {
    const host = {} as ToposHost;
    const values: number[] = [];
    const off = observeHostSubscribers(host, (count) => values.push(count));
    setHostSubscriberCount(host, 2);
    setHostSubscriberCount({} as ToposHost, 9);
    off();
    setHostSubscriberCount(host, 0);
    expect(values).toEqual([0, 2]);
  });
});
