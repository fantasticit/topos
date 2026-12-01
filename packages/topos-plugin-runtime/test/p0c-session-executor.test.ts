import { expect, it } from 'vitest';
import { sessionProjectionContribution } from '@topos/plugin-node-api';
import { createPluginContributionRegistry, materializePluginSessionPresentation } from '@/index.js';

const context = {
  runtime: {} as never,
  userId: 'u1',
  extensionSlots: { consumers: () => [] },
  session: { workspaceId: 'w1', sessionId: 's1' },
};

function registryOf(entries: readonly (readonly [string, Record<string, unknown>])[]) {
  const registry = createPluginContributionRegistry();
  for (const [id, fields] of entries) {
    registry.register(
      { id, version: '1', generation: 1 },
      'session-projection',
      'test',
      sessionProjectionContribution({ project: () => fields }),
    );
  }
  return registry;
}

/** 诊断 E5 的反面：人设身份与执行者身份是两栏，各归其主，合并不再报重复所有权。 */
it('示例插件甲投身份、示例插件乙投执行者：合并成功，两个字段各归其主', async () => {
  const registry = registryOf([
    ['@fixture/plugin-a', { identity: { name: '示例身份' } }],
    ['@fixture/plugin-b', { executor: { name: '示例执行者', brand: 'seed-b' } }],
  ]);
  await expect(materializePluginSessionPresentation(registry, context)).resolves.toEqual({
    identity: { name: '示例身份' },
    executor: { name: '示例执行者', brand: 'seed-b' },
  });
});

it('乙也投身份时仍然报重复所有权', async () => {
  const registry = registryOf([
    ['@fixture/plugin-a', { identity: { name: '示例身份' } }],
    ['@fixture/plugin-b', { identity: { name: '另一身份' }, executor: { name: '示例执行者' } }],
  ]);
  await expect(materializePluginSessionPresentation(registry, context)).rejects.toThrow(
    /DUPLICATE_SESSION_PROJECTION/u,
  );
});

it('执行者结构无效时整份投影拒收', async () => {
  const registry = registryOf([['@fixture/plugin-b', { executor: { name: '', brand: 7 } }]]);
  await expect(materializePluginSessionPresentation(registry, context)).rejects.toThrow(
    /INVALID_SESSION_PROJECTION/u,
  );
});
