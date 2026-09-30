import type { ToposPluginManifest } from '@topos/plugin-contract';
import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import { activatePlugin, createScopeEpoch, ScopeExpiredError } from '@/index.js';

const manifest = {
  id: '@scope/example-plugin',
  version: '1.0.0',
} as ToposPluginManifest;

describe('插件激活事务', () => {
  it('后续注册失败时按逆序撤销本次已登记的贡献', async () => {
    const order: string[] = [];

    await expect(
      activatePlugin({
        manifest,
        generation: 4,
        activate(registrar: PluginRegistrar) {
          registrar.register('tool', 'one', () => {
            order.push('one');
          });
          registrar.register('prompt', 'two', () => {
            order.push('two');
          });
          throw new Error('boom');
        },
      }),
    ).rejects.toThrow('boom');

    expect(order).toEqual(['two', 'one']);
  });

  it('成功激活后可确定性回收全部贡献，重复回收不重复执行', async () => {
    const first = vi.fn();
    const second = vi.fn();
    const activation = await activatePlugin({
      manifest,
      generation: 1,
      activate(registrar) {
        registrar.register('tool', 'one', first);
        registrar.register('prompt', 'two', second);
      },
    });

    await activation.revoke();
    await activation.revoke();

    expect(second).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledTimes(1);
  });
});

describe('作用域 epoch', () => {
  it('作用域失效后旧句柄稳定地 fail-closed', () => {
    const scope = createScopeEpoch('workspace', 'ws-1');
    const handle = scope.handle();

    expect(handle.assertActive()).toEqual({ kind: 'workspace', id: 'ws-1', epoch: 0 });
    scope.expire();
    expect(() => handle.assertActive()).toThrowError(ScopeExpiredError);
    try {
      handle.assertActive();
    } catch (error) {
      expect(error).toMatchObject({ code: 'SCOPE_EXPIRED' });
    }
  });
});
