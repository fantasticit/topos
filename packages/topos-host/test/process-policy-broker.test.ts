import { describe, expect, it } from 'vitest';

import type { ProcessPermissionsV1, ToposPluginManifest } from '@topos/plugin-contract';
import {
  authorizeProcessLaunch,
  type ProcessAuthorizationCatalogEntryV1,
  type ProcessDeploymentCeilingV1,
  type ProcessExecutableGrantV1,
  type ProcessLaunchIntentV1,
} from '@/process-policy-broker.js';
import { processDeploymentCeilingOf } from '@/local-process-deployment.js';

const DIGEST = `sha256:${'a'.repeat(64)}` as const;
const BINARY_DIGEST = `sha256:${'b'.repeat(64)}` as const;
const plugin = { id: 'fixture.process', version: '1.0.0', generation: 1 } as const;
const scope = { plugin, kind: 'user', id: 'user-1', epoch: 1 } as const;

const permissions: ProcessPermissionsV1 = {
  args: { fixedPrefixes: [['serve']], allowTrailing: true, maxCount: 3, maxBytes: 32 },
  env: { inheritKeys: ['PATH'], literalKeys: ['MODE'], secretSlots: ['api-token'] },
  cwd: { kinds: ['plugin-data'] },
  network: true,
  gui: false,
  signals: ['terminate'],
  readyDeadlineMs: 5_000,
  health: 'process',
  restart: { maxAttempts: 1, windowMs: 60_000 },
};

function catalog(source: 'bundled' | 'installed' = 'bundled'): ProcessAuthorizationCatalogEntryV1 {
  return {
    manifest: {
      id: 'fixture.process',
      version: '1.0.0',
      protocol: { major: 1, minor: 0 },
      display: { name: 'Fixture', description: 'Fixture' },
      runtime: {
        entry: './dist/plugin.js',
        nativeCapabilities: [
          {
            id: 'process',
            version: 1,
            requestId: 'worker',
            executables: [
              {
                id: 'server',
                source: 'packaged',
                path: 'bin/server',
                sha256: BINARY_DIGEST,
                permissions,
              },
            ],
          },
        ],
      },
      contributions: {},
    } as unknown as ToposPluginManifest,
    source,
    digest: DIGEST,
    nativeCapabilities: ['process'],
    state: 'active',
  };
}

const grant: ProcessExecutableGrantV1 = {
  version: 1,
  plugin: { id: 'fixture.process', packageDigest: DIGEST },
  capability: 'process',
  requestId: 'worker',
  executableId: 'server',
  executable: { source: 'packaged', path: 'bin/server', sha256: BINARY_DIGEST },
  permissions,
  revision: 1,
  auditedAt: '2026-10-06T00:00:00.000Z',
};

const deployment: ProcessDeploymentCeilingV1 = {
  version: 1,
  executables: [
    {
      plugin: grant.plugin,
      requestId: 'worker',
      executableId: 'server',
      source: 'packaged',
      permissions,
    },
  ],
};

const intent: ProcessLaunchIntentV1 = {
  requestId: 'worker',
  executableId: 'server',
  args: ['serve', '--port', '8123'],
  env: { inheritKeys: ['PATH'], literalKeys: ['MODE'], secretSlots: ['api-token'] },
  cwdKind: 'plugin-data',
  network: true,
  gui: false,
  signals: ['terminate'],
  readyDeadlineMs: 4_000,
  health: 'process',
  restart: { maxAttempts: 1, windowMs: 60_000 },
};

function authorize(overrides: Partial<Parameters<typeof authorizeProcessLaunch>[0]> = {}) {
  return authorizeProcessLaunch({
    catalog: catalog(),
    deployment,
    grant,
    intent,
    observed: grant.executable,
    plugin,
    scope,
    ...overrides,
  });
}

