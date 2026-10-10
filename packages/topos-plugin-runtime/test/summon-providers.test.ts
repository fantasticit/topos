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
} from '@/index.js';

const ONE: PluginIdentity = { id: '@fixture/one', version: '1.0.0', generation: 1 };
const TWO: PluginIdentity = { id: '@fixture/two', version: '1.0.0', generation: 1 };
const CONTEXT = { workspace: {} as never };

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
