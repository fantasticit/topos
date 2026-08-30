import { expect, it, vi } from 'vitest';
import {
  createKernelPluginRegistry,
  applyKernelPluginRuntimeContexts,
} from '@/composition/kernel-plugins.js';
import { createKernelPluginScopeManager } from '@/composition/plugin-scope-manager.js';
import type { PluginScopeContext } from '@/composition/plugin-contributions.js';
import { installKernelPluginProcess } from '@/composition/plugin-process.js';
import type { PluginProcessInstallation, ProcessContext } from '@/composition/index.js';
import type { AgentConfig } from '@/composition/agent.js';
import type { RunContext } from '@/composition/run.js';

it('撤销服务 owner 连带依赖者，先子后父释放且不影响无关服务', async () => {
  const registry = createKernelPluginRegistry();
  const process = { level: 'process', disposed: false } as PluginScopeContext;
  const workspace = { level: 'workspace', process, disposed: false } as PluginScopeContext;
  const session = { level: 'session', workspace, disposed: false } as PluginScopeContext;
  const run = { level: 'run', session, disposed: false } as PluginScopeContext;
  const closed: string[] = [];
  registry.forPlugin('base').addScopedService({
    key: 'base.value',
    scope: 'process',
    create: () => 1,
    dispose: () => {
      closed.push('base');
    },
  });
  registry.forPlugin('child').addScopedService({
    key: 'child.value',
    scope: 'workspace',
    dependencies: ['base.value'],
    create: () => 2,
    dispose: () => {
      closed.push('child');
    },
  });
  registry
    .forPlugin('other')
    .addScopedService({ key: 'other.value', scope: 'process', create: () => 3 });
  registry.forPlugin('session').addScopedService({
    key: 'session.value',
    scope: 'session',
    dependencies: ['child.value'],
    create: () => 4,
    dispose: () => {
      closed.push('session');
    },
  });
  registry.forPlugin('run').addScopedService({
    key: 'run.value',
    scope: 'run',
    dependencies: ['session.value'],
    create: () => 5,
    dispose: () => {
      closed.push('run');
    },
  });
  const manager = createKernelPluginScopeManager(registry);
  const scope = await manager.open(run);
  await manager.revokePlugin('base');
  expect(closed).toEqual(['run', 'session', 'child', 'base']);
  await expect(scope.resolve('child.value')).rejects.toThrow();
  await expect(scope.resolve('base.value')).rejects.toThrow();
  expect(await scope.resolve('other.value')).toBe(3);
  await manager.dispose();
  registry.dispose();
  expect(closed).toEqual(['run', 'session', 'child', 'base']);
});

it('process 安装句柄按 owner 撤销，迟到 worker 也被关闭且其它 worker 保留', async () => {
  const registry = createKernelPluginRegistry();
  let entered!: () => void;
  let finish!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const close = vi.fn();
  const otherClose = vi.fn();
  registry
    .forPlugin('other')
    .addProcessLifecycle({ id: 'other-worker', install: () => otherClose });
  registry.forPlugin('late').addProcessLifecycle({
    id: 'worker',
    install: async () => {
      entered();
      await gate;
      return close;
    },
  });
  let handle!: PluginProcessInstallation;
  const installing = installKernelPluginProcess(
    registry,
    { process: {} as ProcessContext, adapters: {} },
    {
      onCreate: (one) => {
        handle = one;
      },
    },
  );
  await started;
  const revoked = handle.revokePlugins(['late']);
  finish();
  await revoked;
  await installing;
  expect(close).toHaveBeenCalledOnce();
  expect(otherClose).not.toHaveBeenCalled();
  await handle.dispose();
  expect(otherClose).toHaveBeenCalledOnce();
  registry.dispose();
  expect(close).toHaveBeenCalledOnce();
});

