import { listDesktopPets } from '@/features/preferences/data/desktop-pet-control.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { RpcError } from '@/platform/host/rpc-client.js';
import { describe, expect, it, vi } from 'vitest';

function bridgeWith(
  call: (method: string, params?: Record<string, unknown>) => Promise<unknown>,
): HostBridge {
  return {
    call: vi.fn(call),
    attach: vi.fn(),
    subscribe: vi.fn(() => () => undefined),
    close: vi.fn(),
    closed: Promise.resolve(),
  };
}

describe('桌面宠物目录控制面', () => {
  it('从通用插件目录发现所有者并调用插件 control', async () => {
    const pets = [{ id: 'installed-pet' }];
    const bridge = bridgeWith(async (method, params) => {
      if (method === 'plugin.list') {
        return [{ id: 'fixture.pet-owner', controls: ['desktop-pet.pets.list'] }];
      }
      return params?.method === 'desktop-pet.pets.list' ? pets : undefined;
    });

    await expect(listDesktopPets(bridge)).resolves.toBe(pets);
    expect(bridge.call).toHaveBeenNthCalledWith(1, 'plugin.list');
    expect(bridge.call).toHaveBeenNthCalledWith(2, 'plugin.call', {
      pluginId: 'fixture.pet-owner',
      method: 'desktop-pet.pets.list',
    });
  });

  it('插件停用时把目录降级为空列表', async () => {
    const bridge = bridgeWith(async (method) => {
      if (method === 'plugin.list') {
        return [{ id: 'fixture.pet-owner', controls: ['desktop-pet.pets.list'] }];
      }
      throw new RpcError(-32_000, '插件停用', { code: 'PLUGIN_DISABLED' });
    });

    await expect(listDesktopPets(bridge)).resolves.toEqual([]);
  });

  it.each([
    new RpcError(-32_000, '控制面不可用', { code: 'PLUGIN_CONTROL_UNAVAILABLE' }),
    new Error('读取目录失败'),
  ])('其余 control 与 I/O 错误原样传播', async (failure) => {
    const bridge = bridgeWith(async (method) => {
      if (method === 'plugin.list') {
        return [{ id: 'fixture.pet-owner', controls: ['desktop-pet.pets.list'] }];
      }
      throw failure;
    });

    await expect(listDesktopPets(bridge)).rejects.toBe(failure);
  });
});
