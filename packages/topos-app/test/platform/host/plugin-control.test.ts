import { callPluginControl } from '@/platform/host/plugin-control.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { describe, expect, it, vi } from 'vitest';

function bridgeWith(catalog: unknown): HostBridge & { call: ReturnType<typeof vi.fn> } {
  const call = vi.fn(async (method: string) => (method === 'plugin.list' ? catalog : { ok: true }));
  return {
    call,
    attach: vi.fn(),
    subscribe: vi.fn(() => () => undefined),
    close: vi.fn(),
    closed: Promise.resolve(),
  };
}

describe('通用插件 control 客户端', () => {
  it('从目录声明发现所有者，并只向通用 plugin.call 发送调用', async () => {
    const bridge = bridgeWith([
      { id: 'fixture.other', controls: ['other.read'] },
      { id: 'fixture.owner', controls: ['fixture.read'] },
    ]);

    await expect(callPluginControl(bridge, 'fixture.read', { key: 'value' })).resolves.toEqual({
      ok: true,
    });
    expect(bridge.call).toHaveBeenNthCalledWith(1, 'plugin.list');
    expect(bridge.call).toHaveBeenNthCalledWith(2, 'plugin.call', {
      pluginId: 'fixture.owner',
      method: 'fixture.read',
      params: { key: 'value' },
    });
  });

  it('同一连接按方法缓存所有者，不反复读取目录', async () => {
    const bridge = bridgeWith([
      { id: 'fixture.owner', controls: ['fixture.read', 'fixture.write'] },
    ]);

    await callPluginControl(bridge, 'fixture.read');
    await callPluginControl(bridge, 'fixture.write');

    expect(bridge.call.mock.calls.filter(([method]) => method === 'plugin.list')).toHaveLength(1);
  });

  it.each([
    [[], '不可用'],
    [
      [
        { id: 'fixture.first', controls: ['fixture.read'] },
        { id: 'fixture.second', controls: ['fixture.read'] },
      ],
      '多个插件',
    ],
  ])('拒绝没有唯一所有者的 control', async (catalog, message) => {
    const bridge = bridgeWith(catalog);

    await expect(callPluginControl(bridge, 'fixture.read')).rejects.toThrow(message);
    expect(bridge.call).toHaveBeenCalledTimes(1);
  });
});
