/**
 * 按启动入口授权（`binding: "entry"`）的判定：认授权时记下的入口路径，不核对程序文件摘要，
 * 也不随插件包摘要失效；但清单声明的权限必须与授权时逐字段一致，部署上限也要声明 entry。
 * 缺省（content）语义不跟着放宽。
 */
import { describe, expect, it } from 'vitest';

import type {
  ProcessExecutableBindingV1,
  ProcessPermissionsV1,
  ToposPluginManifest,
} from '@topos/plugin-contract';
import {
  authorizeProcessLaunch,
  type ProcessExecutableGrantV1,
  type ProcessLaunchIntentV1,
} from '@/node/process-policy-broker.js';

const GRANTED_PACKAGE = `sha256:${'a'.repeat(64)}` as const;
const CURRENT_PACKAGE = `sha256:${'c'.repeat(64)}` as const;
const GRANTED_FILE = `sha256:${'b'.repeat(64)}` as const;
const CURRENT_FILE = `sha256:${'d'.repeat(64)}` as const;
const ENTRY = '/home/user/.local/bin/worker';
const plugin = { id: 'fixture.process', version: '2.0.0', generation: 1 } as const;
const scope = { plugin, kind: 'user', id: 'user-1', epoch: 1 } as const;

const permissions: ProcessPermissionsV1 = {
  args: { fixedPrefixes: [['--version']], allowTrailing: false, maxCount: 1, maxBytes: 16 },
  env: { inheritKeys: ['PATH'], literalKeys: [], secretSlots: [] },
  cwd: { kinds: ['user-home'] },
  network: false,
  gui: false,
  signals: ['terminate'],
  readyDeadlineMs: 5_000,
  health: 'process',
  restart: { maxAttempts: 0, windowMs: 60_000 },
};

const widened: ProcessPermissionsV1 = {
  ...permissions,
  args: { ...permissions.args, fixedPrefixes: [['--version'], ['serve']] },
};

const intent: ProcessLaunchIntentV1 = {
  requestId: 'check',
  executableId: 'worker',
  args: ['--version'],
  env: { inheritKeys: ['PATH'], literalKeys: [], secretSlots: [] },
  cwdKind: 'user-home',
  network: false,
  gui: false,
  signals: ['terminate'],
  readyDeadlineMs: 1_000,
  health: 'process',
  restart: { maxAttempts: 0, windowMs: 60_000 },
};

const grant: ProcessExecutableGrantV1 = {
  version: 1,
  plugin: { id: plugin.id, packageDigest: GRANTED_PACKAGE },
  capability: 'process',
  requestId: 'check',
  executableId: 'worker',
  executable: { source: 'system', path: ENTRY, sha256: GRANTED_FILE },
  permissions,
  revision: 1,
  auditedAt: '2026-12-04T00:00:00.000Z',
};

interface Setup {
  readonly binding?: ProcessExecutableBindingV1 | undefined;
  readonly ceilingBinding?: ProcessExecutableBindingV1 | undefined;
  readonly manifestPermissions?: ProcessPermissionsV1;
  readonly packageDigest?: `sha256:${string}`;
  readonly observed?: ProcessExecutableGrantV1['executable'];
}

function authorize(setup: Setup = {}) {
  const digest = setup.packageDigest ?? CURRENT_PACKAGE;
  const manifestPermissions = setup.manifestPermissions ?? permissions;
  return authorizeProcessLaunch({
    catalog: {
      manifest: {
        id: plugin.id,
        version: plugin.version,
        runtime: {
          nativeCapabilities: [
            {
              id: 'process',
              version: 1,
              requestId: 'check',
              executables: [
                {
                  id: 'worker',
                  source: 'system',
                  commandNames: ['worker'],
                  userSelected: true,
                  ...(setup.binding === undefined ? {} : { binding: setup.binding }),
                  permissions: manifestPermissions,
                },
              ],
            },
          ],
        },
      } as unknown as ToposPluginManifest,
      source: 'bundled',
      state: 'active',
      digest,
      nativeCapabilities: ['process'],
    },
    deployment: {
      version: 1,
      executables: [
        {
          plugin: { id: plugin.id, packageDigest: digest },
          requestId: 'check',
          executableId: 'worker',
          source: 'system',
          ...(setup.ceilingBinding === undefined ? {} : { binding: setup.ceilingBinding }),
          permissions: manifestPermissions,
        },
      ],
    },
    grant,
    intent,
    observed: setup.observed ?? { source: 'system', path: ENTRY, sha256: CURRENT_FILE },
    plugin,
    scope,
  });
}

describe('按启动入口授权', () => {
  it('插件包与程序文件都更新、权限没变：仍然放行，交给后端的是入口路径', () => {
    const result = authorize({ binding: 'entry', ceilingBinding: 'entry' });

    expect(result).toMatchObject({ ok: true, authorized: { executable: { path: ENTRY } } });
  });

  it('清单声明的权限扩大：要求重新授权', () => {
    expect(
      authorize({ binding: 'entry', ceilingBinding: 'entry', manifestPermissions: widened }),
    ).toEqual({ ok: false, code: 'grant-missing-or-stale' });
  });

  it('部署上限没有声明 entry：发行方未放行', () => {
    expect(authorize({ binding: 'entry' })).toEqual({ ok: false, code: 'deployment-denied' });
    expect(authorize({ binding: 'entry', ceilingBinding: 'content' })).toEqual({
      ok: false,
      code: 'deployment-denied',
    });
  });

  it('入口路径换了：程序不符', () => {
    expect(
      authorize({
        binding: 'entry',
        ceilingBinding: 'entry',
        observed: { source: 'system', path: '/home/user/bin/worker', sha256: GRANTED_FILE },
      }),
    ).toEqual({ ok: false, code: 'executable-mismatch' });
  });
});

describe('缺省的内容绑定不跟着放宽', () => {
  it('插件包更新即要求重新授权', () => {
    expect(authorize({ observed: grant.executable })).toEqual({
      ok: false,
      code: 'grant-missing-or-stale',
    });
  });

  it('程序文件内容变化即程序不符', () => {
    expect(authorize({ packageDigest: GRANTED_PACKAGE })).toEqual({
      ok: false,
      code: 'executable-mismatch',
    });
    expect(authorize({ packageDigest: GRANTED_PACKAGE, observed: grant.executable }).ok).toBe(true);
  });
});
