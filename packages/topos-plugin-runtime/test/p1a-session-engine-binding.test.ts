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

const BINDING = {
  engineId: 'engine-a',
  ref: 'opaque-ref-1',
  label: '示例引擎甲',
  permission: 'ask-outside',
};

/** 绑定的归属由平台按投影来源补上：插件自报的 owner 一律被覆盖，不能冒充别家。 */
it('引擎绑定的 owner 由平台补为投影插件，插件自报的 owner 被覆盖', async () => {
  const registry = registryOf([
    ['@fixture/plugin-a', { engineBinding: { ...BINDING, owner: '@fixture/plugin-b' } }],
  ]);
  const presentation = await materializePluginSessionPresentation(registry, context);
  expect(presentation?.engineBinding).toEqual({ ...BINDING, owner: '@fixture/plugin-a' });
});

it('甲投执行者、乙投引擎绑定：两栏各归其主', async () => {
  const registry = registryOf([
    ['@fixture/plugin-a', { executor: { name: '示例执行者' } }],
    ['@fixture/plugin-b', { engineBinding: BINDING }],
  ]);
  await expect(materializePluginSessionPresentation(registry, context)).resolves.toEqual({
    executor: { name: '示例执行者' },
    engineBinding: { ...BINDING, owner: '@fixture/plugin-b' },
  });
});

it('两家都投引擎绑定时报重复所有权', async () => {
  const registry = registryOf([
    ['@fixture/plugin-a', { engineBinding: BINDING }],
    ['@fixture/plugin-b', { engineBinding: BINDING }],
  ]);
  await expect(materializePluginSessionPresentation(registry, context)).rejects.toThrow(
    /DUPLICATE_SESSION_PROJECTION/u,
  );
});

it('引擎绑定结构无效时整份投影拒收', async () => {
  const registry = registryOf([
    ['@fixture/plugin-a', { engineBinding: { ...BINDING, permission: 'everything' } }],
  ]);
  await expect(materializePluginSessionPresentation(registry, context)).rejects.toThrow(
    /INVALID_SESSION_PROJECTION/u,
  );
});

it('没有插件投引擎绑定时结果里没有这一格', async () => {
  const registry = registryOf([['@fixture/plugin-a', { title: '示例会话' }]]);
  const presentation = await materializePluginSessionPresentation(registry, context);
  expect(presentation).toEqual({ title: '示例会话' });
});
