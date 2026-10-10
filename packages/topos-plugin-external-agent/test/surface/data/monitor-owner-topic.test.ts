/**
 * 「Agent 运行」的取数与失效（design §23.15）：快照只经本插件自己的 control，失效只认本插件的监控
 * 主题与当前工作区；畸形载荷不当变化，退订之后不再触发。
 */
import { describe, expect, it, vi } from 'vitest';

import { MONITOR_TOPIC, monitorPort } from '@/surface/data/monitor-port.js';
import { bridgeClient, type HostBridge } from '@test/surface/support/bridge-client.js';

function owner(call: HostBridge['call']) {
  return bridgeClient({ call });
}

describe('外部 Agent 监控 owner 接线', () => {
  it('快照只走动态 owner control，不再调用 Host 专用方法', async () => {
    const call = vi.fn(async (method: string) => {
      if (method === 'plugin.list') {
        return [{ id: 'external-owner', controls: ['external-agent.monitor'] }];
      }
      return { epoch: 'epoch-a', version: 0, reset: true, items: [], total: 0 };
    });
    const port = monitorPort(owner(call), 'workspace-a');

    await expect(port.monitor?.({ after: 0, epoch: 'epoch-a' })).resolves.toMatchObject({
      epoch: 'epoch-a',
      version: 0,
    });
    expect(call).toHaveBeenLastCalledWith('plugin.call', {
      pluginId: 'external-owner',
      method: 'external-agent.monitor',
      params: { workspaceId: 'workspace-a', after: 0, epoch: 'epoch-a' },
    });
  });

  it('只认本工作区的有效失效；畸形载荷不算；退订后不再触发', () => {
    const client = owner(vi.fn(async () => []));
    const changed = vi.fn();
    const stop = monitorPort(client, 'workspace-a').watchWorkspace?.(changed, () => undefined);
    // 订阅打开即补读一次，覆盖初始快照与订阅之间的窗口。
    expect(changed).toHaveBeenCalledTimes(1);
    client.emit(MONITOR_TOPIC, { workspaceId: 'workspace-a' });
    client.emit(MONITOR_TOPIC, { epoch: 'e', workspaceId: 'workspace-b', version: 1 });
    expect(changed).toHaveBeenCalledTimes(1);
    client.emit(MONITOR_TOPIC, { epoch: 'e', workspaceId: 'workspace-a', version: 2 });
    expect(changed).toHaveBeenCalledTimes(2);
    stop?.();
    client.emit(MONITOR_TOPIC, { epoch: 'e', workspaceId: 'workspace-a', version: 3 });
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('档案目录的失效不分工作区', () => {
    const client = owner(vi.fn(async () => []));
    const changed = vi.fn();
    monitorPort(client).watchCatalog?.(changed);
    client.emit(MONITOR_TOPIC, { epoch: 'e', workspaceId: 'any', version: 1 });
    expect(changed).toHaveBeenCalledTimes(2);
  });
});
