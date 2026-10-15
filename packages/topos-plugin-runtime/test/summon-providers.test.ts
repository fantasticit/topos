/**
 * 召唤目录贡献（G4，硬切 C6-3）的平台判定：并目录、只问指名的提供方、提供方不在运行即
 * 召唤不了、条目形状与 `provider` 由平台把关。
 */
import { summonProviderContribution, type PluginIdentity } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import {
  createPluginContributionRegistry,
  InvalidSummonListingError,
  listPluginSummonables,
  pluginPackageGroupsAvailable,
  removePluginSummonable,
  resolvePluginSummon,
  SummonTransitionCommitError,
  transitionPluginSummon,
} from '@/index.js';

const ONE: PluginIdentity = { id: '@fixture/one', version: '1.0.0', generation: 1 };
const TWO: PluginIdentity = { id: '@fixture/two', version: '1.0.0', generation: 1 };
const CONTEXT = { workspace: {} as never };
const SLOTS = { consumers: () => [] };
const CHANGE = { workspace: {} as never, sessionId: 's1', slots: SLOTS };

function registryWith(
  ...entries: readonly [PluginIdentity, Parameters<typeof summonProviderContribution>[0]][]
) {
  const registry = createPluginContributionRegistry();
  for (const [plugin, contribution] of entries) {
    registry.register(plugin, 'summon-provider', 'main', summonProviderContribution(contribution));
  }
  return registry;
}

const listing = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  shape: 'agent' as const,
  lead: id,
  ...extra,
});

