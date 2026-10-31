import type { ToposPluginManifest } from '@topos/plugin-contract';
import { controlContribution, type ToposPluginModule } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import {
  activateCandidates,
  createPluginContributionRegistry,
  type PluginCandidate,
  type PluginContributionSink,
} from '@/index.js';
import { PLUGIN_IMPORT_CONCURRENCY, schedulePluginImports } from '@/plugin-import-schedule.js';

/*
 * 插件入口 import 的调度：同层并发、依赖方等被依赖方 import 完、激活仍按拓扑序逐个进行。
 * 全部用可控 promise 驱动，不靠计时：`settle()` 只让已排队的微任务跑完（一个宏任务 tick）。
 */

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

interface Dependency {
  readonly id: string;
  readonly required: boolean;
}

function manifestOf(id: string, dependencies: readonly Dependency[] = []): ToposPluginManifest {
  return {
    id,
    version: '1.0.0',
    protocol: { major: 1, minor: 0 },
    runtime: { entry: 'dist/plugin.js' },
    capability: {
      key: id.replace(/\W+/g, '-'),
      title: id,
      description: '验证插件入口的 import 调度。',
      defaultEnabled: true,
      dependencies: dependencies.map((one) => ({ ...one, range: '^1.0.0' })),
      requires: dependencies.filter((one) => one.required).map((one) => one.id),
      modelSlots: [],
    },
    declares: {
      tools: [],
      prompts: [],
      controls: ['status'],
      surfaces: [],
      appActions: [],
      events: [],
      interceptors: [],
      backgroundServices: [],
      providedSlots: [],
      consumedSlots: [],
    },
  };
}

interface Fixture {
  readonly candidate: PluginCandidate;
  readonly load: ReturnType<typeof vi.fn<() => Promise<ToposPluginModule>>>;
  readonly entry: Deferred<ToposPluginModule>;
  readonly activate: ReturnType<typeof vi.fn>;
  /** 让入口 import 成功并交出一个注册 `status` 控制面的模块。 */
  finish(): void;
  fail(error: Error): void;
}

function fixture(
  id: string,
  dependencies: readonly Dependency[] = [],
  log: string[] = [],
  failActivate = false,
): Fixture {
  const entry = deferred<ToposPluginModule>();
  const activate = vi.fn((registrar: Parameters<ToposPluginModule['activate']>[0]) => {
    log.push(`activate:${id}`);
    if (failActivate) {
      throw new Error(`${id} 激活失败`);
    }
    registrar.register(
      'control',
      'status',
      controlContribution(['status'], async () => id),
    );
  });
  const load = vi.fn(() => {
    log.push(`load:${id}`);
    return entry.promise;
  });
  return {
    candidate: {
      manifest: manifestOf(id, dependencies),
      source: 'bundled',
      packageRoot: `/plugins/bundled/${id}`,
      digest: `sha256-${id}`,
      load,
    },
    load,
    entry,
    activate,
    finish: () => entry.resolve({ activate }),
    fail: (error) => entry.reject(error),
  };
}

