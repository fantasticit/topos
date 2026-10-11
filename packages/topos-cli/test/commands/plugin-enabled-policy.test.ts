import type { ToposPluginManifest } from '@topos/plugin-contract';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { expect, it } from 'vitest';

import { enabledCliPluginIds } from '@/commands/plugin-enabled-policy.js';

function manifest(
  id: string,
  dependencies: ToposPluginManifest['capability']['dependencies'] = [],
  environmentKey?: string,
  requires: readonly string[] = [],
): ToposPluginManifest {
  return {
    id,
    version: '1.0.0',
    protocol: { major: 1, minor: 0 },
    runtime: { entry: 'dist/plugin.js' },
    capability: {
      key: id,
      title: id,
      description: id,
      defaultEnabled: true,
      dependencies,
      requires,
      modelSlots: [],
      ...(environmentKey === undefined ? {} : { environmentKey }),
    },
    declares: {
      tools: [],
      prompts: [],
      controls: [],
      surfaces: [],
      appActions: [],
      events: [],
      interceptors: [],
      backgroundServices: [],
      providedSlots: [],
      consumedSlots: [],
    },
  };
}

it('CLI 环境策略停用依赖时剔除 required 消费方，但保留 optional 消费方', async () => {
  const registry = createPluginContributionRegistry();
  const base = manifest('@fixture/base', [], 'TOPOS_FIXTURE_BASE');
  const consumer = manifest('@fixture/consumer', [
    { id: base.id, range: '^1.0.0', required: true },
  ]);
  const optional = manifest('@fixture/optional', [
    { id: base.id, range: '^1.0.0', required: false },
  ]);
  for (const value of [base, consumer, optional]) {
    const identity = { id: value.id, version: value.version, generation: 1 };
    registry.beginActivation(identity, value);
    await registry.completeActivation(identity);
  }

  expect([...enabledCliPluginIds(registry, { TOPOS_FIXTURE_BASE: '0' })]).toEqual([optional.id]);
});

it('CLI 与桌面宿主同一判据：运行期依赖被环境变量关掉时，声明它的插件一并不启用', async () => {
  const registry = createPluginContributionRegistry();
  const base = manifest('@fixture/base', [], 'TOPOS_FIXTURE_BASE');
  const runtimeDependent = manifest('@fixture/runtime-dependent', [], undefined, [base.id]);
  for (const value of [base, runtimeDependent]) {
    const identity = { id: value.id, version: value.version, generation: 1 };
    registry.beginActivation(identity, value);
    await registry.completeActivation(identity);
  }

  expect([...enabledCliPluginIds(registry, {})].sort()).toEqual([base.id, runtimeDependent.id]);
  expect([...enabledCliPluginIds(registry, { TOPOS_FIXTURE_BASE: 'off' })]).toEqual([]);
});
