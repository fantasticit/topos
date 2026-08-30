import { createKernelPluginRegistry } from '@topos/core';
import { expect, it } from 'vitest';
import { activate, definition } from '@/plugin-entry';
import { activateUi, owner, presentation } from '@/ui/index';
import { IMAGE_UNDERSTANDING_PRESENTATION } from '@/presentation';

it('独立 Node 与浏览器发行入口归属一致，注册可完整摘除', async () => {
  const registry = createKernelPluginRegistry();
  try {
    await activate(registry.forPlugin(definition.manifest.id));
    expect(registry.capabilities[0]?.pluginId).toBe(owner);
    expect(registry.runtimeContexts[0]?.pluginId).toBe(owner);
    expect(presentation).toBe(IMAGE_UNDERSTANDING_PRESENTATION);
    expect(Object.keys(presentation.tools ?? {})).toHaveLength(1);
    expect(activateUi()).toBeUndefined();
  } finally {
    registry.dispose();
  }
  expect(registry.capabilities).toEqual([]);
});