describe('插件入口 import 调度', () => {
  it('互不依赖的插件同时开始 import，不等前一个 import 完', async () => {
    const a = fixture('@fixture/a');
    const b = fixture('@fixture/b');

    const running = activateCandidates([a.candidate, b.candidate]);
    await settle();

    expect(a.load).toHaveBeenCalledTimes(1);
    expect(b.load).toHaveBeenCalledTimes(1);
    a.finish();
    b.finish();
    await running;
  });

  it('依赖方在被依赖方 import 完成之后才开始 import，不等无关插件', async () => {
    const base = fixture('@fixture/a-base');
    const slow = fixture('@fixture/b-slow');
    const consumer = fixture('@fixture/c-consumer', [{ id: '@fixture/a-base', required: true }]);

    const running = activateCandidates([consumer.candidate, slow.candidate, base.candidate]);
    await settle();
    expect(consumer.load).not.toHaveBeenCalled();

    base.finish();
    await vi.waitFor(() => expect(consumer.load).toHaveBeenCalledTimes(1));
    expect(slow.load).toHaveBeenCalledTimes(1);

    slow.finish();
    consumer.finish();
    await running;
  });

  it('可选依赖不挡 import：消费方与提供方同时 import，但仍在提供方之后激活', async () => {
    const log: string[] = [];
    const tracker = fixture('@fixture/b-tracker', [], log);
    const notes = fixture('@fixture/a-notes', [{ id: '@fixture/b-tracker', required: false }], log);

    const running = activateCandidates([notes.candidate, tracker.candidate]);
    await settle();
    expect(notes.load).toHaveBeenCalledTimes(1);
    expect(tracker.load).toHaveBeenCalledTimes(1);

    notes.finish();
    await settle();
    tracker.finish();
    await running;

    expect(log.filter((one) => one.startsWith('activate:'))).toEqual([
      'activate:@fixture/b-tracker',
      'activate:@fixture/a-notes',
    ]);
  });

  it('import 完成顺序打乱时，激活、注册表与诊断顺序仍与串行逐个加载时逐项相同', async () => {
    const ids = ['@fixture/a', '@fixture/b', '@fixture/c', '@fixture/d'];
    async function run(finishOrder: readonly number[]) {
      const log: string[] = [];
      const fixtures = ids.map((id, index) =>
        fixture(id, index === 3 ? [{ id: '@fixture/a', required: true }] : [], log),
      );
      const registry = createPluginContributionRegistry();
      const running = activateCandidates(
        fixtures.map((one) => one.candidate),
        { contributionSink: registry },
      );
      for (const index of finishOrder) {
        await settle();
        fixtures[index]?.finish();
      }
      const result = await running;
      return {
        activations: log.filter((one) => one.startsWith('activate:')),
        registry: registry.list().map((one) => `${one.plugin.id}/${one.kind}:${one.id}`),
        outcomes: result.outcomes,
      };
    }

    const inOrder = await run([0, 1, 2, 3]);
    const reversed = await run([2, 1, 0, 3]);

    expect(inOrder.activations).toEqual([
      'activate:@fixture/a',
      'activate:@fixture/b',
      'activate:@fixture/c',
      'activate:@fixture/d',
    ]);
    expect(reversed).toEqual(inOrder);
  });

  it('入口 import 失败只连累必需依赖它的插件，且后者不再 import', async () => {
    const failed: string[] = [];
    const broken = fixture('@fixture/a-broken');
    const dependent = fixture('@fixture/b-dependent', [
      { id: '@fixture/a-broken', required: true },
    ]);
    const optional = fixture('@fixture/c-optional', [{ id: '@fixture/a-broken', required: false }]);
    const healthy = fixture('@fixture/d-healthy');
    const sink: PluginContributionSink = {
      register: () => () => undefined,
      failActivation: (identity, state) => {
        failed.push(`${identity.id}:${String(state)}`);
      },
    };

    const running = activateCandidates(
      [broken.candidate, dependent.candidate, optional.candidate, healthy.candidate],
      { contributionSink: sink },
    );
    broken.fail(new Error('入口损坏'));
    optional.finish();
    healthy.finish();
    const result = await running;

    expect(dependent.load).not.toHaveBeenCalled();
    expect(failed).toEqual(['@fixture/a-broken:failed']);
    expect(result.outcomes.map((one) => [one.pluginId, one.state, one.code])).toEqual([
      ['@fixture/a-broken', 'failed', 'PLUGIN_LOAD_FAILED'],
      ['@fixture/b-dependent', 'unavailable', 'PLUGIN_DEPENDENCY_UNAVAILABLE'],
      ['@fixture/c-optional', 'active', undefined],
      ['@fixture/d-healthy', 'active', undefined],
    ]);
  });

  it('必需依赖落在依赖环里（被依赖图剔除）时，环外的依赖方不 import，与串行时一致', async () => {
    const left = fixture('@fixture/a-loop', [{ id: '@fixture/b-loop', required: true }]);
    const right = fixture('@fixture/b-loop', [{ id: '@fixture/a-loop', required: true }]);
    const consumer = fixture('@fixture/c-consumer', [{ id: '@fixture/a-loop', required: true }]);
    for (const one of [left, right, consumer]) {
      one.finish();
    }

    const result = await activateCandidates([left.candidate, right.candidate, consumer.candidate]);

    expect(consumer.load).not.toHaveBeenCalled();
    expect(left.load).not.toHaveBeenCalled();
    expect(right.load).not.toHaveBeenCalled();
    expect(result.outcomes.map((one) => [one.pluginId, one.state, one.code])).toEqual([
      ['@fixture/a-loop', 'unavailable', 'PLUGIN_DEPENDENCY_CYCLE'],
      ['@fixture/b-loop', 'unavailable', 'PLUGIN_DEPENDENCY_CYCLE'],
      ['@fixture/c-consumer', 'unavailable', 'PLUGIN_DEPENDENCY_UNAVAILABLE'],
    ]);
  });

  it.each([
    ['排在消费方前面', '@fixture/a-target'],
    ['排在消费方后面', '@fixture/z-target'],
  ])(
    '只在 requires 里的目标（%s）不挡 import，入口失败也不连累消费方，与串行时一致',
    async (_, targetId) => {
      const target = fixture(targetId);
      const consumer = fixture('@fixture/m-consumer');
      const candidate: PluginCandidate = {
        ...consumer.candidate,
        manifest: {
          ...consumer.candidate.manifest,
          capability: { ...consumer.candidate.manifest.capability, requires: [targetId] },
        },
      };

      const running = activateCandidates([candidate, target.candidate]);
      await settle();
      expect(consumer.load).toHaveBeenCalledTimes(1);
      expect(target.load).toHaveBeenCalledTimes(1);

      target.fail(new Error('入口损坏'));
      consumer.finish();
      const result = await running;
      expect(result.outcomes.find((one) => one.pluginId === '@fixture/m-consumer')?.state).toBe(
        'active',
      );
    },
  );

  it('被依赖方 activate() 失败时依赖方不激活，且管线等它在途的 import 落定后才返回', async () => {
    const base = fixture('@fixture/a-base', [], [], true);
    const consumer = fixture('@fixture/b-consumer', [{ id: '@fixture/a-base', required: true }]);

    let returned = false;
    const running = activateCandidates([base.candidate, consumer.candidate]).then((result) => {
      returned = true;
      return result;
    });
    base.finish();
    await vi.waitFor(() => expect(consumer.load).toHaveBeenCalledTimes(1));
    await settle();
    expect(returned).toBe(false);

    consumer.finish();
    const result = await running;
    expect(consumer.activate).not.toHaveBeenCalled();
    expect(result.outcomes.map((one) => [one.pluginId, one.state])).toEqual([
      ['@fixture/a-base', 'failed'],
      ['@fixture/b-consumer', 'unavailable'],
    ]);
  });

  it('同时在途的 import 不超过并发上限，空出一个才放下一个进场', async () => {
    const fixtures = ['a', 'b', 'c', 'd', 'e', 'f'].map((one) => fixture(`@fixture/${one}`));
    const inFlight = () => fixtures.filter((one) => one.load.mock.calls.length > 0).length;

    const imports = schedulePluginImports(
      fixtures.map((one) => one.candidate.manifest),
      new Map(fixtures.map((one) => [one.candidate.manifest.id, one.candidate])),
      2,
    );
    await settle();
    expect(inFlight()).toBe(2);

    fixtures[0]?.finish();
    await vi.waitFor(() => expect(inFlight()).toBe(3));
    await settle();
    expect(inFlight()).toBe(3);

    for (const one of fixtures) {
      one.finish();
    }
    await Promise.all(imports.values());
  });

  it('不指定上限时同时在途的 import 不超过缺省上限', async () => {
    const fixtures = Array.from({ length: PLUGIN_IMPORT_CONCURRENCY + 2 }, (_, index) =>
      fixture(`@fixture/p${String(index).padStart(2, '0')}`),
    );

    const running = activateCandidates(fixtures.map((one) => one.candidate));
    await settle();
    expect(fixtures.filter((one) => one.load.mock.calls.length > 0)).toHaveLength(
      PLUGIN_IMPORT_CONCURRENCY,
    );

    for (const one of fixtures) {
      one.finish();
    }
    await running;
  });
});
