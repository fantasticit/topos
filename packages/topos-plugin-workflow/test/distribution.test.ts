import { createKernelPluginRegistry } from '@topos/core';
import { expect, it } from 'vitest';
import { activate } from '@/plugin-entry';
import { WORKFLOW_BUILTIN_PLUGIN as definition } from '@/node/builtin-plugin';

it('独立发行入口绑定 canonical owner，注销摘除全部能力贡献', async () => {
  const registry = createKernelPluginRegistry();
  try {
    await activate(registry.forPlugin(definition.manifest.id));
    expect(definition.manifest.entry).toBe('dist/plugin-entry.js');
    expect(registry.capabilities.map((one) => one.pluginId)).toEqual([definition.manifest.id]);
    expect(registry.runtimeContexts.length).toBeGreaterThan(0);
  } finally {
    registry.dispose();
  }
  expect(registry.capabilities).toEqual([]);
  expect(registry.runtimeContexts).toEqual([]);
});
