import type { ToposPluginManifest } from '@topos/plugin-contract';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { expect, it } from 'vitest';

import { cliPluginEnabled, enabledCliPluginIds } from '@/commands/plugin-enabled-policy.js';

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

/** 启动激活的裁决要整张候选表：钉死项的必需依赖被环境变量要求关闭时仍激活（design §23.27）。 */
it('激活裁决在整张候选表上判：钉死项的必需依赖不被环境变量关掉', () => {
  const base = manifest('@fixture/base', [], 'TOPOS_FIXTURE_BASE');
  const keeper: ToposPluginManifest = {
    ...manifest('@fixture/keeper', [{ id: base.id, range: '^1.0.0', required: true }]),
  };
  const pinnedKeeper: ToposPluginManifest = {
    ...keeper,
    capability: { ...keeper.capability, pinnedReason: '平台测试需要固定启用。' },
  };
  const env = { TOPOS_FIXTURE_BASE: '0' };

  expect(cliPluginEnabled(base, env)).toBe(false);
  expect(cliPluginEnabled(base, env, [base, pinnedKeeper])).toBe(true);
  expect(cliPluginEnabled(base, env, [base, keeper])).toBe(false);
});

it('单个清单也按级联判：运行期依赖指向缺席插件时不激活', () => {
  const orphan = manifest('@fixture/orphan', [], undefined, ['@fixture/absent']);

  expect(cliPluginEnabled(orphan, {})).toBe(false);
});
