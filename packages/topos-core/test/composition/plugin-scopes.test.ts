import { describe, expect, it, vi } from 'vitest';
import { createKernelPluginRegistry } from '@/composition/kernel-plugins';
import { createKernelPluginScope } from '@/composition/plugin-scopes';
import { createKernelPluginScopeManager } from '@/composition/plugin-scope-manager';
import type { PluginScopeContext } from '@/composition/plugin-contributions';

const context = (level: string) => ({ level, disposed: false }) as PluginScopeContext;

describe('插件作用域安装', () => {
  it('组合根可隔离安装失败的插件，回滚后继续安装无依赖插件', async () => {
    const registry = createKernelPluginRegistry();
    const closed: string[] = [];
    registry.forPlugin('healthy').addScopedService({
      key: 'healthy',
      scope: 'process',
      create: () => 1,
      dispose: () => {
        closed.push('healthy');
      },
    });
    registry.forPlugin('broken').addScopedService({
      key: 'broken',
      scope: 'process',
      create: () => {
        throw new Error('broken');
      },
    });
    const failures: string[] = [];
    const manager = createKernelPluginScopeManager(registry, {
      onFailure: ({ pluginId }) => {
        failures.push(pluginId);
        registry.disposePlugin(pluginId);
      },
    });
    const scope = await manager.open(context('process'));
    expect(await scope.resolve('healthy')).toBe(1);
    expect(failures).toEqual(['broken']);
    expect(closed).toEqual(['healthy']);
    await manager.dispose();
    expect(closed).toEqual(['healthy', 'healthy']);
  });
  it('依赖按拓扑顺序构造、共享上层实例、逆序异步释放', async () => {
    const registry = createKernelPluginRegistry();
    const events: string[] = [];
    const plugin = registry.forPlugin('@topos/fixture');
    plugin.addScopedService({
      key: '@topos/fixture.base',
      scope: 'process',
      create: () => ({ base: 1 }),
      dispose: () => {
        events.push('base');
      },
    });
    plugin.addScopedService({
      key: '@topos/fixture.child',
      scope: 'run',
      dependencies: ['@topos/fixture.base'],
      create: (_context, services) => services.resolve('@topos/fixture.base'),
      dispose: async () => {
        events.push('child');
      },
    });
    const parent = await createKernelPluginScope(registry, {
      scope: 'process',
      context: context('process'),
    });
    const run = await createKernelPluginScope(registry, {
      scope: 'run',
      context: context('run'),
      parent,
    });
    expect(await run.resolve('@topos/fixture.child')).toBe(
      await parent.resolve('@topos/fixture.base'),
    );
    await run.dispose();
    await parent.dispose();
    expect(events).toEqual(['child', 'base']);
  });
  it('循环和向下依赖拒绝，失败回滚已构造资源', async () => {
    const registry = createKernelPluginRegistry();
    const dispose = vi.fn();
    const plugin = registry.forPlugin('fixture');
    plugin.addScopedService({ key: 'first', scope: 'process', create: () => 1, dispose });
    plugin.addScopedService({
      key: 'bad',
      scope: 'process',
      dependencies: ['future'],
      create: () => 2,
    });
    plugin.addScopedService({ key: 'future', scope: 'run', create: () => 3 });
    await expect(
      createKernelPluginScope(registry, { scope: 'process', context: context('process') }),
    ).rejects.toThrow();
    expect(dispose).toHaveBeenCalledOnce();
    const cyclic = createKernelPluginRegistry();
    cyclic
      .forPlugin('cycle')
      .addScopedService({ key: 'a', scope: 'process', dependencies: ['b'], create: () => 1 });
    cyclic
      .forPlugin('cycle')
      .addScopedService({ key: 'b', scope: 'process', dependencies: ['a'], create: () => 1 });
    await expect(
      createKernelPluginScope(cyclic, { scope: 'process', context: context('process') }),
    ).rejects.toThrow();
  });
  it('工厂不能绕过声明读取服务，释放抛错不跳过其它释放', async () => {
    const registry = createKernelPluginRegistry();
    const disposed = vi.fn();
    registry
      .forPlugin('p')
      .addScopedService({ key: 'one', scope: 'process', create: () => 1, dispose: disposed });
    const scope = await createKernelPluginScope(registry, {
      scope: 'process',
      context: context('process'),
    });
    scope.onDispose(() => {
      throw new Error('release failed');
    });
    await expect(scope.dispose()).rejects.toThrow();
    expect(disposed).toHaveBeenCalledOnce();
    await expect(scope.resolve('one')).rejects.toThrow();
  });
});
