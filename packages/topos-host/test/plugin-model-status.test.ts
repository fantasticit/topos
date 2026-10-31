import { expect, it } from 'vitest';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { ownerBoundModelToolExtensionContribution } from '@topos/plugin-node-api';
import { createPluginPlatformContext } from '@/plugin-platform-context.js';
import { mutateModelDoc, readModelDoc } from '@/model-doc.js';
import { writeDisabledCapabilities } from '@/capability-state.js';
import { assignModel, provisionModel, withHost } from './support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from './synthetic-plugin.js';

it('活动槽只在绑定兼容模型时可用，并随解绑和停用立即失效', async () => {
  const owner = { id: '@fixture/model-status', version: '1.0.0', generation: 1 };
  const key = 'fixture.status';
  const manifest = syntheticPluginManifest({
    id: owner.id,
    key: 'model-status',
    tools: [{ id: 'status_tool' }],
    modelSlots: [{ key, title: '测试模型', requirements: { anyOf: [{ purpose: 'chat' }] } }],
  });
  const registry = createPluginContributionRegistry();
  registry.beginActivation(owner, manifest);
  registry.register(
    owner,
    'tool',
    'status_tool',
    ownerBoundModelToolExtensionContribution(key, () => () => []),
    { id: 'status_tool' },
  );
  await registry.completeActivation(owner);
  await withHost(
    async (host) => {
      const context = createPluginPlatformContext(host);
      await provisionModel(host);
      await assignModel(host, key, 'p1');
      await expect(context.models?.isBound?.(key)).resolves.toBe(true);
      const compatible = await readModelDoc(host.process.docs);
      await mutateModelDoc(host.process.docs, () => ({
        doc: {
          ...compatible,
          profiles: compatible.profiles.map((profile) => ({
            ...profile,
            purpose: 'embedding',
            defaults: { purpose: 'embedding' },
          })),
        },
        result: undefined,
      }));
      await expect(context.models?.isBound?.(key)).resolves.toBe(false);
      await mutateModelDoc(host.process.docs, () => ({ doc: compatible, result: undefined }));
      await assignModel(host, key, null);
      await expect(context.models?.isBound?.(key)).resolves.toBe(false);
      await assignModel(host, key, 'p1');
      await writeDisabledCapabilities(host.process.docs, new Set(['model-status']));
      await expect(context.models?.isBound?.(key)).resolves.toBe(false);
      await expect(context.capabilities?.isAvailable?.('model-status')).resolves.toBe(false);
    },
    { pluginCatalog: syntheticPluginCatalog([manifest]), pluginContributions: registry },
  );
});
