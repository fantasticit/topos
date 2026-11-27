import { expect, it, vi } from 'vitest';
import { sessionInputContribution } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { readTaskPreferenceSnapshot } from '@/task-preferences-snapshot.js';
import { saveTaskPreferences } from '@/task-preferences.js';
import { withPreferenceHost } from '@test/preferences-fixture.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from '@test/synthetic-plugin.js';
import { openWorkspace } from '@test/support.js';

it('插件认领无需主模型，也在启动前冻结默认', async () => {
  const plugin = { id: '@fixture/preference-input', version: '0.0.1', generation: 1 };
  const registry = createPluginContributionRegistry();
  const start = vi.fn();
  registry.register(plugin, 'lifecycle', 'main', { openUser: () => ({ close() {} }) });
  registry.register(
    plugin,
    'session-input',
    'main',
    sessionInputContribution({ claim: async () => ({ kind: 'claimed', start }) }),
  );
  const catalog = syntheticPluginCatalog([
    syntheticPluginManifest({ id: plugin.id, key: 'preference-input' }),
  ]);
  await withPreferenceHost(
    async (host) => {
      await openWorkspace(host);
      await host.createSession('task-a', 'w1');
      await saveTaskPreferences(host, 0, { defaultInstructions: '保留出处' });
      await host.submit('task-a', '开始', 'read-only');
      expect(start).toHaveBeenCalledTimes(1);
      expect(
        (await readTaskPreferenceSnapshot(host, 'w1', 'task-a'))?.value.defaultInstructions,
      ).toBe('保留出处');
    },
    undefined,
    { pluginContributions: registry, pluginCatalog: catalog },
  );
});