describe('召唤目录', () => {
  it('各家条目并进同一份目录，provider 由平台填写，插件自报的一律覆盖', async () => {
    const registry = registryWith(
      [
        ONE,
        {
          list: () => [listing('a', { provider: '@fixture/two', note: 'x' })],
          resolve: () => ({}),
        },
      ],
      [TWO, { list: () => [listing('b')], resolve: () => ({}) }],
    );

    const all = await listPluginSummonables(registry, CONTEXT);

    expect(all.map((one) => [one.provider, one.id, one.note])).toEqual([
      ['@fixture/one', 'a', 'x'],
      ['@fixture/two', 'b', undefined],
    ]);
  });

  it('启用集合之外的提供方不列、不解释，引用它即「不可用」', async () => {
    const resolve = vi.fn(() => ({}));
    const registry = registryWith([ONE, { list: () => [listing('a')], resolve }]);
    const enabled = new Set<string>();

    expect(await listPluginSummonables(registry, CONTEXT, enabled)).toEqual([]);
    expect(
      await resolvePluginSummon(registry, { provider: ONE.id, id: 'a' }, CONTEXT, enabled),
    ).toEqual({ status: 'unavailable' });
    expect(resolve).not.toHaveBeenCalled();
  });

  it('只问引用指名的那一个提供方；它答不出即「不存在」', async () => {
    const asked: string[] = [];
    const registry = registryWith(
      [ONE, { list: () => [], resolve: (_c, id) => (asked.push(`one:${id}`), undefined) }],
      [
        TWO,
        { list: () => [], resolve: (_c, id) => (asked.push(`two:${id}`), { persona: undefined }) },
      ],
    );

    expect(await resolvePluginSummon(registry, { provider: ONE.id, id: 'x' }, CONTEXT)).toEqual({
      status: 'not-found',
    });
    expect(
      (await resolvePluginSummon(registry, { provider: TWO.id, id: 'y' }, CONTEXT)).status,
    ).toBe('resolved');
    expect(asked).toEqual(['one:x', 'two:y']);
  });

  it('平台自己的来源（专家包）不归任何插件：插件 id 恰好同名也问不到', async () => {
    const registry = registryWith([ONE, { list: () => [], resolve: () => ({}) }]);

    expect(
      await resolvePluginSummon(registry, { provider: 'expert-package', id: 'p' }, CONTEXT),
    ).toEqual({ status: 'unavailable' });
  });

  it.each([
    ['缺标识', { shape: 'agent', lead: '' }],
    ['形状不在闭集', { id: 'a', shape: 'crowd', lead: 'a' }],
    ['缺说话的那一位', { id: 'a', shape: 'agent' }],
  ])('条目%s：整份目录拒收并说出是哪个插件', async (_label, raw) => {
    const registry = registryWith([ONE, { list: () => [raw as never], resolve: () => ({}) }]);

    await expect(listPluginSummonables(registry, CONTEXT)).rejects.toThrow(
      InvalidSummonListingError,
    );
  });

  it('同一目录里标识重复即拒收', async () => {
    const registry = registryWith([
      ONE,
      { list: () => [listing('a'), listing('a')], resolve: () => ({}) },
    ]);

    await expect(listPluginSummonables(registry, CONTEXT)).rejects.toThrow('@fixture/one');
  });

  it('删除只交给引用的提供方；不支持删除或不在运行即不可删', async () => {
    const remove = vi.fn(() => true);
    const registry = registryWith(
      [ONE, { list: () => [], resolve: () => ({}), remove }],
      [TWO, { list: () => [], resolve: () => ({}) }],
    );

    expect(await removePluginSummonable(registry, { provider: ONE.id, id: 'a' }, CONTEXT)).toBe(
      true,
    );
    expect(await removePluginSummonable(registry, { provider: TWO.id, id: 'a' }, CONTEXT)).toBe(
      false,
    );
    expect(
      await removePluginSummonable(registry, { provider: ONE.id, id: 'a' }, CONTEXT, new Set()),
    ).toBe(false);
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('带名单的专家包要有在运行的提供方声明 packageGroups', () => {
    const registry = registryWith(
      [ONE, { list: () => [], resolve: () => ({}) }],
      [TWO, { list: () => [], resolve: () => ({}), packageGroups: true }],
    );

    expect(pluginPackageGroupsAvailable(registry)).toBe(true);
    expect(pluginPackageGroupsAvailable(registry, new Set([ONE.id]))).toBe(false);
  });
});

describe('召唤改选的接管', () => {
  it('改选前后涉及的提供方各问一次：前一位的提供方先收回、后一位的提供方再接管，落定恰好一次', async () => {
    const order: string[] = [];
    const registry = registryWith(
      [
        ONE,
        {
          list: () => [],
          resolve: () => ({}),
          async transition(context) {
            order.push(`one:${String(context.previous)}>${String(context.next)}`);
            await context.commit();
            order.push('one:done');
          },
        },
      ],
      [
        TWO,
        {
          list: () => [],
          resolve: () => ({}),
          async transition(context) {
            order.push(`two:${String(context.previous)}>${String(context.next)}`);
            await context.commit();
          },
        },
      ],
    );
    const commit = vi.fn(async () => {
      order.push('commit');
    });

    await transitionPluginSummon(
      registry,
      { ...CHANGE, previous: { provider: ONE.id, id: 'a' }, next: { provider: TWO.id, id: 'b' } },
      commit,
    );

    expect(order).toEqual(['one:a>undefined', 'two:undefined>b', 'commit', 'one:done']);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it('同一提供方的改选只问一次，前后两位都交给它', async () => {
    const seen: [string | undefined, string | undefined][] = [];
    const registry = registryWith([
      ONE,
      {
        list: () => [],
        resolve: () => ({}),
        async transition(context) {
          seen.push([context.previous, context.next]);
          await context.commit();
        },
      },
    ]);

    await transitionPluginSummon(
      registry,
      { ...CHANGE, previous: { provider: ONE.id, id: 'a' }, next: { provider: ONE.id, id: 'b' } },
      async () => undefined,
    );

    expect(seen).toEqual([['a', 'b']]);
  });

  it('不在运行的提供方、专家包与不实现接管的提供方都不问，平台直接落定', async () => {
    const transition = vi.fn(async (context: { commit(): Promise<void> }) => context.commit());
    const registry = registryWith(
      [ONE, { list: () => [], resolve: () => ({}), transition }],
      [TWO, { list: () => [], resolve: () => ({}) }],
    );
    const commit = vi.fn(async () => undefined);

    await transitionPluginSummon(
      registry,
      { ...CHANGE, previous: { provider: ONE.id, id: 'a' }, next: { provider: TWO.id, id: 'b' } },
      commit,
      new Set([TWO.id]),
    );
    await transitionPluginSummon(
      registry,
      { ...CHANGE, next: { provider: 'expert-package', id: ONE.id } },
      commit,
    );

    expect(transition).not.toHaveBeenCalled();
    expect(commit).toHaveBeenCalledTimes(2);
  });

  it('提供方不落定或落定两次即这次改选失败', async () => {
    const lazy = registryWith([
      ONE,
      { list: () => [], resolve: () => ({}), transition: async () => undefined },
    ]);
    const twice = registryWith([
      ONE,
      {
        list: () => [],
        resolve: () => ({}),
        async transition(context) {
          await context.commit();
          await context.commit();
        },
      },
    ]);
    const commit = vi.fn(async () => undefined);
    const next = { provider: ONE.id, id: 'a' };

    await expect(transitionPluginSummon(lazy, { ...CHANGE, next }, commit)).rejects.toBeInstanceOf(
      SummonTransitionCommitError,
    );
    await expect(transitionPluginSummon(twice, { ...CHANGE, next }, commit)).rejects.toBeInstanceOf(
      SummonTransitionCommitError,
    );
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it('提供方拒绝即原样上抛，平台不落定', async () => {
    const refusal = new Error('拒绝');
    const registry = registryWith([
      ONE,
      {
        list: () => [],
        resolve: () => ({}),
        transition: async () => {
          throw refusal;
        },
      },
    ]);
    const commit = vi.fn(async () => undefined);

    await expect(
      transitionPluginSummon(registry, { ...CHANGE, next: { provider: ONE.id, id: 'a' } }, commit),
    ).rejects.toBe(refusal);
    expect(commit).not.toHaveBeenCalled();
  });
});

describe('召唤改选：代管方登记', () => {
  const DELEGATE: PluginIdentity = { id: '@fixture/delegate', version: '1.0.0', generation: 1 };

  function withDelegate(release: boolean) {
    const registry = registryWith(
      [
        ONE,
        {
          list: () => [],
          resolve: () => ({}),
          async transition(context) {
            await context.commit(
              context.next === undefined ? undefined : { delegates: [DELEGATE.id] },
            );
          },
        },
      ],
      [
        TWO,
        {
          list: () => [],
          resolve: () => ({}),
          async transition(context) {
            // 前一位的提供方说不出后一位由谁代管：它交的不算。
            await context.commit({ delegates: [DELEGATE.id] });
          },
        },
      ],
    );
    registry.register(DELEGATE, 'session-input', 'main', {
      claim: async () => ({ kind: 'unclaimed' }),
      ...(release ? { release: async () => undefined } : {}),
    });
    return registry;
  }

  it('改选后那一位的提供方交的代管方原样交给平台落定', async () => {
    const commit = vi.fn(async () => undefined);

    await transitionPluginSummon(
      withDelegate(true),
      { ...CHANGE, previous: { provider: TWO.id, id: 'a' }, next: { provider: ONE.id, id: 'b' } },
      commit,
    );

    expect(commit).toHaveBeenCalledWith({ delegates: [DELEGATE.id] });
  });

  it('前一位的提供方交的代管方不算；取消召唤没有代管方', async () => {
    const commit = vi.fn(async () => undefined);
    const registry = withDelegate(true);

    await transitionPluginSummon(
      registry,
      {
        ...CHANGE,
        previous: { provider: TWO.id, id: 'a' },
        next: { provider: 'expert-package', id: 'x' },
      },
      commit,
    );
    await transitionPluginSummon(
      registry,
      { ...CHANGE, previous: { provider: ONE.id, id: 'a' } },
      commit,
    );

    expect(commit.mock.calls).toEqual([[{ delegates: [] }], [{ delegates: [] }]]);
  });

  it('代管方不在运行或收回不了即这次改选失败，平台不落定', async () => {
    const commit = vi.fn(async () => undefined);
    const next = { provider: ONE.id, id: 'b' };

    await expect(
      transitionPluginSummon(withDelegate(false), { ...CHANGE, next }, commit),
    ).rejects.toBeInstanceOf(SummonTransitionCommitError);
    await expect(
      transitionPluginSummon(withDelegate(true), { ...CHANGE, next }, commit, new Set([ONE.id])),
    ).rejects.toBeInstanceOf(SummonTransitionCommitError);
    expect(commit).not.toHaveBeenCalled();
  });
});
