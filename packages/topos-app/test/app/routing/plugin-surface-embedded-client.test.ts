import type { SurfaceTopicPush } from '@topos/plugin-contract';
import { describe, expect, it, vi } from 'vitest';

import { createEmbeddedSurfaceClient } from '@/app/routing/plugin-surface-embedded-client.js';
import type { SurfaceTopicBridge } from '@/app/routing/plugin-surface-topics.js';

function topicsProbe(
  subscribe: SurfaceTopicBridge['subscribe'] = async () => ({ accepted: true }),
) {
  return {
    subscribe: vi.fn(subscribe),
    unsubscribe: vi.fn(() => ({ accepted: true as const })),
    suspend: vi.fn(),
    resume: vi.fn(),
    refresh: vi.fn(),
    dispose: vi.fn(),
  };
}

function setup(subscribe?: SurfaceTopicBridge['subscribe']) {
  const topics = topicsProbe(subscribe);
  const perform = vi.fn(async (capability: string, params: Readonly<Record<string, unknown>>) => ({
    capability,
    params,
  }));
  return { topics, perform, handle: createEmbeddedSurfaceClient({ topics, perform }) };
}

function push(subscriptionId: string, event: SurfaceTopicPush['event']): SurfaceTopicPush {
  return { kind: 'topos.surface.topic', subscriptionId, event };
}

describe('createEmbeddedSurfaceClient', () => {
  it('call 原样交给共用的请求裁决；callControl 与 report 落到对应平台能力', async () => {
    const { perform, handle } = setup();

    await expect(handle.client.call('workspace.list')).resolves.toEqual({
      capability: 'workspace.list',
      params: {},
    });
    await handle.client.callControl('fixture.list', { workspaceId: 'w1' });
    await expect(handle.client.report({ count: 2 })).resolves.toBeUndefined();

    expect(perform).toHaveBeenNthCalledWith(2, 'control.call', {
      method: 'fixture.list',
      params: { workspaceId: 'w1' },
    });
    expect(perform).toHaveBeenNthCalledWith(3, 'surface.report', { count: 2 });
  });

  it('空方法名与关闭之后的调用被拒绝，不触达请求裁决', async () => {
    const { perform, handle } = setup();

    await expect(handle.client.call('  ')).rejects.toThrow(Error);
    handle.client.close();
    await expect(handle.client.call('workspace.list')).rejects.toThrow(Error);
    expect(perform).not.toHaveBeenCalled();
  });

  it('主题事件按订阅号分发：普通事件给 onMessage，resync 给 onResync', async () => {
    const { topics, handle } = setup();
    const onMessage = vi.fn();
    const onResync = vi.fn();

    handle.client.subscribe('fixture.updated', onMessage, onResync);
    const subscriptionId = topics.subscribe.mock.calls[0]?.[0] ?? '';
    handle.receiveTopic(push(subscriptionId, { type: 'message', seq: 3, payload: { a: 1 } }));
    handle.receiveTopic(push(subscriptionId, { type: 'resync' }));
    handle.receiveTopic(push('unknown', { type: 'message', seq: 4, payload: null }));

    expect(topics.subscribe).toHaveBeenCalledWith(subscriptionId, 'fixture.updated');
    expect(onMessage).toHaveBeenCalledTimes(1);
    expect(onMessage).toHaveBeenCalledWith({ seq: 3, payload: { a: 1 } });
    expect(onResync).toHaveBeenCalledTimes(1);
  });

  it('退订只退一次；订阅失败时报错并丢掉监听', async () => {
    const ok = setup();
    const unsubscribe = ok.handle.client.subscribe('t', vi.fn(), vi.fn());
    unsubscribe();
    unsubscribe();
    expect(ok.topics.unsubscribe).toHaveBeenCalledTimes(1);

    const failing = setup(async () => {
      throw new Error('denied');
    });
    const onMessage = vi.fn();
    const onError = vi.fn();
    failing.handle.client.subscribe('t', onMessage, vi.fn(), onError);
    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    const subscriptionId = failing.topics.subscribe.mock.calls[0]?.[0] ?? '';
    failing.handle.receiveTopic(push(subscriptionId, { type: 'message', seq: 1, payload: 1 }));
    expect(onMessage).not.toHaveBeenCalled();
  });

  it('实例推送扇出给全部监听者，后来的监听者先拿到最新一份', () => {
    const { handle } = setup();
    const early = vi.fn();
    const stopEarly = handle.client.onInstances(early);
    const first = [{ key: 'a', payload: 1 }];
    const second = [{ key: 'b', payload: 2 }];

    handle.pushInstances(first);
    handle.pushInstances(second);
    const late = vi.fn();
    handle.client.onInstances(late);
    stopEarly();
    handle.pushInstances(first);

    expect(early.mock.calls).toEqual([[first], [second]]);
    expect(late.mock.calls).toEqual([[second], [first]]);
  });

  it('close 关掉主题桥一次，之后退订不再碰主题桥', () => {
    const { topics, handle } = setup();
    const unsubscribe = handle.client.subscribe('t', vi.fn(), vi.fn());

    handle.client.close();
    handle.client.close();
    unsubscribe();

    expect(topics.dispose).toHaveBeenCalledTimes(1);
    expect(topics.unsubscribe).not.toHaveBeenCalled();
  });
});
