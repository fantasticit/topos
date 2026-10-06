import type {
  PluginLifecycleContribution,
  PluginScopeContext,
  PluginScopeResource,
} from '@topos/plugin-node-api';
import { describe, expect, it } from 'vitest';
import { parseToposPluginManifest } from '@topos/plugin-contract';

import {
  activatePlugin,
  createPluginContributionRegistry,
  createPluginDataScopeRuntime,
  ScopeExpiredError,
} from '@/index.js';

const first = { id: '@fixture/first', version: '1.0.0', generation: 1 };
const second = { id: '@fixture/second', version: '1.0.0', generation: 1 };

function manifestOf(
  id: string,
  dependencies: readonly {
    readonly id: string;
    readonly range: string;
    readonly required: boolean;
  }[],
  lifecycleIds: readonly string[] = ['main'],
) {
  return parseToposPluginManifest(
    JSON.stringify({
      name: id,
      version: '1.0.0',
      toposPlugin: {
        protocol: '1.0',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: id,
          title: id,
          description: id,
          defaultEnabled: true,
          dependencies,
          requires: [],
          modelSlots: [],
        },
        declares: {
          tools: [],
          prompts: [],
          controls: [],
          surfaces: [],
          appActions: [],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
          lifecycles: lifecycleIds.map((lifecycleId) => ({ id: lifecycleId })),
        },
      },
    }),
  );
}

function lifecycle(
  pluginId: string,
  order: string[],
  failAt?: 'workspace',
): PluginLifecycleContribution {
  const open = <K extends 'user' | 'workspace' | 'session' | 'run'>(
    kind: K,
    context: PluginScopeContext<K>,
  ): PluginScopeResource => {
    context.scope.assertActive();
    order.push(`open:${kind}:${pluginId}`);
    if (kind === failAt) {
      throw new Error(`fail:${pluginId}`);
    }
    return {
      close: () => {
        order.push(`close:${kind}:${pluginId}`);
      },
    };
  };
  return {
    openUser: (context) => open('user', context),
    openWorkspace: (context) => open('workspace', context),
    openSession: (context) => open('session', context),
    openRun: (context) => open('run', context),
  };
}

