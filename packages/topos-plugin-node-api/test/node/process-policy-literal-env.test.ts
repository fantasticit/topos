/**
 * 插件声明的字面量环境变量：键要同时落在清单、部署上限与授权里才放行，值原样到达后端。
 */
import { describe, expect, it } from 'vitest';

import type { ProcessPermissionsV1, ToposPluginManifest } from '@topos/plugin-contract';

import type { PluginDataScopeHandle, PluginProcessLaunch, ProcessLaunch } from '@/index.js';
import { createNodeProcessPolicy, type NodeProcessCatalogEntryV1 } from '@/node/process-policy.js';
import type {
  ProcessDeploymentCeilingV1,
  ProcessExecutableGrantV1,
} from '@/node/process-policy-broker.js';
import type { ProcessGrantLedger } from '@/node/process-grant-ledger.js';

const PACKAGE = `sha256:${'a'.repeat(64)}` as const;
const BINARY = `sha256:${'b'.repeat(64)}` as const;
const plugin = { id: 'fixture.process', version: '1.0.0', generation: 1 } as const;
const executable = { source: 'system' as const, path: '/opt/tools/worker', sha256: BINARY };

function permissionsWith(literalKeys: readonly string[]): ProcessPermissionsV1 {
  return {
    args: { fixedPrefixes: [['serve']], allowTrailing: false, maxCount: 1, maxBytes: 16 },
    env: { inheritKeys: ['PATH'], literalKeys: [...literalKeys], secretSlots: [] },
    cwd: { kinds: ['user-home'] },
    network: false,
    gui: false,
    signals: ['terminate'],
    readyDeadlineMs: 1_000,
    health: 'process',
    restart: { maxAttempts: 0, windowMs: 60_000 },
  };
}

const scope: PluginDataScopeHandle = {
  assertActive: () => ({ plugin, kind: 'user', id: 'local', epoch: 1 }),
  onInvalidate: () => () => undefined,
};

const launch: PluginProcessLaunch = {
  requestId: 'worker',
  executableId: 'tool',
  args: ['serve'],
  inheritEnvKeys: ['PATH'],
  literalEnv: { TOOL_STATE_DIR: '/data/tool-state' },
  cwdKind: 'user-home',
  network: false,
  gui: false,
  signals: ['terminate'],
  readyDeadlineMs: 500,
  health: 'process',
  restart: { maxAttempts: 0, windowMs: 60_000 },
  stdout: () => undefined,
  stderr: () => undefined,
};

function policyWith(layers: {
  readonly manifest: readonly string[];
  readonly ceiling: readonly string[];
  readonly grant: readonly string[];
}) {
  const launched: ProcessLaunch[] = [];
  const grant: ProcessExecutableGrantV1 = {
    version: 1,
    plugin: { id: plugin.id, packageDigest: PACKAGE },
    capability: 'process',
    requestId: 'worker',
    executableId: 'tool',
    executable,
    permissions: permissionsWith(layers.grant),
    revision: 1,
    auditedAt: '2026-12-04T00:00:00.000Z',
  };
  const ledger = {
    withGrant: async (_identity, task) => task(grant),
  } as Pick<ProcessGrantLedger, 'withGrant'> as ProcessGrantLedger;
  const catalog = {
    manifest: {
      id: plugin.id,
      version: plugin.version,
      runtime: {
        nativeCapabilities: [
          {
            id: 'process',
            version: 1,
            requestId: 'worker',
            executables: [
              {
                id: 'tool',
                source: 'system',
                commandNames: ['worker'],
                userSelected: true,
                permissions: permissionsWith(layers.manifest),
              },
            ],
          },
        ],
      },
    } as unknown as ToposPluginManifest,
    digest: PACKAGE,
    nativeCapabilities: ['process'],
    state: 'active',
    packageRoot: '/catalog/fixture.process',
  } as unknown as NodeProcessCatalogEntryV1;
  const deployment: ProcessDeploymentCeilingV1 = {
    version: 1,
    executables: [
      {
        plugin: { id: plugin.id, packageDigest: PACKAGE },
        requestId: 'worker',
        executableId: 'tool',
        source: 'system',
        permissions: permissionsWith(layers.ceiling),
      },
    ],
  };
  const policy = createNodeProcessPolicy({
    ledger,
    resolver: { resolve: async () => executable },
    backend: {
      launch: async (_authorized, options) => {
        launched.push(options);
        return {
          exited: Promise.resolve({ code: 0 }),
          write: async () => undefined,
          end: () => undefined,
          stop: async () => undefined,
        };
      },
    },
    deployment,
    catalogOf: () => catalog,
    home: '/home/user',
    environment: { PATH: '/usr/bin', TOOL_STATE_DIR: '/host/value' },
  });
  return { policy, launched };
}

describe('字面量环境变量', () => {
  it('三层都声明了这个键：值原样到达后端，盖过宿主环境里的同名变量', async () => {
    const all = ['TOOL_STATE_DIR'];
    const { policy, launched } = policyWith({ manifest: all, ceiling: all, grant: all });

    const result = await policy.launch({ plugin, scope, launch });

    expect(result.ok).toBe(true);
    expect(launched.map((one) => one.env)).toEqual([
      { PATH: '/usr/bin', TOOL_STATE_DIR: '/data/tool-state' },
    ]);
  });

  it.each([
    ['manifest-permission-denied', { manifest: [], ceiling: ['TOOL_STATE_DIR'], grant: [] }],
    ['deployment-permission-denied', { manifest: ['TOOL_STATE_DIR'], ceiling: [], grant: [] }],
    [
      'grant-permission-denied',
      { manifest: ['TOOL_STATE_DIR'], ceiling: ['TOOL_STATE_DIR'], grant: [] },
    ],
  ])('有一层没声明即拒绝（%s），后端不启动', async (code, layers) => {
    const { policy, launched } = policyWith(layers);

    await expect(policy.launch({ plugin, scope, launch })).resolves.toEqual({ ok: false, code });
    expect(launched).toEqual([]);
  });
});
