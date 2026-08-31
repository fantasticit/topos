import { activateKernelPluginDefinition, createKernelPluginRegistry } from '@topos/core';
import { describe, expect, it } from 'vitest';
import { WORKFLOW_BUILTIN_PLUGIN } from '@/node/builtin-plugin';

describe('流程插件纵向定义', () => {
  it('由canonical owner声明工作项依赖、工具、提示词与运行贡献，卸载全部摘除', async () => {
    const registry = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registry, WORKFLOW_BUILTIN_PLUGIN, {
      provenance: 'builtin',
    });
    expect(registry.capabilities.map((one) => [one.pluginId, one.contribution.requires])).toEqual([
      ['@topos/plugin-workflow', ['work']],
    ]);
    expect(registry.runtimeContexts).toHaveLength(1);
    expect(registry.promptDirectories).toHaveLength(1);
    registry.dispose();
    expect(registry.runtimeContexts).toEqual([]);
    expect(registry.promptDirectories).toEqual([]);
  });
});
