import { createKernelPluginRegistry } from '@topos/core';
import { expect, it } from 'vitest';
import { pluginOwnersNeedingRestart } from '@/plugin-deferral.js';

it('运行贡献与同批传递依赖整包延期，但不延期已安装地基的消费者', () => {
  const registry = createKernelPluginRegistry();
  registry.forPlugin('a').addRuntimeContext({ id: 'runtime', contribute: () => ({}) });
  registry.forPlugin('a').addCapability({ id: 'a', requires: [] });
  registry.forPlugin('b').addCapability({ id: 'b', requires: ['a'] });
  registry.forPlugin('c').addCapability({ id: 'c', requires: ['b'] });
  registry.forPlugin('d').addCapability({ id: 'd', requires: [] });
  expect(pluginOwnersNeedingRestart(registry, new Set(['a', 'b', 'c', 'd']))).toEqual(
    new Set(['a', 'b', 'c']),
  );
  expect(pluginOwnersNeedingRestart(registry, new Set(['b', 'c', 'd']))).toEqual(new Set());
});
