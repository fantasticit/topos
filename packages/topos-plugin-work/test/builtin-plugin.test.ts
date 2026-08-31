import { activateKernelPluginDefinition, createKernelPluginRegistry } from '@topos/core';
import { describe, expect, it } from 'vitest';
import { WORK_BUILTIN_PLUGIN } from '@/builtin-plugin';

describe('工作项纵向定义', () => {
  it('独立发行定义使用合法准备阶段座次，绑定 owner 并提供分层服务', async () => {
    const registry = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registry, WORK_BUILTIN_PLUGIN);
    expect(WORK_BUILTIN_PLUGIN.manifest.registers.interceptors).toEqual([
      { id: 'work-injection', order: 130, phase: 'preparation' },
    ]);
    expect(registry.capabilities.map((one) => [one.pluginId, one.contribution.id])).toEqual([
      ['@topos/plugin-work', 'work'],
    ]);
    expect(
      registry.scopedServices.map((one) => [one.contribution.key, one.contribution.scope]),
    ).toEqual([
      ['@topos/plugin-work.store', 'workspace'],
      ['@topos/plugin-work.jobs', 'session'],
      ['@topos/plugin-work.executors', 'run'],
    ]);
    expect(registry.runtimeContexts).toHaveLength(1);
    registry.dispose();
    expect(registry.scopedServices).toEqual([]);
  });
});
