/**
 * `plugin.process-grants.revoke`：撤销插件自己声明的进程授权。撤销后账本里没有这份授权、启动被
 * 拒绝；只撤点名的那份；没声明过的组合按请求无效拒绝；没有授权时幂等。
 */
import { chmod, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { expect, it } from 'vitest';
import type { ProcessPermissionsV1, ToposPluginManifest } from '@topos/plugin-contract';
import { createProcessGrantLedger } from '@topos/plugin-node-api/node';
import type { PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';

import { createDesktopHost } from '@/main.js';
import { dispatchControl } from '@/control.js';
import { confirmProcessGrants, previewProcessGrants } from '@/process-grant-rpc.js';
import { launchHostPluginProcess } from '@/host-process-policy-wire.js';

import { tempHome } from './support.js';

const digest = `sha256:${'b'.repeat(64)}` as const;
const PLUGIN = 'fixture.revoke';
const permissions: ProcessPermissionsV1 = {
  args: { fixedPrefixes: [['--version']], allowTrailing: false, maxCount: 1, maxBytes: 32 },
  env: { inheritKeys: ['PATH'], literalKeys: [], secretSlots: [] },
  cwd: { kinds: ['user-home'] },
  network: false,
  gui: false,
  signals: ['terminate'],
  readyDeadlineMs: 30_000,
  health: 'process',
  restart: { maxAttempts: 0, windowMs: 60_000 },
};

function request(requestId: string) {
  return {
    id: 'process',
    version: 1,
    requestId,
    executables: [
      { id: 'worker', source: 'system', commandNames: ['worker'], userSelected: true, permissions },
    ],
  };
}

function catalog(): PluginRuntimeCatalogEntry {
  return {
    manifest: {
      id: PLUGIN,
      version: '1.0.0',
      protocol: { major: 1, minor: 0 },
      runtime: {
        entry: './dist/plugin.js',
        nativeCapabilities: [request('check'), request('login')],
      },
    } as unknown as ToposPluginManifest,
    source: 'bundled',
    packageRoot: '/fixture',
    digest,
    nativeCapabilities: ['process'],
    state: 'active',
  } as PluginRuntimeCatalogEntry;
}

async function hostWithWorker() {
  const directory = await mkdtemp(path.join(tmpdir(), 'topos-process-revoke-'));
  const command = path.join(directory, 'worker');
  await writeFile(command, '#!/bin/sh\nexit 0\n');
  await chmod(command, 0o755);
  const host = createDesktopHost(
    { home: await tempHome(), userId: 'local' },
    {
      pluginCatalog: [catalog()],
      processPolicy: {
        deployment: {
          version: 1,
          executables: ['check', 'login'].map((requestId) => ({
            plugin: { id: PLUGIN, packageDigest: digest },
            requestId,
            executableId: 'worker',
            source: 'system' as const,
            permissions,
          })),
        },
        backend: {
          launch: async () => ({
            exited: Promise.resolve({ code: 0 }),
            write: async () => undefined,
            end: () => undefined,
            stop: async () => undefined,
          }),
        },
      },
    },
  );
  const offer = await previewProcessGrants(host, PLUGIN, [
    { requestId: 'check', executableId: 'worker', command },
    { requestId: 'login', executableId: 'worker', command },
  ]);
  await confirmProcessGrants(host, offer.token);
  return host;
}

function identity(requestId: string) {
  return { plugin: { id: PLUGIN, packageDigest: digest }, requestId, executableId: 'worker' };
}

function launchCheck(host: Parameters<typeof launchHostPluginProcess>[0]) {
  const plugin = { id: PLUGIN, version: '1.0.0', generation: 1 } as const;
  return launchHostPluginProcess(host, {
    plugin,
    scope: {
      assertActive: () => ({ plugin, kind: 'user' as const, id: 'local', epoch: 1 }),
      onInvalidate: () => () => undefined,
    },
    launch: {
      requestId: 'check',
      executableId: 'worker',
      args: ['--version'],
      inheritEnvKeys: [],
      cwdKind: 'user-home',
      network: false,
      gui: false,
      signals: ['terminate'],
      readyDeadlineMs: 30_000,
      health: 'process',
      restart: { maxAttempts: 0, windowMs: 60_000 },
      stdout: () => undefined,
      stderr: () => undefined,
    },
  });
}

const revoke = (
  host: Parameters<typeof dispatchControl>[0],
  requests: readonly Record<string, unknown>[],
) =>
  dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method: 'plugin.process-grants.revoke',
    params: { pluginId: PLUGIN, requests },
  });

it('撤销点名的那份授权：账本里没有了、启动被拒；没点名的那份还在', async () => {
  const host = await hostWithWorker();
  const ledger = createProcessGrantLedger(host.process.docs);
  await expect(launchCheck(host)).resolves.toMatchObject({ ok: true });

  expect(await revoke(host, [{ requestId: 'check', executableId: 'worker' }])).toMatchObject({
    result: { revoked: true },
  });

  expect(await ledger.find(identity('check'))).toBeUndefined();
  expect(await ledger.find(identity('login'))).toBeDefined();
  await expect(launchCheck(host)).resolves.toMatchObject({ ok: false });
});

it('一次撤销两份；再撤一次也成功（幂等）', async () => {
  const host = await hostWithWorker();
  const ledger = createProcessGrantLedger(host.process.docs);
  const both = [
    { requestId: 'check', executableId: 'worker' },
    { requestId: 'login', executableId: 'worker' },
  ];

  expect(await revoke(host, both)).toMatchObject({ result: { revoked: true } });
  expect(await revoke(host, both)).toMatchObject({ result: { revoked: true } });

  expect(await ledger.find(identity('check'))).toBeUndefined();
  expect(await ledger.find(identity('login'))).toBeUndefined();
});

it('清单没声明的组合、多余字段、空请求：请求无效，什么也不撤', async () => {
  const host = await hostWithWorker();
  const ledger = createProcessGrantLedger(host.process.docs);

  for (const requests of [
    [{ requestId: 'check', executableId: 'other' }],
    [{ requestId: 'check', executableId: 'worker', command: 'worker' }],
    [],
  ]) {
    expect(await revoke(host, requests)).toMatchObject({ error: { code: -32602 } });
  }
  expect(await ledger.find(identity('check'))).toBeDefined();
});
