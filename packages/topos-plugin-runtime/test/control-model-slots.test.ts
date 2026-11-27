import { expect, it } from 'vitest';
import { controlContribution } from '@topos/plugin-node-api';
import type { ToposPluginManifest } from '@topos/plugin-contract';
import { createPluginContributionRegistry, materializePluginModelBindingSlots } from '@/index.js';
it('只有活动控制贡献可认领自身清单的模型槽，不能借其他插件的声明', async () => {
  const registry = createPluginContributionRegistry();
  const owner = { id: '@fixture/control-model', version: '1.0.0', generation: 1 };
  const manifest = {
    id: owner.id,
    version: owner.version,
    protocol: { major: 1, minor: 0 },
    runtime: { entry: 'dist/plugin.js' },
    capability: {
      key: 'fixture',
      title: 'Fixture',
      description: 'Fixture',
      defaultEnabled: true,
      dependencies: [],
      requires: [],
      modelSlots: [{ key: 'fixture.owned' }],
    },
    declares: {
      tools: [],
      prompts: [],
      controls: ['fixture.call'],
      surfaces: [],
      appActions: [],
      events: [],
      interceptors: [],
      backgroundServices: [],
      providedSlots: [],
      consumedSlots: [],
    },
  } as ToposPluginManifest;
  registry.beginActivation(owner, manifest);
  registry.register(
    owner,
    'control',
    'fixture.call',
    controlContribution(['fixture.call'], async () => null, { modelSlots: ['fixture.owned'] }),
    { id: 'fixture.call' },
  );
  await registry.completeActivation(owner);
  expect([...materializePluginModelBindingSlots(registry).ownerBound]).toEqual(['fixture.owned']);
  expect([...materializePluginModelBindingSlots(registry, new Set()).ownerBound]).toEqual([]);
  const foreign = createPluginContributionRegistry();
  foreign.beginActivation(owner, manifest);
  foreign.register(
    owner,
    'control',
    'fixture.call',
    controlContribution(['fixture.call'], async () => null, { modelSlots: ['fixture.foreign'] }),
    { id: 'fixture.call' },
  );
  await foreign.completeActivation(owner);
  expect(() => materializePluginModelBindingSlots(foreign)).toThrow('PLUGIN_MODEL_SLOT_NOT_OWNED');
});
