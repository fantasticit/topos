import { expect, it } from 'vitest';
import { createKernelPluginRegistry } from '@/composition/kernel-plugins.js';
import { createKernelPluginScopeManager } from '@/composition/plugin-scope-manager.js';
import type { PluginScopeContext } from '@/composition/plugin-contributions.js';

function closingFixture() {
  const registry = createKernelPluginRegistry();
  const process = { level: 'process', disposed: false } as PluginScopeContext;
  const workspace = { level: 'workspace', process, disposed: false } as PluginScopeContext;
  const session = { level: 'session', workspace, disposed: false } as PluginScopeContext;
  const run = { level: 'run', session, disposed: false } as PluginScopeContext;
  let enter!: () => void;
  let finish!: () => void;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const closed: string[] = [];
  for (const context of [process, workspace, session, run]) {
    registry.forPlugin('owner').addScopedService({
      key: `owner.${context.level}`,
      scope: context.level,
      create: () => context.level,
      async dispose() {
        if (context === run) {
          enter();
          await gate;
        }
        closed.push(context.level);
      },
    });
  }
  return {
    registry,
    manager: createKernelPluginScopeManager(registry),
    process,
    session,
    run,
    entered,
    finish,
    closed,
  };
}

it.each(['revoke', 'dispose', 'repeat-release', 'parent-release'] as const)(
  'run 正在关闭时 %s 等待在飞清理，父资源不会先于子资源释放',
  async (operation) => {
    const fixture = closingFixture();
    const { manager, run, process, entered, closed } = fixture;
    await manager.open(run);
    const releasing = manager.release(run);
    await entered;
    const operations = {
      revoke: () => manager.revokePlugin('owner'),
      dispose: () => manager.dispose(),
      'repeat-release': () => manager.release(run),
      'parent-release': () => manager.release(process),
    };
    const pending = operations[operation]();
    let completed = false;
    const observed = pending.then(() => {
      completed = true;
    });
    try {
      // 让本轮微任务完成；资源释放由显式 gate 控制，不靠墙钟等待制造竞态。
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(completed).toBe(false);
      expect(closed).toEqual([]);
      await expect(manager.open(run)).rejects.toThrow();
    } finally {
      fixture.finish();
      await Promise.all([releasing, observed]);
      await manager.dispose();
      fixture.registry.dispose();
    }
    expect(closed).toEqual(['run', 'session', 'workspace', 'process']);
  },
);