describe('process policy broker', () => {
  it('发行 catalog 的纯数据 ceiling 绑定真实 plugin id 与 package digest', () => {
    const entry = {
      ...catalog(),
      state: 'active' as const,
      packageRoot: '/catalog/fixture.process',
      nativeCapabilityPolicies: {
        process: {
          version: 1,
          executables: [
            {
              requestId: 'worker',
              executableId: 'server',
              source: 'packaged',
              permissions,
            },
          ],
        },
      },
    };

    expect(processDeploymentCeilingOf([entry])).toEqual(deployment);
  });

  it('重复 catalog identity 即使内容相同也 fail-closed', () => {
    const entry = {
      ...catalog(),
      state: 'active' as const,
      packageRoot: '/catalog/fixture.process',
    };

    expect(() => processDeploymentCeilingOf([entry, entry])).toThrow('catalog identity 重复');
  });

  it('同一 owner 的重复 requestId、executableId、source ceiling fail-closed', () => {
    const executable = {
      requestId: 'worker',
      executableId: 'server',
      source: 'packaged' as const,
      permissions,
    };
    const entry = {
      ...catalog(),
      state: 'active' as const,
      packageRoot: '/catalog/fixture.process',
      nativeCapabilityPolicies: {
        process: { version: 1, executables: [executable, executable] },
      },
    };

    expect(() => processDeploymentCeilingOf([entry])).toThrow('process ceiling 重复');
  });

  it('只把四层交集内的 packaged launch 变成 backend 可接收的授权描述', () => {
    const result = authorize();
    expect(result).toMatchObject({ ok: true, authorized: { executable: grant.executable } });
  });

  it.each([
    ['distribution eligibility', { catalog: { ...catalog(), nativeCapabilities: [] } }],
    ['deployment ceiling', { deployment: { version: 1, executables: [] } }],
    ['executable grant', { grant: undefined }],
    ['package digest', { catalog: { ...catalog(), digest: `sha256:${'c'.repeat(64)}` } }],
    ['binary digest', { observed: { ...grant.executable, sha256: `sha256:${'d'.repeat(64)}` } }],
    ['binary path', { observed: { ...grant.executable, path: 'bin/other' } }],
  ])('缺少或漂移 %s 时 fail-closed', (_name, overrides) => {
    expect(authorize(overrides as Partial<Parameters<typeof authorizeProcessLaunch>[0]>).ok).toBe(
      false,
    );
  });

  const deniedPermissions: readonly [
    string,
    Partial<ProcessLaunchIntentV1>,
    Partial<ProcessPermissionsV1>?,
  ][] = [
    ['args', { args: ['other'] }],
    ['env inherit', { env: { ...intent.env, inheritKeys: ['HOME'] } }],
    ['env literal', { env: { ...intent.env, literalKeys: ['OTHER'] } }],
    ['secret slot', { env: { ...intent.env, secretSlots: ['other-secret'] } }],
    ['cwd', { cwdKind: 'workspace' }],
    ['network', { network: true }, { network: false }],
    ['gui', { gui: true }],
    ['signals', { signals: ['kill'] }],
    ['ready', { readyDeadlineMs: 6_000 }],
    ['health', { health: 'owner-probe' }],
    ['restart attempts', { restart: { maxAttempts: 2, windowMs: 60_000 } }],
    ['restart window', { restart: { maxAttempts: 1, windowMs: 30_000 } }],
  ];
  it.each(deniedPermissions)('任一 %s 权限越界都拒绝', (_name, intentPatch, permissionPatch) => {
    const ceiling =
      permissionPatch === undefined
        ? deployment
        : {
            ...deployment,
            executables: [
              {
                plugin: grant.plugin,
                requestId: 'worker',
                executableId: 'server',
                source: 'packaged' as const,
                permissions: { ...permissions, ...permissionPatch },
              },
            ],
          };
    expect(authorize({ deployment: ceiling, intent: { ...intent, ...intentPatch } }).ok).toBe(
      false,
    );
  });

  const argsDenials: readonly [
    string,
    Partial<ProcessLaunchIntentV1>,
    Partial<ProcessPermissionsV1['args']>?,
  ][] = [
    ['fixed prefix', { args: ['other'] }],
    ['trailing args', { args: ['serve', '--extra'] }, { allowTrailing: false }],
    ['arg count', { args: ['serve', 'a', 'b'] }, { maxCount: 2 }],
    ['arg bytes', { args: ['serve', '123456'] }, { maxBytes: 8 }],
  ];
  it.each(argsDenials)('args 的 %s 维度独立 fail-closed', (_name, intentPatch, argsPatch) => {
    const patch: Partial<ProcessPermissionsV1['args']> = argsPatch ?? {};
    const restricted = { ...permissions, args: { ...permissions.args, ...patch } };
    expect(
      authorize({
        deployment: {
          version: 1,
          executables: [
            {
              plugin: grant.plugin,
              requestId: 'worker',
              executableId: 'server',
              source: 'packaged',
              permissions: restricted,
            },
          ],
        },
        intent: { ...intent, ...intentPatch },
      }).ok,
    ).toBe(false);
  });

  it('manifest、deployment 与 grant 三层权限拒绝码可区分', () => {
    const denyNetwork = { ...permissions, network: false };
    const manifest = catalog().manifest;
    const capability = manifest.runtime.nativeCapabilities?.[0];
    expect(
      authorize({
        catalog: {
          ...catalog(),
          manifest: {
            ...manifest,
            runtime: {
              ...manifest.runtime,
              nativeCapabilities:
                capability === undefined
                  ? []
                  : [
                      {
                        ...capability,
                        executables: capability.executables.map((item) => ({
                          ...item,
                          permissions: denyNetwork,
                        })),
                      },
                    ],
            },
          },
        },
      }),
    ).toMatchObject({ ok: false, code: 'manifest-permission-denied' });
    expect(
      authorize({
        deployment: {
          version: 1,
          executables: [
            {
              plugin: grant.plugin,
              requestId: 'worker',
              executableId: 'server',
              source: 'packaged',
              permissions: denyNetwork,
            },
          ],
        },
      }),
    ).toMatchObject({ ok: false, code: 'deployment-permission-denied' });
    expect(authorize({ grant: { ...grant, permissions: denyNetwork } })).toMatchObject({
      ok: false,
      code: 'grant-permission-denied',
    });
  });

  it('plugin generation 与 scope owner identity 必须精确一致', () => {
    expect(authorize({ plugin: { ...plugin, generation: 2 } }).ok).toBe(false);
    expect(authorize({ scope: { ...scope, plugin: { ...plugin, generation: 2 } } }).ok).toBe(false);
  });

  it('同名 request/executable 不得复用另一个插件或包摘要的 deployment ceiling', () => {
    expect(
      authorize({
        deployment: {
          version: 1,
          executables: [
            {
              ...deployment.executables[0]!,
              plugin: { id: 'other.plugin', packageDigest: DIGEST },
            },
          ],
        },
      }),
    ).toMatchObject({ ok: false, code: 'deployment-denied' });
    expect(
      authorize({
        deployment: {
          version: 1,
          executables: [
            {
              ...deployment.executables[0]!,
              plugin: { id: plugin.id, packageDigest: `sha256:${'c'.repeat(64)}` },
            },
          ],
        },
      }),
    ).toMatchObject({ ok: false, code: 'deployment-denied' });
  });

  it('拒绝发生在 backend 之前，缺 grant 时 launch 计数保持 0', () => {
    let backendLaunches = 0;
    const result = authorize({ grant: undefined });
    if (result.ok) {
      backendLaunches += 1;
    }
    expect({ ok: result.ok, backendLaunches }).toEqual({ ok: false, backendLaunches: 0 });
  });

  it('system executable 只接受用户确认的绝对路径和摘要精确绑定', () => {
    const systemCatalog = catalog('installed');
    const request = systemCatalog.manifest.runtime.nativeCapabilities?.[0];
    const systemManifest = {
      ...systemCatalog.manifest,
      runtime: {
        ...systemCatalog.manifest.runtime,
        nativeCapabilities:
          request === undefined
            ? []
            : [
                {
                  ...request,
                  executables: [
                    {
                      id: 'server',
                      source: 'system' as const,
                      commandNames: ['fixture-server'],
                      permissions,
                    },
                  ],
                },
              ],
      },
    };
    const systemGrant: ProcessExecutableGrantV1 = {
      ...grant,
      executable: {
        source: 'system',
        path: '/usr/local/bin/fixture-server',
        sha256: BINARY_DIGEST,
      },
    };
    const result = authorize({
      catalog: { ...systemCatalog, manifest: systemManifest },
      deployment: {
        version: 1,
        executables: [
          {
            plugin: grant.plugin,
            requestId: 'worker',
            executableId: 'server',
            source: 'system',
            permissions,
          },
        ],
      },
      grant: systemGrant,
      observed: systemGrant.executable,
    });
    expect(result.ok).toBe(true);
    expect(
      authorize({
        catalog: { ...systemCatalog, manifest: systemManifest },
        deployment: {
          version: 1,
          executables: [
            {
              plugin: grant.plugin,
              requestId: 'worker',
              executableId: 'server',
              source: 'system',
              permissions,
            },
          ],
        },
        grant: {
          ...systemGrant,
          executable: { ...systemGrant.executable, path: 'fixture-server' },
        },
        observed: systemGrant.executable,
      }).ok,
    ).toBe(false);
    expect(
      authorize({
        catalog: { ...systemCatalog, manifest: systemManifest },
        deployment: {
          version: 1,
          executables: [
            {
              plugin: grant.plugin,
              requestId: 'worker',
              executableId: 'server',
              source: 'system',
              permissions,
            },
          ],
        },
        grant: { ...systemGrant, executable: { ...systemGrant.executable, path: '/usr/bin/evil' } },
        observed: { ...systemGrant.executable, path: '/usr/bin/evil' },
      }).ok,
    ).toBe(false);
  });
});
