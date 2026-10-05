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

  it('并发查找所有者共用同一份目录快照', async () => {
    let releaseCatalog: ((value: unknown) => void) | undefined;
    const catalog = new Promise<unknown>((resolve) => {
      releaseCatalog = resolve;
    });
    const bridge = bridgeWith([]);
    bridge.call.mockImplementation(async (method: string) =>
      method === 'plugin.list' ? catalog : { ok: true },
    );

    const first = callPluginControl(bridge, 'fixture.read');
    const second = callPluginControl(bridge, 'fixture.write');
    await Promise.resolve();

    expect(bridge.call.mock.calls.filter(([method]) => method === 'plugin.list')).toHaveLength(1);
    releaseCatalog?.([{ id: 'fixture.owner', controls: ['fixture.read', 'fixture.write'] }]);
    await expect(Promise.all([first, second])).resolves.toEqual([{ ok: true }, { ok: true }]);
  });

  it('失败的目录快照保留原错误对象，且不阻断后续重试', async () => {
    const failure = new Error('目录读取失败');
    let attempts = 0;
    const bridge = bridgeWith([]);
    bridge.call.mockImplementation(async (method: string) => {
      if (method !== 'plugin.list') {
        return { ok: true };
      }
      attempts += 1;
      if (attempts === 1) {
        throw failure;
      }
      return [{ id: 'fixture.owner', controls: ['fixture.read'] }];
    });

    await expect(callPluginControl(bridge, 'fixture.read')).rejects.toBe(failure);
    await expect(callPluginControl(bridge, 'fixture.read')).resolves.toEqual({ ok: true });
    expect(attempts).toBe(2);
  });

  it('插件调用失败保持原错误对象', async () => {
    const failure = new Error('插件操作失败');
    const bridge = bridgeWith([{ id: 'fixture.owner', controls: ['fixture.read'] }]);
    bridge.call.mockImplementation(async (method: string) => {
      if (method === 'plugin.list') {
        return [{ id: 'fixture.owner', controls: ['fixture.read'] }];
      }
      throw failure;
    });

    await expect(callPluginControl(bridge, 'fixture.read')).rejects.toBe(failure);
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
