import { describe, expect, it } from 'vitest';
import { createKernelPluginRegistry } from '@/composition/kernel-plugins';
import { activateKernelPluginDefinitions } from '@/composition/plugin-activation-batch';
import type { KernelPluginDefinition, PluginCapability } from '@/composition/plugin-contributions';
import type { KernelPluginRegistry } from '@/composition/kernel-plugins';

function definition(
  capability: PluginCapability,
  fail = false,
): KernelPluginDefinition<KernelPluginRegistry> {
  return {
    manifest: {
      id: capability.id,
      version: '1',
      entry: 'index.js',
      registers: {
        tools: [],
        events: [],
        interceptors: [],
        experts: [],
        ui: [],
        prompts: [],
        commands: [],
        capabilities: [capability.id],
      },
    },
    activate(registry) {
      registry.addCapability(capability);
      if (fail) {
        throw new Error('broken');
      }
    },
  };
}
describe('插件批量激活故障隔离', () => {
  it('单插件失败不阻断无依赖插件，反向排列的传递依赖也全部停用', async () => {
    const registry = createKernelPluginRegistry();
    const failures: string[] = [];
    const active = await activateKernelPluginDefinitions(
      registry,
      [
        definition({ id: 'leaf', requires: ['dependent'] }),
        definition({ id: 'dependent', requires: ['broken'] }),
        definition({ id: 'broken', requires: [] }, true),
        definition({ id: 'healthy', requires: [] }),
      ],
      { provenance: 'builtin', onFailure: (failure) => failures.push(failure.pluginId) },
    );
    expect(active).toEqual(['healthy']);
    expect(registry.capabilities.map((one) => one.contribution.id)).toEqual(['healthy']);
    expect(new Set(failures)).toEqual(new Set(['broken', 'dependent', 'leaf']));
  });
});
