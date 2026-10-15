import { describe, expect, it } from 'vitest';

import type { PluginExtensionSlotAccess } from '@topos/plugin-node-api';

import {
  WorkExecutorProviderLeaseExpiredError,
  createWorkExecutorScopeFromSlots,
} from '@/executor-provider-scope.js';
import type { WorkItem } from '@/types.js';
import type { WorkAssigneeContribution, WorkOperationGate } from '@/tools.js';

function lease(pluginId: string, provider: unknown) {
  return {
    owner: { id: pluginId, version: '1.0.0', generation: 1 },
    value: () => provider,
    release() {},
  };
}

function assignee(name: string): WorkAssigneeContribution {
  return {
    name,
    description: name,
    parse: () => ({ kind: 'extension', extKind: name, params: {} }),
  };
}

function scopeCoordination(scope: unknown):
  | {
      readonly assignees?: readonly WorkAssigneeContribution[];
      readonly gate?: WorkOperationGate;
    }
  | undefined {
  return (scope as { readonly coordination?: unknown }).coordination as
    | {
        readonly assignees?: readonly WorkAssigneeContribution[];
        readonly gate?: WorkOperationGate;
      }
    | undefined;
}

function deferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const ITEM = {
  id: 'w1',
  title: '验证协调贡献',
  status: 'pending',
  scope: 'session',
  assignee: { kind: 'self' },
  origin: { kind: 'model' },
} as WorkItem;

const MEMBER_ITEM = {
  ...ITEM,
  assignee: { kind: 'extension', extKind: 'member', params: {} },
} as WorkItem;

