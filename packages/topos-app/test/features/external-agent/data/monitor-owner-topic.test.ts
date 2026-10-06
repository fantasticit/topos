import { describe, expect, it, vi } from 'vitest';

import { monitorPort } from '@/features/external-agent/data/monitor-port.js';
import type {
  HostBridge,
  OpenPluginTopicRequest,
  PluginTopicClosure,
  PluginTopicSubscription,
} from '@/platform/host/host-bridge.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('外部 Agent 监控 owner 接线', () => {
  it('快照只走动态 owner control，不再调用 Host 专用方法', async () => {
    const call = vi.fn(async (method: string) => {
      if (method === 'plugin.list') {
        return [
          {
            id: 'external-owner',
            state: 'active',
            controls: ['external-agent.monitor'],
            topics: ['external-agent.monitor.changed'],
          },
        ];
      }
      return { epoch: 'epoch-a', version: 0, reset: true, items: [], total: 0 };
    });
    const port = monitorPort({ call } as unknown as HostBridge, 'workspace-a');

    await expect(port.monitor?.({ after: 0, epoch: 'epoch-a' })).resolves.toMatchObject({
      epoch: 'epoch-a',
      version: 0,
    });
    expect(call).toHaveBeenLastCalledWith('plugin.call', {
      pluginId: 'external-owner',
      method: 'external-agent.monitor',
      params: { workspaceId: 'workspace-a', after: 0, epoch: 'epoch-a' },
    });
    expect(call).not.toHaveBeenCalledWith('external-agent.monitor', expect.anything());
  });

  it('目录监听忽略畸形主题载荷，不把协议垃圾当成有效变化', async () => {
    const changed = vi.fn();
    let request!: OpenPluginTopicRequest;
    const bridge = {
      call: vi.fn(async () => [
        {
          id: 'external-owner',
          state: 'active',
          topics: ['external-agent.monitor.changed'],
        },
      ]),
      openPluginTopic: vi.fn(async (candidate: OpenPluginTopicRequest) => {
        request = candidate;
        return {
          subscriptionId: 'monitor-catalog',
          plugin: {
            id: candidate.pluginId,
            version: '1.2.0',
            generation: 1,
            topic: candidate.topic,
          },
          close: vi.fn(),
          closed: new Promise<PluginTopicClosure>(() => undefined),
        } satisfies PluginTopicSubscription;
      }),
      closed: new Promise<void>(() => undefined),
    } as unknown as HostBridge;

    const stop = monitorPort(bridge).watchCatalog?.(changed);
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    await request.listener({ cursor: 'bad:1', payload: { workspaceId: 'workspace-a' } });

    expect(changed).toHaveBeenCalledTimes(1);
    stop?.();
  });

  it('按 topic 动态发现 owner，插件换代后重新发现，真实断连才报告断开', async () => {
    vi.useFakeTimers();
    const changed = vi.fn();
    const disconnected = vi.fn();
    const firstClosed = deferred<PluginTopicClosure>();
    const bridgeClosed = deferred<void>();
    const closes = [vi.fn(), vi.fn()];
    let ownerGeneration = 3;
    let request!: OpenPluginTopicRequest;
    const bridge = {
      call: vi.fn(async () => [
        {
          id: `external-owner-${String(ownerGeneration)}`,
          state: 'active',
          topics: ['external-agent.monitor.changed'],
        },
      ]),
      openPluginTopic: vi.fn(async (candidate: OpenPluginTopicRequest) => {
        request = candidate;
        const index = candidate.pluginId.endsWith('-3') ? 0 : 1;
        return {
          subscriptionId: `monitor-${String(index + 1)}`,
          plugin: {
            id: candidate.pluginId,
            version: '1.2.0',
            generation: ownerGeneration,
            topic: candidate.topic,
          },
          close: closes[index]!,
          closed:
            index === 0 ? firstClosed.promise : new Promise<PluginTopicClosure>(() => undefined),
        } satisfies PluginTopicSubscription;
      }),
      closed: bridgeClosed.promise,
    } as unknown as HostBridge;
    const port = monitorPort(bridge, 'workspace-a');

    const stop = port.watchWorkspace?.(changed, disconnected);
    await vi.waitFor(() => expect(bridge.openPluginTopic).toHaveBeenCalledTimes(1));
    expect(changed).toHaveBeenCalledTimes(1);
    await request.listener({
      cursor: 'epoch-a:1',
      payload: { epoch: 'epoch-a', workspaceId: 'workspace-b', version: 1 },
    });
    await request.listener({
      cursor: 'epoch-a:2',
      payload: { epoch: 'epoch-a', workspaceId: 'workspace-a', version: 2 },
    });
    expect(changed).toHaveBeenCalledTimes(2);

    ownerGeneration = 4;
    firstClosed.resolve({ code: 'plugin-unavailable', message: '插件当前不可用。' });
    await Promise.resolve();
    expect(disconnected).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.waitFor(() => expect(bridge.openPluginTopic).toHaveBeenCalledTimes(2));
    expect(bridge.openPluginTopic).toHaveBeenLastCalledWith(
      expect.objectContaining({ pluginId: 'external-owner-4' }),
    );

    bridgeClosed.resolve();
    await vi.waitFor(() => expect(disconnected).toHaveBeenCalledTimes(1));
    stop?.();
    expect(closes[1]).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
