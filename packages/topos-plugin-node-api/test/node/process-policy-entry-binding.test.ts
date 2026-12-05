/**
 * 入口绑定从账本到后端贯通：插件包更新、入口换指向且旧版本被删之后，同一份授权照样启动，
 * 启动的是入口路径本身，入口目录排到子进程 PATH 最前；撤销删掉所有包摘要下的同名授权并停掉
 * 在跑的进程。内容绑定在同样的更新之后不再放行。
 */
import { chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { DocKey, DocStore } from '@topos/core';
import type {
  ProcessExecutableBindingV1,
  ProcessPermissionsV1,
  ToposPluginManifest,
} from '@topos/plugin-contract';

import type { PluginDataScopeHandle, PluginProcessLaunch, ProcessLaunch } from '@/index.js';
import { createProcessGrantLedger } from '@/node/process-grant-ledger.js';
import { createNodeProcessExecutableResolver } from '@/node/process-executable-resolver.js';
import { createNodeProcessPolicy, type NodeProcessCatalogEntryV1 } from '@/node/process-policy.js';

const GRANTED_PACKAGE = `sha256:${'a'.repeat(64)}` as const;
const CURRENT_PACKAGE = `sha256:${'c'.repeat(64)}` as const;
const FILE_DIGEST = `sha256:${'b'.repeat(64)}` as const;
const plugin = { id: 'fixture.process', version: '2.0.0', generation: 1 } as const;

const permissions: ProcessPermissionsV1 = {
  args: { fixedPrefixes: [['--version']], allowTrailing: false, maxCount: 1, maxBytes: 16 },
  env: { inheritKeys: ['PATH'], literalKeys: [], secretSlots: [] },
  cwd: { kinds: ['user-home'] },
  network: false,
  gui: false,
  signals: ['terminate'],
  readyDeadlineMs: 1_000,
  health: 'process',
  restart: { maxAttempts: 0, windowMs: 60_000 },
};

const scope: PluginDataScopeHandle = {
  assertActive: () => ({ plugin, kind: 'user', id: 'local', epoch: 1 }),
  onInvalidate: () => () => undefined,
};

const launch: PluginProcessLaunch = {
  requestId: 'check',
  executableId: 'worker',
  args: ['--version'],
  inheritEnvKeys: ['PATH'],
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

function memoryDocs(): DocStore {
  const entries = new Map<DocKey, string>();
  return {
    read: async (key) => entries.get(key) ?? null,
    write: async (key, contents) => void entries.set(key, contents),
    exists: async (key) => entries.has(key),
    delete: async (key) => entries.delete(key),
    list: async () => [...entries.keys()],
    runExclusive: async (_key, task) => task(),
  };
}

/** 授权签在旧插件包、指向 v1 的入口上；之后插件升级、入口改指向 v2、v1 被删。 */
async function updatedAfterGrant(binding: ProcessExecutableBindingV1 | undefined) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'topos-entry-policy-')));
  const entry = path.join(root, 'bin', 'worker');
  for (const version of ['1', '2']) {
    const file = path.join(root, 'versions', version, 'worker');
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, `#!/bin/sh\necho ${version}\n`);
    await chmod(file, 0o755);
  }
  await mkdir(path.dirname(entry), { recursive: true });
  await symlink(path.join(root, 'versions', '1', 'worker'), entry);
  const ledger = createProcessGrantLedger(memoryDocs());
  await ledger.issue(
    {
      version: 1,
      plugin: { id: plugin.id, packageDigest: GRANTED_PACKAGE },
      capability: 'process',
      requestId: 'check',
      executableId: 'worker',
      executable: { source: 'system', path: entry, sha256: FILE_DIGEST },
      permissions,
    },
    0,
  );
  await rm(entry);
  await symlink(path.join(root, 'versions', '2', 'worker'), entry);
  await rm(path.join(root, 'versions', '1'), { recursive: true });

  const launched: ProcessLaunch[] = [];
  let stopped = 0;
  const catalog = {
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
                ...(binding === undefined ? {} : { binding }),
                permissions,
              },
            ],
          },
        ],
      },
    } as unknown as ToposPluginManifest,
    digest: CURRENT_PACKAGE,
    nativeCapabilities: ['process'],
    state: 'active',
    packageRoot: root,
  } as unknown as NodeProcessCatalogEntryV1;
  const policy = createNodeProcessPolicy({
    ledger,
    resolver: createNodeProcessExecutableResolver(),
    backend: {
      launch: async (_authorized, options) => {
        launched.push(options);
        return {
          exited: new Promise(() => undefined),
          write: async () => undefined,
          end: () => undefined,
          stop: async () => {
            stopped += 1;
          },
        };
      },
    },
    deployment: {
      version: 1,
      executables: [
        {
          plugin: { id: plugin.id, packageDigest: CURRENT_PACKAGE },
          requestId: 'check',
          executableId: 'worker',
          source: 'system',
          ...(binding === undefined ? {} : { binding }),
          permissions,
        },
      ],
    },
    catalogOf: () => catalog,
    home: root,
    environment: { PATH: '/usr/bin:/bin' },
  });
  const identity = {
    plugin: { id: plugin.id, packageDigest: CURRENT_PACKAGE },
    requestId: 'check',
    executableId: 'worker',
  };
  return { entry, ledger, policy, launched, identity, stopped: () => stopped };
}

describe('入口绑定贯通到后端', () => {
  it('插件与程序都更新后照样启动入口本身，入口目录排到 PATH 最前', async () => {
    const { entry, policy, launched } = await updatedAfterGrant('entry');

    const result = await policy.launch({ plugin, scope, launch });

    expect(result.ok).toBe(true);
    expect(launched.map((one) => one.command)).toEqual([entry]);
    expect(launched[0]?.env.PATH).toBe([path.dirname(entry), '/usr/bin', '/bin'].join(':'));
  });

  it('撤销删掉所有包摘要下的同名授权，并停掉在跑的进程', async () => {
    const { ledger, policy, identity, stopped } = await updatedAfterGrant('entry');
    expect((await policy.launch({ plugin, scope, launch })).ok).toBe(true);

    await policy.revoke(identity, 'entry');

    expect(await ledger.find(identity, 'entry')).toBeUndefined();
    expect(stopped()).toBe(1);
    await expect(policy.launch({ plugin, scope, launch })).resolves.toEqual({
      ok: false,
      code: 'grant-missing-or-revoked',
    });
  });

  it('内容绑定在同样的更新之后不再放行，后端不启动', async () => {
    const { policy, launched } = await updatedAfterGrant(undefined);

    expect((await policy.launch({ plugin, scope, launch })).ok).toBe(false);
    expect(launched).toEqual([]);
  });
});
