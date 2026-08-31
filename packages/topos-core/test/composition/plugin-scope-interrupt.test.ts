import { expect, it } from 'vitest';
import { createKernelPluginRegistry, createKernelPluginScopeManager } from '@/composition/index.js';

it('关闭父作用域先等待后代逆序释放，单处失败不遗留其他资源', async () => {
  const process = { level: 'process' as const, disposed: false };
  const workspace = { level: 'workspace' as const, disposed: false, process };
  const session = { level: 'session' as const, disposed: false, workspace };
  const run = { level: 'run' as const, disposed: false, session };
  const registrar = createKernelPluginRegistry();
  const closed: string[] = [];
  for (const scope of ['process', 'workspace', 'session', 'run'] as const) {
    registrar.forPlugin('fixture').addScopedService({
      key: `fixture.${scope}`,
      scope,
      create: () => scope,
      dispose: async () => {
        await Promise.resolve();
        closed.push(scope);
        if (scope === 'run') {
          throw new Error('cleanup');
        }
      },
    });
  }
  const manager = createKernelPluginScopeManager(registrar);
  const child = await manager.open(run as never);
  await expect(manager.release(workspace as never)).rejects.toThrow();
  expect(closed).toEqual(['run', 'session', 'workspace']);
  await expect(child.resolve('fixture.run')).rejects.toThrow();
  await manager.dispose();
  registrar.dispose();
  expect(closed).toEqual(['run', 'session', 'workspace', 'process']);
});

it('中止是可重复的作用域通知，不释放服务；关闭后不再接收', async () => {
  const context = { level: 'process' as const, disposed: false };
  const registrar = createKernelPluginRegistry();
  const reasons: string[] = [];
  registrar.forPlugin('fixture').addScopedService({
    key: 'fixture.state',
    scope: 'process',
    create: (_context, services) => {
      services.onInterrupt?.((reason) => reasons.push(reason));
      return { active: true };
    },
  });
  const manager = createKernelPluginScopeManager(registrar);
  const scope = await manager.open(context as never);
  manager.interrupt(context as never, 'first');
  manager.interrupt(context as never, 'second');
  expect(reasons).toEqual(['first', 'second']);
  expect(await scope.resolve('fixture.state')).toEqual({ active: true });
  await manager.release(context as never);
  manager.interrupt(context as never, 'late');
  expect(reasons).toHaveLength(2);
  await manager.dispose();
  registrar.dispose();
});