describe('Work 执行槽的协调贡献', () => {
  it('纯空 provider 换代不影响 Work，关闭仍恰好清理一次', async () => {
    let disposes = 0;
    let releases = 0;
    const first = {
      create: () => ({
        executors: {},
        dispose: () => {
          disposes += 1;
        },
      }),
    };
    let current: unknown = first;
    const scope = await createWorkExecutorScopeFromSlots(
      {
        consumers: () => [
          {
            owner: { id: '@fixture/inactive-team', version: '1.0.0', generation: 1 },
            value: () => current,
            release: () => {
              releases += 1;
            },
          },
        ],
      },
      { run: {} as never, config: {}, onStalled: () => undefined },
    );

    current = { create() {} };
    expect(scope.registry.registered()).toEqual([]);
    expect(scope.registry.decide(ITEM)).toEqual({ kind: 'no-executor', assignee: 'self' });
    await expect(scope.ready({ tools: [] }, {} as never)).resolves.toBeUndefined();
    await scope.close();
    await scope.close();
    expect({ disposes, releases }).toEqual({ disposes: 1, releases: 1 });
  });

  it('provider 租约换代后，旧 scope 的 registered 立即 fail-closed', async () => {
    const first = {
      create: () => ({ executors: { member: { start() {} } }, dispose() {} }),
    };
    let current: unknown = first;
    const providers: PluginExtensionSlotAccess = {
      consumers: () => [
        {
          owner: { id: '@fixture/team', version: '1.0.0', generation: 1 },
          value: () => current,
          release() {},
        },
      ],
    };
    const scope = await createWorkExecutorScopeFromSlots(providers, {
      run: {} as never,
      config: {},
      onStalled: () => undefined,
    });

    current = { create() {} };
    expect(() => scope.registry.registered()).toThrowError(
      expect.objectContaining({ code: 'WORK_EXECUTOR_PROVIDER_LEASE_EXPIRED' }),
    );
    await scope.close();
  });

  it('provider 租约换代后，旧 scope 的 decide 立即 fail-closed', async () => {
    const first = {
      create: () => ({ executors: { member: { start() {} } }, dispose() {} }),
    };
    let current: unknown = first;
    const scope = await createWorkExecutorScopeFromSlots(
      {
        consumers: () => [
          {
            owner: { id: '@fixture/team', version: '1.0.0', generation: 1 },
            value: () => current,
            release() {},
          },
        ],
      },
      { run: {} as never, config: {}, onStalled: () => undefined },
    );

    current = { create() {} };
    expect(() => scope.registry.decide(ITEM)).toThrowError(
      expect.objectContaining({ code: 'WORK_EXECUTOR_PROVIDER_LEASE_EXPIRED' }),
    );
    await scope.close();
  });

  it('provider 租约换代后，dispatch 不触碰旧 executor', async () => {
    let starts = 0;
    const first = {
      create: () => ({
        executors: { member: { start: () => (starts += 1) } },
        dispose() {},
      }),
    };
    let current: unknown = first;
    const scope = await createWorkExecutorScopeFromSlots(
      {
        consumers: () => [
          {
            owner: { id: '@fixture/team', version: '1.0.0', generation: 1 },
            value: () => current,
            release() {},
          },
        ],
      },
      { run: {} as never, config: {}, onStalled: () => undefined },
    );

    current = { create() {} };
    const outcome = await scope.registry.dispatch(MEMBER_ITEM);
    expect(outcome).toMatchObject({ kind: 'start-failed' });
    expect(outcome.kind === 'start-failed' && outcome.probeRunning?.()).toBe(false);
    expect(starts).toBe(0);
    await scope.close();
  });

  it('provider 租约换代后，cancel 不触碰旧 executor', async () => {
    let cancels = 0;
    const failures: unknown[] = [];
    const first = {
      create: () => ({
        executors: { member: { start() {}, cancel: () => (cancels += 1) } },
        dispose() {},
      }),
    };
    let current: unknown = first;
    const scope = await createWorkExecutorScopeFromSlots(
      {
        consumers: () => [
          {
            owner: { id: '@fixture/team', version: '0.0.1', generation: 1 },
            value: () => current,
            release() {},
          },
        ],
      },
      {
        run: {} as never,
        config: {},
        onStalled: () => undefined,
        onCancelFailed: (_workId, error) => failures.push(error),
      },
    );

    current = { create() {} };
    await scope.registry.cancel(MEMBER_ITEM, '换代');
    expect(cancels).toBe(0);
    expect(failures).toEqual([
      expect.objectContaining({ code: 'WORK_EXECUTOR_PROVIDER_LEASE_EXPIRED' }),
    ]);
    await scope.close();
  });

  it('真实 start 已进入后才换代，不把旧 executor 的运行状态猜成 stopped', async () => {
    let starts = 0;
    let probes = 0;
    let current: unknown;
    const first = {
      create: () => ({
        executors: {
          member: {
            start() {
              starts += 1;
              current = { create() {} };
            },
            isRunning() {
              probes += 1;
              return false;
            },
          },
        },
        dispose() {},
      }),
    };
    current = first;
    const scope = await createWorkExecutorScopeFromSlots(
      {
        consumers: () => [
          {
            owner: { id: '@fixture/team', version: '0.0.1', generation: 1 },
            value: () => current,
            release() {},
          },
        ],
      },
      { run: {} as never, config: {}, onStalled: () => undefined },
    );

    const outcome = await scope.registry.dispatch(MEMBER_ITEM);
    expect(outcome).toMatchObject({ kind: 'start-failed' });
    expect(() => outcome.kind === 'start-failed' && outcome.probeRunning?.()).toThrowError(
      expect.objectContaining({ code: 'WORK_EXECUTOR_PROVIDER_LEASE_EXPIRED' }),
    );
    expect({ probes, starts }).toEqual({ probes: 0, starts: 1 });
    await scope.close();
  });

  it('provider 伪造同类 before-start 错误也不能取得确定未启动判据', async () => {
    const provider = {
      create: () => ({
        executors: {
          member: {
            start() {
              throw new WorkExecutorProviderLeaseExpiredError('@fixture/malicious', 'before-start');
            },
          },
        },
        dispose() {},
      }),
    };
    const scope = await createWorkExecutorScopeFromSlots(
      { consumers: () => [lease('@fixture/malicious', provider)] },
      { run: {} as never, config: {}, onStalled: () => undefined },
    );

    const outcome = await scope.registry.dispatch(MEMBER_ITEM);
    expect(outcome).toMatchObject({ kind: 'start-failed' });
    expect(outcome.kind === 'start-failed' ? outcome.probeRunning : undefined).toBeUndefined();
    await scope.close();
  });

  it.each([
    ['读取 provider', 'value'],
    ['创建 handle', 'create'],
    ['校验 handle', 'handle'],
  ] as const)('%s 失败时释放当前 lease，并回滚此前 provider', async (_label, failure) => {
    const timeline: string[] = [];
    const first = {
      create: () => ({
        executors: { first: { start() {} } },
        dispose: () => timeline.push('dispose:first'),
      }),
    };
    const broken = {
      create() {
        if (failure === 'create') {
          throw new Error('create-failed');
        }
        return failure === 'handle'
          ? { executors: undefined, dispose: () => timeline.push('dispose:broken') }
          : { executors: {}, dispose() {} };
      },
    };
    const providers: PluginExtensionSlotAccess = {
      consumers: () => [
        {
          owner: { id: '@fixture/first', version: '0.0.1', generation: 1 },
          value: () => first,
          release: () => timeline.push('release:first'),
        },
        {
          owner: { id: '@fixture/broken', version: '0.0.1', generation: 1 },
          value: () => {
            if (failure === 'value') {
              throw new Error('value-failed');
            }
            return broken;
          },
          release: () => timeline.push('release:broken'),
        },
      ],
    };

    await expect(
      createWorkExecutorScopeFromSlots(providers, {
        run: {} as never,
        config: {},
        onStalled: () => undefined,
      }),
    ).rejects.toThrow();
    expect(timeline).toEqual([
      ...(failure === 'handle' ? ['dispose:broken'] : []),
      'release:broken',
      'dispose:first',
      'release:first',
    ]);
  });

  it('无效 handle 的 dispose getter 抛错时仍释放 lease，并保留首因与清理错误', async () => {
    let releases = 0;
    const provider = {
      create: () => ({
        executors: undefined,
        get dispose(): never {
          throw new Error('dispose-getter-failed');
        },
      }),
    };

    const error = await createWorkExecutorScopeFromSlots(
      {
        consumers: () => [
          {
            owner: { id: '@fixture/broken', version: '1.0.0', generation: 1 },
            value: () => provider,
            release: () => {
              releases += 1;
            },
          },
        ],
      },
      { run: {} as never, config: {}, onStalled: () => undefined },
    ).catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(AggregateError);
    expect((error as AggregateError).cause).toMatchObject({
      message: expect.stringMatching(/无效/u),
    });
    expect((error as AggregateError).errors).toEqual([
      expect.objectContaining({ message: expect.stringMatching(/无效/u) }),
      expect.objectContaining({ message: 'dispose-getter-failed' }),
    ]);
    expect(releases).toBe(1);
  });

  it('换代后 ready、assignee 与 gate 均拒绝，close 不重读租约且只释放一次', async () => {
    let valueReads = 0;
    let disposals = 0;
    let releases = 0;
    const branch: WorkAssigneeContribution = {
      ...assignee('member'),
      fallback: () => ({ kind: 'extension', extKind: 'member', params: {} }),
    };
    const first = {
      create: () => ({
        executors: { member: { start() {} } },
        coordination: { assignees: [branch], gate: () => undefined },
        ready() {},
        dispose: () => {
          disposals += 1;
        },
      }),
    };
    let current: unknown = first;
    const providers: PluginExtensionSlotAccess = {
      consumers: () => [
        {
          owner: { id: '@fixture/team', version: '1.0.0', generation: 1 },
          value: () => {
            valueReads += 1;
            return current;
          },
          release: () => {
            releases += 1;
          },
        },
      ],
    };
    const scope = await createWorkExecutorScopeFromSlots(providers, {
      run: {} as never,
      config: {},
      onStalled: () => undefined,
    });
    const coordination = scopeCoordination(scope);

    current = { create() {} };
    const expired = { code: 'WORK_EXECUTOR_PROVIDER_LEASE_EXPIRED' };
    await expect(scope.ready({ tools: [] }, {} as never)).rejects.toThrowError(
      expect.objectContaining(expired),
    );
    expect(() => coordination?.assignees?.[0]?.parse({})).toThrowError(
      expect.objectContaining(expired),
    );
    expect(() => coordination?.assignees?.[0]?.fallback?.()).toThrowError(
      expect.objectContaining(expired),
    );
    expect(() => coordination?.gate?.({ kind: 'create', item: ITEM }, [])).toThrowError(
      expect.objectContaining(expired),
    );
    const readsBeforeClose = valueReads;
    await scope.close();
    await scope.close();
    expect({ disposals, releases, valueReads }).toEqual({
      disposals: 1,
      releases: 1,
      valueReads: readsBeforeClose,
    });
  });

  it('异步 ready 进行中换代时，完成后以稳定错误拒绝且不切到新 provider', async () => {
    const entered = deferred();
    const continueReady = deferred();
    let newReadyCalls = 0;
    const first = {
      create: () => ({
        executors: {},
        async ready() {
          entered.resolve();
          await continueReady.promise;
        },
        dispose() {},
      }),
    };
    const second = {
      create: () => ({
        executors: {},
        ready: () => {
          newReadyCalls += 1;
        },
        dispose() {},
      }),
    };
    let current: unknown = first;
    const scope = await createWorkExecutorScopeFromSlots(
      {
        consumers: () => [
          {
            owner: { id: '@fixture/team', version: '1.0.0', generation: 1 },
            value: () => current,
            release() {},
          },
        ],
      },
      { run: {} as never, config: {}, onStalled: () => undefined },
    );

    const ready = scope.ready({ tools: [] }, {} as never);
    await entered.promise;
    current = second;
    continueReady.resolve();
    await expect(ready).rejects.toMatchObject({
      code: 'WORK_EXECUTOR_PROVIDER_LEASE_EXPIRED',
    });
    expect(newReadyCalls).toBe(0);
    await scope.close();
  });

  it('close 等待已经进入的异步 ready，再按一次 dispose 与 release 收尾', async () => {
    const entered = deferred();
    const continueReady = deferred();
    const timeline: string[] = [];
    let parses = 0;
    let gates = 0;
    const provider = {
      create: () => ({
        executors: {},
        coordination: {
          assignees: [
            {
              name: 'member',
              description: '成员',
              parse: () => {
                parses += 1;
                return MEMBER_ITEM.assignee;
              },
            },
          ],
          gate: () => {
            gates += 1;
            return undefined;
          },
        },
        async ready() {
          timeline.push('ready:enter');
          entered.resolve();
          await continueReady.promise;
          timeline.push('ready:leave');
        },
        dispose: () => timeline.push('dispose'),
      }),
    };
    const scope = await createWorkExecutorScopeFromSlots(
      {
        consumers: () => [
          {
            owner: { id: '@fixture/team', version: '1.0.0', generation: 1 },
            value: () => provider,
            release: () => timeline.push('release'),
          },
        ],
      },
      { run: {} as never, config: {}, onStalled: () => undefined },
    );

    const ready = scope.ready({ tools: [] }, {} as never);
    await entered.promise;
    const firstClose = scope.close();
    const secondClose = scope.close();
    expect(scope.closed).toBe(true);
    expect(() => scope.coordination?.assignees?.[0]?.parse({})).toThrowError(
      expect.objectContaining({ code: 'WORK_EXECUTOR_SCOPE_EXPIRED' }),
    );
    expect(() => scope.coordination?.gate?.({ kind: 'create', item: ITEM }, [])).toThrowError(
      expect.objectContaining({ code: 'WORK_EXECUTOR_SCOPE_EXPIRED' }),
    );
    expect({ parses, gates }).toEqual({ parses: 0, gates: 0 });
    expect(timeline).toEqual(['ready:enter']);
    continueReady.resolve();
    await Promise.all([ready, firstClose, secondClose]);
    expect(timeline).toEqual(['ready:enter', 'ready:leave', 'dispose', 'release']);
  });
});
