import { describe, expect, it } from 'vitest';

import type { PluginExtensionSlotAccess } from '@topos/plugin-node-api';

import { createWorkExecutorScopeFromSlots } from '@/executor-provider-scope.js';
import type { WorkAssigneeContribution, WorkOperationGate } from '@/tools.js';
import type { WorkItem } from '@/types.js';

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

describe('Work 执行槽协调贡献形状', () => {
  it('按槽顺序聚合 assignee，并在首个 gate 拒绝时停止', async () => {
    const timeline: string[] = [];
    const providers: PluginExtensionSlotAccess = {
      consumers: () => [
        lease('@fixture/first', {
          create: () => ({
            executors: { alpha: { start() {} } },
            coordination: {
              assignees: [assignee('alpha')],
              gate: () => {
                timeline.push('first');
                return undefined;
              },
            },
            dispose() {},
          }),
        }),
        lease('@fixture/second', {
          create: () => ({
            executors: { beta: { start() {} } },
            coordination: {
              assignees: [assignee('beta')],
              gate: () => {
                timeline.push('second');
                return { code: 'SECOND_DENIED', message: '拒绝' };
              },
            },
            dispose() {},
          }),
        }),
        lease('@fixture/third', {
          create: () => ({
            executors: { gamma: { start() {} } },
            coordination: {
              assignees: [assignee('gamma')],
              gate: () => {
                timeline.push('third');
                return { code: 'THIRD_DENIED', message: '拒绝' };
              },
            },
            dispose() {},
          }),
        }),
      ],
    };
    const scope = await createWorkExecutorScopeFromSlots(providers, {
      run: {} as never,
      config: {},
      onStalled: () => undefined,
    });

    const coordination = scopeCoordination(scope);
    expect(coordination?.assignees?.map((one) => one.name)).toEqual(['alpha', 'beta', 'gamma']);
    expect(coordination?.gate?.({ kind: 'create', item: ITEM }, [])).toEqual({
      code: 'SECOND_DENIED',
      message: '拒绝',
    });
    expect(timeline).toEqual(['first', 'second']);
    await scope.close();
  });

  it('拒绝 provider 在同一执行体上贡献重名 assignee，并回收已创建资源', async () => {
    const timeline: string[] = [];
    const provider = {
      create: () => ({
        executors: { member: { start() {} } },
        coordination: { assignees: [assignee('member'), assignee('member')] },
        dispose: () => timeline.push('dispose'),
      }),
    };
    const providers: PluginExtensionSlotAccess = {
      consumers: () => [
        {
          owner: { id: '@fixture/team', version: '1.0.0', generation: 1 },
          value: () => provider,
          release: () => timeline.push('release'),
        },
      ],
    };

    await expect(
      createWorkExecutorScopeFromSlots(providers, {
        run: {} as never,
        config: {},
        onStalled: () => undefined,
      }),
    ).rejects.toMatchObject({ code: 'WORK_EXECUTOR_COORDINATION_INVALID' });
    expect(timeline).toEqual(['dispose', 'release']);
  });

  it('拒绝不同 provider 贡献同名 assignee，并逆序回收全部资源', async () => {
    const timeline: string[] = [];
    const providers: PluginExtensionSlotAccess = {
      consumers: () =>
        ['first', 'second'].map((name) => {
          const provider = {
            create: () => ({
              executors: {},
              coordination: { assignees: [assignee('member')] },
              dispose: () => timeline.push(`dispose:${name}`),
            }),
          };
          return {
            owner: { id: `@fixture/${name}`, version: '1.0.0', generation: 1 },
            value: () => provider,
            release: () => timeline.push(`release:${name}`),
          };
        }),
    };

    await expect(
      createWorkExecutorScopeFromSlots(providers, {
        run: {} as never,
        config: {},
        onStalled: () => undefined,
      }),
    ).rejects.toMatchObject({ code: 'WORK_EXECUTOR_COORDINATION_INVALID' });
    expect(timeline).toEqual([
      'dispose:second',
      'release:second',
      'dispose:first',
      'release:first',
    ]);
  });

  it('接受仅贡献 gate 的 provider，不要求伪造同名 executor', async () => {
    const scope = await createWorkExecutorScopeFromSlots(
      {
        consumers: () => [
          lease('@fixture/gate', {
            create: () => ({
              executors: {},
              coordination: {
                assignees: [],
                gate: () => ({ code: 'DENIED', message: '拒绝' }),
              },
              dispose() {},
            }),
          }),
        ],
      },
      { run: {} as never, config: {}, onStalled: () => undefined },
    );

    expect(scope.registry.registered()).toEqual([]);
    expect(scopeCoordination(scope)?.gate?.({ kind: 'create', item: ITEM }, [])).toEqual({
      code: 'DENIED',
      message: '拒绝',
    });
    await scope.close();
  });

  it.each([null, 1])('拒绝非法 coordination 形状 %j，并结构化回收资源', async (coordination) => {
    const timeline: string[] = [];
    const provider = {
      create: () => ({
        executors: { member: { start() {} } },
        coordination,
        dispose: () => timeline.push('dispose'),
      }),
    };

    await expect(
      createWorkExecutorScopeFromSlots(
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
      ),
    ).rejects.toMatchObject({ code: 'WORK_EXECUTOR_COORDINATION_INVALID' });
    expect(timeline).toEqual(['dispose', 'release']);
  });

  it.each([null, 1])('拒绝非法 ready 形状 %j，并在创建期回收租约', async (ready) => {
    const timeline: string[] = [];
    const provider = {
      create: () => ({
        executors: {},
        ready,
        dispose: () => timeline.push('dispose'),
      }),
    };

    await expect(
      createWorkExecutorScopeFromSlots(
        {
          consumers: () => [
            {
              owner: { id: '@fixture/invalid-ready', version: '1.0.0', generation: 1 },
              value: () => provider,
              release: () => timeline.push('release'),
            },
          ],
        },
        { run: {} as never, config: {}, onStalled: () => undefined },
      ),
    ).rejects.toThrow('创建了无效的工作项执行体句柄');
    expect(timeline).toEqual(['dispose', 'release']);
  });

  it.each([null, 1])('拒绝非法 cancel 形状 %j，并在创建期回收租约', async (cancel) => {
    const timeline: string[] = [];
    const provider = {
      create: () => ({
        executors: { member: { start() {}, cancel } },
        dispose: () => timeline.push('dispose'),
      }),
    };

    await expect(
      createWorkExecutorScopeFromSlots(
        {
          consumers: () => [
            {
              owner: { id: '@fixture/invalid-cancel', version: '1.0.0', generation: 1 },
              value: () => provider,
              release: () => timeline.push('release'),
            },
          ],
        },
        { run: {} as never, config: {}, onStalled: () => undefined },
      ),
    ).rejects.toThrow('创建了无效执行体');
    expect(timeline).toEqual(['dispose', 'release']);
  });

  it.each([
    { name: '', description: '成员', parse: () => MEMBER_ITEM.assignee },
    { name: 'member', description: 1, parse: () => MEMBER_ITEM.assignee },
    { name: 'member', description: '成员', parse: 1 },
    { name: 'member', description: '成员', parse: () => MEMBER_ITEM.assignee, fallback: 1 },
    {
      name: 'member',
      description: '成员',
      parse: () => MEMBER_ITEM.assignee,
      properties: [],
    },
  ])('拒绝非法 assignee 形状 %#，并结构化回收资源', async (invalidAssignee) => {
    const timeline: string[] = [];
    const provider = {
      create: () => ({
        executors: { member: { start() {} } },
        coordination: { assignees: [invalidAssignee] },
        dispose: () => timeline.push('dispose'),
      }),
    };

    await expect(
      createWorkExecutorScopeFromSlots(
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
      ),
    ).rejects.toMatchObject({ code: 'WORK_EXECUTOR_COORDINATION_INVALID' });
    expect(timeline).toEqual(['dispose', 'release']);
  });
});