it('真实运行贡献安装器绑定 owner 清理，而不是注册为匿名 scope 资源', async () => {
  const registry = createKernelPluginRegistry();
  const cleanup = vi.fn();
  registry.forPlugin('runtime').addRuntimeContext({
    id: 'runtime',
    contribute({ services }) {
      services.onDispose?.(cleanup);
      return {};
    },
  });
  const manager = createKernelPluginScopeManager(registry);
  const scope = await manager.open({ level: 'process', disposed: false } as PluginScopeContext);
  await applyKernelPluginRuntimeContexts(
    registry.runtimeContexts,
    {} as RunContext,
    {} as AgentConfig,
    {
      scope,
      daemonHealth: () => ({
        state: 'running',
        reason: 'healthy',
        supervision: 'platform',
        lastScheduledEpochMs: 1,
        pid: 1,
      }),
    },
  );
  await manager.revokePlugin('runtime');
  expect(cleanup).toHaveBeenCalledOnce();
  await manager.dispose();
  registry.dispose();
  expect(cleanup).toHaveBeenCalledOnce();
});

it('撤销在飞工厂等待归还并释放其迟到资源，不允许重新解析', async () => {
  const registry = createKernelPluginRegistry();
  let started!: () => void;
  let finish!: () => void;
  const entered = new Promise<void>((resolve) => {
    started = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const disposed = vi.fn();
  registry.forPlugin('late').addScopedService({
    key: 'late.value',
    scope: 'process',
    create: async () => {
      started();
      await gate;
      return 1;
    },
    dispose: disposed,
  });
  const manager = createKernelPluginScopeManager(registry);
  const opening = manager.open({ level: 'process', disposed: false } as PluginScopeContext);
  await entered;
  const revoking = manager.revokePlugin('late');
  finish();
  await revoking;
  const scope = await opening;
  expect(disposed).toHaveBeenCalledOnce();
  await expect(scope.resolve('late.value')).rejects.toThrow();
  await manager.dispose();
  registry.dispose();
});

it('失败隔离可以在初始化回调中撤销，既不自锁也不遗留其他层的资源', async () => {
  const registry = createKernelPluginRegistry();
  const closed = vi.fn();
  registry
    .forPlugin('broken')
    .addScopedService({ key: 'broken.parent', scope: 'process', create: () => 1, dispose: closed });
  registry.forPlugin('broken').addScopedService({
    key: 'broken.child',
    scope: 'workspace',
    create: () => {
      throw new Error('failed');
    },
  });
  const manager = createKernelPluginScopeManager(registry, {
    onFailure: async ({ pluginId }) => {
      registry.disposePlugin(pluginId);
      await manager.revokePlugin(pluginId);
    },
  });
  const process = { level: 'process', disposed: false } as PluginScopeContext;
  const scope = await manager.open({
    level: 'workspace',
    process,
    disposed: false,
  } as PluginScopeContext);
  expect(closed).toHaveBeenCalledOnce();
  await expect(scope.resolve('broken.parent')).rejects.toThrow();
  await manager.dispose();
  registry.dispose();
});

it('撤销运行贡献期间等待 owner 归还异步清理，释放失败仍处理其余句柄', async () => {
  const registry = createKernelPluginRegistry();
  const manager = createKernelPluginScopeManager(registry);
  const scope = await manager.open({ level: 'process', disposed: false } as PluginScopeContext);
  const bound = scope.forPlugin('runtime');
  let started!: () => void;
  let finish!: () => void;
  const entered = new Promise<void>((resolve) => {
    started = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const closed: number[] = [];
  const installing = bound.install!(async () => {
    started();
    await gate;
    bound.onDispose(async () => {
      await Promise.resolve();
      closed.push(1);
    });
    bound.onDispose(() => {
      closed.push(2);
      throw new Error('cleanup');
    });
  });
  const rejected = expect(installing).rejects.toThrow();
  await entered;
  const revoking = manager.revokePlugin('runtime');
  finish();
  await expect(revoking).rejects.toThrow(AggregateError);
  await rejected;
  expect(closed).toEqual([2, 1]);
  expect(() => bound.onDispose(() => undefined)).toThrow();
  await manager.dispose();
  registry.dispose();
});
