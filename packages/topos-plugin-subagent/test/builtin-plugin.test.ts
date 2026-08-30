import { activateKernelPluginDefinition, createKernelPluginRegistry } from '@topos/core';
import { describe, expect, it } from 'vitest';
import { SUBAGENT_BUILTIN_PLUGIN } from '@/builtin-plugin';

describe('子代理纵向插件定义', () => {
  it('canonical owner持有投影、提示词、运行贡献，注销不留下副作用', async () => {
    const registry = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registry, SUBAGENT_BUILTIN_PLUGIN, {
      provenance: 'builtin',
    });
    expect(registry.capabilities[0]?.contribution.requires).toEqual(['work']);
    expect(registry.runtimeContexts[0]?.pluginId).toBe('@topos/plugin-subagent');
    expect(registry.promptDirectories).toHaveLength(1);
    registry.dispose();
    expect(registry.runtimeContexts).toEqual([]);
  });
});
