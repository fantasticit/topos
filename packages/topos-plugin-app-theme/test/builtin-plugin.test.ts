import { activateKernelPluginDefinition, createKernelPluginRegistry } from '@topos/core';
import { describe, expect, it } from 'vitest';
import { APP_THEME_BUILTIN_PLUGIN } from '@/builtin-plugin';

describe('外观插件纵向定义', () => {
  it('工具能力与运行配置由canonical owner贡献，且没有重复提示词', async () => {
    const registry = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registry, APP_THEME_BUILTIN_PLUGIN, {
      provenance: 'builtin',
    });
    expect(registry.capabilities.map((entry) => [entry.pluginId, entry.contribution.id])).toEqual([
      ['@topos/plugin-app-theme', 'app-theme'],
    ]);
    expect(registry.runtimeContexts).toHaveLength(1);
    expect(registry.capabilities[0]?.contribution.envKey).toBe('TOPOS_DESKTOP_THEME');
    expect(registry.promptDirectories).toEqual([]);
    expect(registry.controlMethods.map((entry) => entry.contribution.name)).toEqual([
      'skin-list',
      'skin-save',
      'skin-remove',
      'appearance-read',
      'appearance-write',
    ]);
    registry.dispose();
    expect(registry.runtimeContexts).toEqual([]);
  });
});
