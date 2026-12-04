import { describe, expect, it } from 'vitest';

import type { ProcessPermissionsV1 } from '@topos/plugin-contract';
import type { PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';

import { processDeploymentCeilingOf } from '@/local-process-deployment.js';

const DIGEST = `sha256:${'a'.repeat(64)}` as const;
const permissions: ProcessPermissionsV1 = {
  args: { fixedPrefixes: [['serve']], allowTrailing: false, maxCount: 1, maxBytes: 8 },
  env: { inheritKeys: [], literalKeys: [], secretSlots: [] },
  cwd: { kinds: ['user-home'] },
  network: false,
  gui: false,
  signals: ['terminate'],
  readyDeadlineMs: 1_000,
  health: 'process',
  restart: { maxAttempts: 0, windowMs: 60_000 },
};

function entry(executables: readonly unknown[] = []): PluginRuntimeCatalogEntry {
  return {
    manifest: { id: 'fixture.process', version: '1.0.0' },
    source: 'bundled',
    state: 'active',
    packageRoot: '/catalog/fixture.process',
    digest: DIGEST,
    nativeCapabilities: ['process'],
    nativeCapabilityPolicies: { process: { version: 1, executables } },
  } as unknown as PluginRuntimeCatalogEntry;
}

const executable = {
  requestId: 'worker',
  executableId: 'server',
  source: 'packaged' as const,
  permissions,
};

describe('Host process deployment ceiling', () => {
  it('发行 catalog 的纯数据 ceiling 绑定真实 plugin id 与 package digest', () => {
    expect(processDeploymentCeilingOf([entry([executable])])).toEqual({
      version: 1,
      executables: [
        {
          plugin: { id: 'fixture.process', packageDigest: DIGEST },
          ...executable,
        },
      ],
    });
  });

  it('system 程序的入口绑定放行原样带进上限；不认识的取值或用在 packaged 上即拒收', () => {
    const system = { ...executable, source: 'system' as const, binding: 'entry' as const };

    expect(processDeploymentCeilingOf([entry([system])]).executables[0]?.binding).toBe('entry');
    expect(() => processDeploymentCeilingOf([entry([{ ...system, binding: 'anything' }])])).toThrow(
      TypeError,
    );
    expect(() =>
      processDeploymentCeilingOf([entry([{ ...executable, binding: 'entry' }])]),
    ).toThrow(TypeError);
  });

  it('重复 catalog identity 即使内容相同也 fail-closed', () => {
    const catalog = entry();
    expect(() => processDeploymentCeilingOf([catalog, catalog])).toThrow('catalog identity 重复');
  });

  it('同一 owner 的重复 request、executable、source ceiling fail-closed', () => {
    expect(() => processDeploymentCeilingOf([entry([executable, executable])])).toThrow(
      'process ceiling 重复',
    );
  });
});