describe('插件四层数据作用域', () => {
  it('部分打开失败仍先静默再释放，并把清理错误按相序附在打开首因之后', async () => {
    const registry = createPluginContributionRegistry();
    const events: string[] = [];
    const openingCause = new Error('open failed');
    const quiesceFailure = new Error('quiesce failed');
    const closeFailure = new Error('close failed');
    registry.beginActivation(first, manifestOf(first.id, []));
    registry.register(first, 'lifecycle', 'main', {
      openUser: () => ({
        quiesce: () => {
          events.push('quiesce');
          throw quiesceFailure;
        },
        close: () => {
          events.push('close');
          throw closeFailure;
        },
      }),
    });
    registry.completeActivation(first);
    registry.beginActivation(second, manifestOf(second.id, []));
    registry.register(second, 'lifecycle', 'main', {
      openUser: () => {
        throw openingCause;
      },
    });
    registry.completeActivation(second);

    let failure: unknown;
    try {
      await createPluginDataScopeRuntime(registry).openUser({ id: 'u', platform: {} });
    } catch (error) {
      failure = error;
    }

    expect(events).toEqual(['quiesce', 'close']);
    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).cause).toBe(openingCause);
    expect((failure as AggregateError).errors).toEqual([
      openingCause,
      quiesceFailure,
      closeFailure,
    ]);
  });

  it('按 manifest 依赖拓扑而非插件字母序打开，失败时按已打开资源逆序回滚', async () => {
    const registry = createPluginContributionRegistry();
    const order: string[] = [];
    const base = { id: '@fixture/z-base', version: '1.0.0', generation: 1 };
    const consumer = { id: '@fixture/a-consumer', version: '1.0.0', generation: 1 };
    registry.beginActivation(base, manifestOf(base.id, []));
    registry.register(base, 'lifecycle', 'main', {
      openUser: () => {
        order.push('open:base');
        return { close: () => void order.push('close:base') };
      },
    });
    registry.completeActivation(base);
    registry.beginActivation(
      consumer,
      manifestOf(consumer.id, [{ id: base.id, range: '^1.0.0', required: true }]),
    );
    registry.register(consumer, 'lifecycle', 'main', {
      openUser: () => {
        order.push('open:consumer');
        throw new Error('consumer failed');
      },
    });
    registry.completeActivation(consumer);

    await expect(
      createPluginDataScopeRuntime(registry).openUser({ id: 'u', platform: {} }),
    ).rejects.toThrow('consumer failed');
    expect(order).toEqual(['open:base', 'open:consumer', 'close:base']);
  });

  it('manifest 缺少必需依赖或形成循环时在打开任何 lifecycle 前 fail-closed', async () => {
    const registry = createPluginContributionRegistry();
    let opens = 0;
    const consumer = { id: '@fixture/consumer', version: '1.0.0', generation: 1 };
    registry.beginActivation(
      consumer,
      manifestOf(consumer.id, [{ id: '@fixture/missing', range: '^1.0.0', required: true }]),
    );
    registry.register(consumer, 'lifecycle', 'main', {
      openUser: () => {
        opens += 1;
        return { close: () => undefined };
      },
    });
    registry.completeActivation(consumer);

    await expect(
      createPluginDataScopeRuntime(registry).openUser({ id: 'u', platform: {} }),
    ).rejects.toThrow('PLUGIN_DEPENDENCY_MISSING');
    expect(opens).toBe(0);

    const cyclic = createPluginContributionRegistry();
    const left = { id: '@fixture/left', version: '1.0.0', generation: 1 };
    const right = { id: '@fixture/right', version: '1.0.0', generation: 1 };
    for (const [plugin, dependency] of [
      [left, right],
      [right, left],
    ] as const) {
      cyclic.beginActivation(
        plugin,
        manifestOf(plugin.id, [{ id: dependency.id, range: '^1.0.0', required: true }]),
      );
      cyclic.register(plugin, 'lifecycle', 'main', {
        openUser: () => {
          opens += 1;
          return { close: () => undefined };
        },
      });
      cyclic.completeActivation(plugin);
    }
    await expect(
      createPluginDataScopeRuntime(cyclic).openUser({ id: 'u', platform: {} }),
    ).rejects.toThrow('PLUGIN_DEPENDENCY_CYCLE');
    expect(opens).toBe(0);
  });
  it('逐层物化并按层级与插件逆序关闭，旧句柄在父层关闭后失效', async () => {
    const order: string[] = [];
    const registry = createPluginContributionRegistry();
    registry.register(first, 'lifecycle', 'main', lifecycle('first', order));
    registry.register(second, 'lifecycle', 'main', lifecycle('second', order));
    registry.register(first, 'provided-slot', 'fixture.scoped', {
      cardinality: 'many',
      scope: 'run',
    });
    registry.register(second, 'consumed-slot', 'fixture.scoped', { executor: true });
    const runtime = createPluginDataScopeRuntime(registry);

    const user = await runtime.openUser({ id: 'user-1', platform: {} });
    const workspace = await user.openWorkspace({ id: 'workspace-1', platform: {} });
    const session = await workspace.openSession({ id: 'session-1', platform: {} });
    const run = await session.openRun({ id: 'run-1', platform: {} });
    const stale = run.scopeOf('@fixture/first');
    const lease = run.extensionSlots.consumers('fixture.scoped')[0];

    expect(order).toEqual([
      'open:user:first',
      'open:user:second',
      'open:workspace:first',
      'open:workspace:second',
      'open:session:first',
      'open:session:second',
      'open:run:first',
      'open:run:second',
    ]);
    expect(lease?.scope).toMatchObject({ kind: 'run', plugin: second });
    expect(lease?.value()).toEqual({ executor: true });
    await run.close();
    expect(() => stale.assertActive()).toThrowError(ScopeExpiredError);
    expect(() => lease?.value()).toThrowError(ScopeExpiredError);
    await session.close();
    await workspace.close();
    await user.close();
    expect(order.slice(8)).toEqual([
      'close:run:second',
      'close:run:first',
      'close:session:second',
      'close:session:first',
      'close:workspace:second',
      'close:workspace:first',
      'close:user:second',
      'close:user:first',
    ]);
  });

  it('同层打开失败只逆序回滚已经成功的资源且不发布半成品', async () => {
    const order: string[] = [];
    const registry = createPluginContributionRegistry();
    registry.register(first, 'lifecycle', 'main', lifecycle('first', order));
    registry.register(second, 'lifecycle', 'main', lifecycle('second', order, 'workspace'));
    const runtime = createPluginDataScopeRuntime(registry);
    const user = await runtime.openUser({ id: 'user-1', platform: {} });

    await expect(user.openWorkspace({ id: 'workspace-1', platform: {} })).rejects.toThrow(
      'fail:second',
    );
    expect(order.slice(-3)).toEqual([
      'open:workspace:first',
      'open:workspace:second',
      'close:workspace:first',
    ]);
    await user.close();
  });

  it('父层不持有子对象，关闭等待独立子租约释放', async () => {
    const order: string[] = [];
    const registry = createPluginContributionRegistry();
    registry.register(first, 'lifecycle', 'main', lifecycle('first', order));
    registry.register(first, 'provided-slot', 'fixture.scoped', {
      cardinality: 'many',
      scope: 'run',
    });
    registry.register(second, 'consumed-slot', 'fixture.scoped', { executor: true });
    const user = await createPluginDataScopeRuntime(registry).openUser({ id: 'u', platform: {} });
    const workspace = await user.openWorkspace({ id: 'w', platform: {} });
    const session = await workspace.openSession({ id: 's', platform: {} });
    const run = await session.openRun({ id: 'r', platform: {} });
    const lease = run.extensionSlots.consumers('fixture.scoped')[0];

    let workspaceClosed = false;
    const closing = workspace.close().then(() => {
      workspaceClosed = true;
    });
    await Promise.resolve();
    expect(workspaceClosed).toBe(false);
    await run.close();
    await session.close();
    await closing;

    expect(order.slice(-3)).toEqual([
      'close:run:first',
      'close:session:first',
      'close:workspace:first',
    ]);
    expect(() => lease?.value()).toThrowError(ScopeExpiredError);
    await user.close();
  });

  it('generation drain 先让既有 scope 与平台代理失效，再等待 disposer 并拒绝新 scope', async () => {
    const registry = createPluginContributionRegistry();
    let release!: () => void;
    const closed = new Promise<void>((resolve) => {
      release = resolve;
    });
    let latePlatform: (() => string) | undefined;
    registry.register(first, 'lifecycle', 'main', {
      openUser(context: PluginScopeContext<'user'>) {
        const clock = context.platform.capability<{ now(): string }>('clock');
        const now = clock?.now;
        latePlatform = () => now?.() ?? 'missing';
        return { close: () => closed };
      },
    });
    const runtime = createPluginDataScopeRuntime(registry);
    const user = await runtime.openUser({
      id: 'u',
      platform: { clock: Object.freeze({ now: () => 'now' }) },
    });
    const stale = user.scopeOf(first.id);

    const draining = registry.drain(first, { deadlineMs: 100 });
    expect(() => stale.assertActive()).toThrowError(ScopeExpiredError);
    expect(() => latePlatform?.()).toThrowError(ScopeExpiredError);
    const next = await user.openWorkspace({ id: 'w', platform: {} });
    expect(() => next.scopeOf(first.id)).toThrow(/未激活/u);
    await next.close();
    release();
    await expect(draining).resolves.toMatchObject({ state: 'disabled' });
  });

  it('generation drain 先静默父级资源，再按逆层级关闭子作用域', async () => {
    const registry = createPluginContributionRegistry();
    const order: string[] = [];
    let quiesced = false;
    registry.register(first, 'lifecycle', 'main', {
      openUser: () => ({
        quiesce() {
          quiesced = true;
          order.push('quiesce:user');
        },
        close: () => void order.push('close:user'),
      }),
      openWorkspace: () => ({
        close() {
          expect(quiesced).toBe(true);
          order.push('close:workspace');
        },
      }),
      openSession: () => ({ close: () => void order.push('close:session') }),
    });
    const runtime = createPluginDataScopeRuntime(registry);
    const user = await runtime.openUser({ id: 'u', platform: {} });
    const workspace = await user.openWorkspace({ id: 'w', platform: {} });
    const session = await workspace.openSession({ id: 's', platform: {} });

    await expect(registry.drain(first)).resolves.toMatchObject({ state: 'disabled' });
    expect(order).toEqual(['quiesce:user', 'close:session', 'close:workspace', 'close:user']);

    await session.close();
    await workspace.close();
    await user.close();
  });

  it('generation drain 在等待首个 disposer 前同步失效同代所有 scope 与 slot lease', async () => {
    const registry = createPluginContributionRegistry();
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    registry.register(first, 'lifecycle', 'main', {
      openWorkspace(context: PluginScopeContext<'workspace'>) {
        const id = context.scope.assertActive().id;
        return { close: () => (id === 'w-first' ? blocked : undefined) };
      },
    });
    registry.register(first, 'provided-slot', 'fixture.scoped', {
      cardinality: 'many',
      scope: 'workspace',
    });
    registry.register(first, 'consumed-slot', 'fixture.scoped', { executor: true });
    const runtime = createPluginDataScopeRuntime(registry);
    const firstUser = await runtime.openUser({ id: 'u-first', platform: {} });
    const secondUser = await runtime.openUser({ id: 'u-second', platform: {} });
    const firstWorkspace = await firstUser.openWorkspace({ id: 'w-first', platform: {} });
    const secondWorkspace = await secondUser.openWorkspace({ id: 'w-second', platform: {} });
    const firstLease = firstWorkspace.extensionSlots.consumers('fixture.scoped')[0];
    const secondLease = secondWorkspace.extensionSlots.consumers('fixture.scoped')[0];

    const draining = registry.drain(first, { deadlineMs: 100 });
    try {
      expect(() => firstWorkspace.scopeOf(first.id).assertActive()).toThrowError(ScopeExpiredError);
      expect(() => secondWorkspace.scopeOf(first.id).assertActive()).toThrowError(
        ScopeExpiredError,
      );
      expect(() => firstLease?.value()).toThrowError(ScopeExpiredError);
      expect(() => secondLease?.value()).toThrowError(ScopeExpiredError);
    } finally {
      release();
    }
    await expect(draining).resolves.toMatchObject({ state: 'disabled' });
  });

  it('generation drain 严格等子层 disposer 完成后才开始父层', async () => {
    const registry = createPluginContributionRegistry();
    const closed: string[] = [];
    let signalRunStarted!: () => void;
    const runStarted = new Promise<void>((resolve) => {
      signalRunStarted = resolve;
    });
    let releaseRun!: () => void;
    const runBlocked = new Promise<void>((resolve) => {
      releaseRun = resolve;
    });
    const resource = (kind: string) => ({
      close() {
        closed.push(kind);
        if (kind === 'run') {
          signalRunStarted();
          return runBlocked;
        }
      },
    });
    registry.register(first, 'lifecycle', 'main', {
      openUser: () => resource('user'),
      openWorkspace: () => resource('workspace'),
      openSession: () => resource('session'),
      openRun: () => resource('run'),
    });
    const runtime = createPluginDataScopeRuntime(registry);
    const user = await runtime.openUser({ id: 'u', platform: {} });
    const workspace = await user.openWorkspace({ id: 'w', platform: {} });
    const session = await workspace.openSession({ id: 's', platform: {} });
    const run = await session.openRun({ id: 'r', platform: {} });

    const draining = registry.drain(first, { deadlineMs: 1_000 });
    await runStarted;
    try {
      expect(closed).toEqual(['run']);
    } finally {
      releaseRun();
    }
    await expect(draining).resolves.toMatchObject({ state: 'disabled' });
    expect(closed).toEqual(['run', 'session', 'workspace', 'user']);

    await run.close();
    await session.close();
    await workspace.close();
    await user.close();
  });

  it('generation drain 聚合子层失败但仍继续关闭全部父层', async () => {
    const registry = createPluginContributionRegistry();
    const closed: string[] = [];
    const resource = (kind: string, failure?: Error) => ({
      close() {
        closed.push(kind);
        if (failure !== undefined) {
          throw failure;
        }
      },
    });
    registry.register(first, 'lifecycle', 'main', {
      openUser: () => resource('user'),
      openWorkspace: () => resource('workspace'),
      openSession: () => resource('session', new Error('session close failed')),
      openRun: () => resource('run'),
    });
    const runtime = createPluginDataScopeRuntime(registry);
    const user = await runtime.openUser({ id: 'u', platform: {} });
    const workspace = await user.openWorkspace({ id: 'w', platform: {} });
    const session = await workspace.openSession({ id: 's', platform: {} });
    const run = await session.openRun({ id: 'r', platform: {} });

    const result = await registry.drain(first);

    expect(result.state).toBe('disabled-with-leaks');
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toBeInstanceOf(AggregateError);
    expect(closed).toEqual(['run', 'session', 'workspace', 'user']);

    await run.close();
    await expect(session.close()).rejects.toBeInstanceOf(AggregateError);
    await workspace.close();
    await user.close();
  });

  it('drain deadline 到期报告 disabled-with-leaks，重复关闭共享同一收场', async () => {
    const registry = createPluginContributionRegistry();
    let closeCalls = 0;
    registry.register(first, 'lifecycle', 'main', {
      openUser() {
        return {
          close: () => {
            closeCalls += 1;
            return new Promise<void>(() => {});
          },
        };
      },
    });
    const runtime = createPluginDataScopeRuntime(registry);
    const user = await runtime.openUser({ id: 'u', platform: {} });

    await expect(registry.drain(first, { deadlineMs: 0 })).resolves.toMatchObject({
      state: 'disabled-with-leaks',
    });
    expect(user.close()).toBe(user.close());
    expect(closeCalls).toBe(1);
  });

  it('factory 打开期间 generation 被 drain 时回滚已返回资源且不发布 scope', async () => {
    const registry = createPluginContributionRegistry();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let closed = 0;
    registry.register(first, 'lifecycle', 'main', {
      async openUser() {
        await gate;
        return {
          close() {
            closed += 1;
          },
        };
      },
    });
    const opening = createPluginDataScopeRuntime(registry).openUser({ id: 'u', platform: {} });

    await expect(registry.drain(first)).resolves.toMatchObject({ state: 'disabled' });
    release();
    await expect(opening).rejects.toThrow(/generation.*不再 active/u);
    expect(closed).toBe(1);
  });

  it('停用后下一 scope 不含旧 provider；新 generation 重新启用时只签发新句柄', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(first, 'provided-slot', 'fixture.scoped', {
      cardinality: 'many',
      scope: 'run',
    });
    registry.register(second, 'consumed-slot', 'fixture.scoped', { generation: 1 });
    const runtime = createPluginDataScopeRuntime(registry);
    const oldUser = await runtime.openUser({ id: 'u-old', platform: {} });

    await registry.drain(second);
    const oldWorkspace = await oldUser.openWorkspace({ id: 'w-old', platform: {} });
    expect(() => oldWorkspace.scopeOf(second.id)).toThrow(/未激活/u);

    const reenabled = { ...second, generation: 2 };
    registry.register(reenabled, 'consumed-slot', 'fixture.scoped', { generation: 2 });
    const newUser = await runtime.openUser({ id: 'u-new', platform: {} });
    const workspace = await newUser.openWorkspace({ id: 'w-new', platform: {} });
    const session = await workspace.openSession({ id: 's-new', platform: {} });
    const run = await session.openRun({ id: 'r-new', platform: {} });

    expect(run.extensionSlots.consumers('fixture.scoped')[0]?.value()).toEqual({ generation: 2 });
    expect(run.scopeOf(second.id).assertActive().plugin.generation).toBe(2);
    await run.close();
    await session.close();
    await workspace.close();
    await newUser.close();
    await oldWorkspace.close();
    await oldUser.close();
  });

  it('新 generation 重新启用时给现存层级补挂 lifecycle，不重建 scope', async () => {
    const registry = createPluginContributionRegistry();
    const opened: string[] = [];
    const closed: string[] = [];
    const generation = (value: number) => ({
      id: '@fixture/reattach',
      version: '1.0.0',
      generation: value,
    });
    const activate = async (value: number) => {
      const plugin = generation(value);
      registry.beginActivation(plugin, manifestOf(plugin.id, []));
      registry.register(plugin, 'lifecycle', 'main', {
        openUser: () => {
          opened.push(`user:${String(value)}`);
          return { close: () => void closed.push(`user:${String(value)}`) };
        },
        openWorkspace: () => {
          opened.push(`workspace:${String(value)}`);
          return { close: () => void closed.push(`workspace:${String(value)}`) };
        },
        openSession: () => {
          opened.push(`session:${String(value)}`);
          return { close: () => void closed.push(`session:${String(value)}`) };
        },
      });
      await registry.completeActivation(plugin);
      return plugin;
    };

    const firstGeneration = await activate(1);
    const runtime = createPluginDataScopeRuntime(registry);
    const user = await runtime.openUser({ id: 'u', platform: {} });
    const workspace = await user.openWorkspace({ id: 'w', platform: {} });
    const session = await workspace.openSession({ id: 's', platform: {} });

    await registry.drain(firstGeneration);
    const secondGeneration = await activate(2);

    expect(opened).toEqual([
      'user:1',
      'workspace:1',
      'session:1',
      'user:2',
      'workspace:2',
      'session:2',
    ]);
    expect(user.scopeOf(secondGeneration.id).assertActive().plugin.generation).toBe(2);
    expect(workspace.scopeOf(secondGeneration.id).assertActive().plugin.generation).toBe(2);
    expect(session.scopeOf(secondGeneration.id).assertActive().plugin.generation).toBe(2);

    await session.close();
    await workspace.close();
    await user.close();
    expect(closed.slice(-3)).toEqual(['session:2', 'workspace:2', 'user:2']);
  });

  it('readyScopeOf 等到新 generation 的 lifecycle 附加完成才发布 handle', async () => {
    const registry = createPluginContributionRegistry();
    const user = await createPluginDataScopeRuntime(registry).openUser({ id: 'u', platform: {} });
    const pluginId = '@fixture/ready-barrier';
    let entered!: () => void;
    const hookEntered = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release!: () => void;
    const hookGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const activating = activatePlugin({
      manifest: manifestOf(pluginId, []),
      generation: 1,
      contributionSink: registry,
      activate(registrar) {
        registrar.register('lifecycle', 'main', {
          async openUser() {
            entered();
            await hookGate;
            return { close() {} };
          },
        });
      },
    });
    await hookEntered;

    let published = false;
    const ready = user.readyScopeOf(pluginId).then((handle) => {
      published = true;
      return handle;
    });
    await Promise.resolve();
    expect(published).toBe(false);

    release();
    const activation = await activating;
    expect((await ready).assertActive().plugin).toEqual(activation.plugin);
    await user.close();
  });

  it('现存层级补挂失败时回滚新 generation 已打开的资源', async () => {
    const registry = createPluginContributionRegistry();
    const runtime = createPluginDataScopeRuntime(registry);
    const user = await runtime.openUser({ id: 'u', platform: {} });
    const workspace = await user.openWorkspace({ id: 'w', platform: {} });
    const session = await workspace.openSession({ id: 's', platform: {} });
    const events: string[] = [];
    const pluginId = '@fixture/rollback-reattach';

    await expect(
      activatePlugin({
        manifest: manifestOf(pluginId, []),
        generation: 1,
        contributionSink: registry,
        activate(registrar) {
          registrar.register('lifecycle', 'main', {
            openUser() {
              events.push('open:user');
              return { close: () => void events.push('close:user') };
            },
            openWorkspace() {
              events.push('open:workspace');
              return { close: () => void events.push('close:workspace') };
            },
            openSession() {
              events.push('open:session');
              throw new Error('session attach failed');
            },
          });
        },
      }),
    ).rejects.toThrow('session attach failed');

    expect(events).toEqual([
      'open:user',
      'open:workspace',
      'open:session',
      'close:workspace',
      'close:user',
    ]);
    expect(() => user.scopeOf(pluginId).assertActive()).toThrowError(ScopeExpiredError);
    expect(() => workspace.scopeOf(pluginId).assertActive()).toThrowError(ScopeExpiredError);
    expect(() => session.scopeOf(pluginId)).toThrow(/未激活/u);

    await session.close();
    await workspace.close();
    await user.close();
    expect(events).toHaveLength(5);
  });

  it('单层补挂部分失败仍先静默再释放，并保留补挂首因与清理错误顺序', async () => {
    const registry = createPluginContributionRegistry();
    const user = await createPluginDataScopeRuntime(registry).openUser({ id: 'u', platform: {} });
    const events: string[] = [];
    const attachCause = new Error('attach failed');
    const quiesceFailure = new Error('attach quiesce failed');
    const closeFailure = new Error('attach close failed');
    const pluginId = '@fixture/partial-attach';

    let failure: unknown;
    try {
      await activatePlugin({
        manifest: manifestOf(pluginId, [], ['a-prepare', 'z-fail']),
        generation: 1,
        contributionSink: registry,
        activate(registrar) {
          registrar.register('lifecycle', 'a-prepare', {
            openUser() {
              return {
                quiesce() {
                  events.push('quiesce');
                  throw quiesceFailure;
                },
                close() {
                  events.push('close');
                  throw closeFailure;
                },
              };
            },
          });
          registrar.register('lifecycle', 'z-fail', {
            openUser() {
              throw attachCause;
            },
          });
        },
      });
    } catch (error) {
      failure = error;
    }

    expect(events).toEqual(['quiesce', 'close']);
    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).cause).toBe(attachCause);
    expect((failure as AggregateError).errors).toEqual([attachCause, quiesceFailure, closeFailure]);
    expect(() => user.scopeOf(pluginId)).toThrow(/未激活/u);
    await user.close();
  });
});
