import { describe, expect, it, vi } from 'vitest';

import { createUiExtensionRegistry, type UiOwnerRegistrar } from '@/index.js';

const action = (id: string) => ({ id, label: '操作', mount: () => undefined });

describe('界面注册事务与生命周期', () => {
  it('返回的清理函数与 owner 清理共享同一幂等边界', async () => {
    const registry = createUiExtensionRegistry();
    const cleanup = vi.fn();
    const off = await registry.activate('alpha', (registrar) => {
      registrar.register('composer.action', action('alpha:action'));
      return cleanup;
    });
    off();
    off();
    registry.disposeOwner('alpha');
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(registry.list('composer.action')).toEqual([]);
  });

  it('卸载期间尚未完成的激活不得复活，并清理激活创建的资源', async () => {
    const registry = createUiExtensionRegistry();
    const cleanup = vi.fn();
    let resolve!: () => void;
    const barrier = new Promise<void>((done) => {
      resolve = done;
    });
    const activation = registry.activate('alpha', async (registrar) => {
      registrar.register('composer.action', action('alpha:action'));
      await barrier;
      return cleanup;
    });
    registry.disposeOwner('alpha');
    const rejected = expect(activation).rejects.toThrow();
    resolve();
    await rejected;
    expect(registry.list('composer.action')).toEqual([]);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('某个 disposer 失败也要撤销全部同 owner 贡献，其他 owner 不受影响', async () => {
    const registry = createUiExtensionRegistry();
    const cleanup = vi.fn();
    await registry.activate('alpha', (registrar) => {
      registrar.register('composer.action', action('alpha:first'));
      return () => {
        throw new Error('清理失败');
      };
    });
    await registry.activate('alpha', (registrar) => {
      registrar.register('composer.action', action('alpha:second'));
      return cleanup;
    });
    registry.register('beta', 'composer.action', action('beta:keep'));
    expect(() => registry.disposeOwner('alpha')).toThrow();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(registry.list('composer.action').map((one) => one.id)).toEqual(['beta:keep']);
    expect(() => registry.disposeOwner('alpha')).not.toThrow();
  });

  it('列表座位也拒绝同 owner 同 id，拒绝不覆盖原贡献', () => {
    const registry = createUiExtensionRegistry();
    registry.register('alpha', 'composer.action', action('alpha:action'));
    expect(() => registry.register('alpha', 'composer.action', action('alpha:action'))).toThrow();
    expect(registry.list('composer.action')).toHaveLength(1);
  });

  it('激活结束后不能保留 registrar 偷渡贡献', async () => {
    const registry = createUiExtensionRegistry();
    let retained!: UiOwnerRegistrar;
    await registry.activate('alpha', (registrar) => {
      retained = registrar;
    });
    expect(() => retained.register('composer.action', action('alpha:late'))).toThrow();
    expect(registry.list('composer.action')).toEqual([]);
  });

  it('同批列表贡献冲突时整批不落地', async () => {
    const registry = createUiExtensionRegistry();
    await expect(
      registry.activate('alpha', (registrar) => {
        registrar.register('composer.action', action('alpha:action'));
        registrar.register('composer.action', action('alpha:action'));
      }),
    ).rejects.toThrow();
    expect(registry.list('composer.action')).toEqual([]);
  });
});
