import { chmod, mkdir, mkdtemp, realpath, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { expect, it } from 'vitest';
import type { ProcessPermissionsV1, ToposPluginManifest } from '@topos/plugin-contract';
import { createProcessGrantLedger } from '@topos/plugin-node-api/node';
import type { PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';

import { createDesktopHost } from '@/main.js';
import { dispatchControl } from '@/control.js';
import {
  cancelProcessGrants,
  confirmProcessGrants,
  previewProcessGrants,
} from '@/process-grant-rpc.js';
import { launchHostPluginProcess } from '@/host-process-policy-wire.js';
import { installHostProcessPolicy } from '@/host-process-policy-wire.js';
import { ToposHost } from '@/host.js';
import { setHostEnvironmentSettled } from '@/host-environment-settled.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';

import { tempHome } from './support.js';

const digest = `sha256:${'a'.repeat(64)}` as const;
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

function catalog(): PluginRuntimeCatalogEntry {
  return {
    manifest: {
      id: 'fixture.process',
      version: '1.0.0',
      protocol: { major: 1, minor: 0 },
      runtime: {
        entry: './dist/plugin.js',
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
                permissions,
              },
            ],
          },
          {
            id: 'process',
            version: 1,
            requestId: 'task',
            executables: [
              {
                id: 'worker2',
                source: 'system',
                commandNames: ['worker2'],
                userSelected: true,
                permissions,
              },
            ],
          },
        ],
      },
    } as unknown as ToposPluginManifest,
    source: 'bundled',
    packageRoot: '/fixture',
    digest,
    nativeCapabilities: ['process'],
    state: 'active',
  } as PluginRuntimeCatalogEntry;
}

it('用户确认前不写 grant；确认后只签发预览中的绝对路径与摘要', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'topos-process-grant-'));
  const command = path.join(directory, 'worker');
  await writeFile(command, '#!/bin/sh\nexit 0\n');
  await chmod(command, 0o755);
  let launchedPath: string | undefined;
  const host = createDesktopHost(
    { home: await tempHome(), userId: 'local' },
    {
      pluginCatalog: [catalog()],
      processPolicy: {
        deployment: {
          version: 1,
          executables: [
            {
              plugin: { id: 'fixture.process', packageDigest: digest },
              requestId: 'check',
              executableId: 'worker',
              source: 'system',
              permissions,
            },
          ],
        },
        backend: {
          launch: async (_authorized, launch) => {
            launchedPath = launch.command;
            return {
              exited: Promise.resolve({ code: 0 }),
              write: async () => undefined,
              end: () => undefined,
              stop: async () => undefined,
            };
          },
        },
      },
    },
  );
  const request = [{ requestId: 'check', executableId: 'worker', command }];
  const offer = await previewProcessGrants(host, 'fixture.process', request);
  for (let index = 0; index < 40; index += 1) {
    const cancelled = await previewProcessGrants(host, 'fixture.process', request);
    if (index === 0) {
      expect(
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 9,
          method: 'plugin.process-grants.cancel',
          params: { token: cancelled.token },
        }),
      ).toMatchObject({ result: { cancelled: true } });
    } else {
      cancelProcessGrants(host, cancelled.token);
    }
  }
  expect(
    await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 7,
      method: 'plugin.process-grants.preview',
      params: { pluginId: 'fixture.process', requests: request },
    }),
  ).toMatchObject({
    result: { offers: [{ path: await realpath(command) }] },
  });
  const ledger = createProcessGrantLedger(host.process.docs);
  const identity = {
    plugin: { id: 'fixture.process', packageDigest: digest },
    requestId: 'check',
    executableId: 'worker',
  };
  expect(await ledger.find(identity)).toBeUndefined();
  const canonical = await realpath(command);
  expect(offer.offers[0]).toMatchObject({ path: canonical, alreadyGranted: false });
  expect(
    await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 8,
      method: 'plugin.process-grants.confirm',
      params: { token: offer.token },
    }),
  ).toMatchObject({ result: { accepted: true } });
  expect(await ledger.find(identity)).toMatchObject({
    executable: { path: canonical, sha256: offer.offers[0]?.sha256 },
  });
  const plugin = { id: 'fixture.process', version: '1.0.0', generation: 1 } as const;
  const scope = {
    assertActive: () => ({ plugin, kind: 'user' as const, id: 'local', epoch: 1 }),
    onInvalidate: () => () => undefined,
  };
  const launched = await launchHostPluginProcess(host, {
    plugin,
    scope,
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
  expect(launched).toMatchObject({ ok: true });
  expect(launchedPath).toBe(canonical);
  for (let index = 0; index < 40; index += 1) {
    const granted = await previewProcessGrants(host, 'fixture.process', request);
    expect(granted.token).toBe('');
    expect(granted.offers[0]?.alreadyGranted).toBe(true);
  }
  await expect(confirmProcessGrants(host, offer.token)).rejects.toThrow('过期');
});

it('程序在确认前变更时拒绝签发', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'topos-process-grant-'));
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
          executables: [
            {
              plugin: { id: 'fixture.process', packageDigest: digest },
              requestId: 'check',
              executableId: 'worker',
              source: 'system',
              permissions,
            },
          ],
        },
        backend: {
          launch: async () => {
            throw new Error('不应启动进程');
          },
        },
      },
    },
  );
  const offer = await previewProcessGrants(host, 'fixture.process', [
    { requestId: 'check', executableId: 'worker', command },
  ]);
  await writeFile(command, '#!/bin/sh\nexit 1\n');
  await expect(confirmProcessGrants(host, offer.token)).rejects.toThrow('发生变化');
});

it('图形界面 PATH 缺少本机 CLI 时仍能发现用户目录中的程序', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'topos-program-home-'));
  const bin = path.join(directory, '.local', 'bin');
  await mkdir(bin, { recursive: true });
  const command = path.join(bin, 'worker');
  await writeFile(command, '#!/bin/sh\nexit 0\n');
  await chmod(command, 0o755);
  const host = new ToposHost({
    home: await tempHome(),
    userId: 'local',
    homedir: directory,
    env: { HOME: directory, PATH: '/nonexistent' },
  });
  installPluginCatalog(host, [catalog()]);
  installHostProcessPolicy(host, {
    deployment: {
      version: 1,
      executables: [
        {
          plugin: { id: 'fixture.process', packageDigest: digest },
          requestId: 'check',
          executableId: 'worker',
          source: 'system',
          permissions,
        },
      ],
    },
    backend: {
      launch: async () => {
        throw new Error('不应启动进程');
      },
    },
  });
  const offer = await previewProcessGrants(host, 'fixture.process', [
    { requestId: 'check', executableId: 'worker', command: 'worker' },
  ]);
  expect(offer.offers[0]?.path).toBe(await realpath(command));
  await host.dispose();
});

function deploymentOnlyHost(options: {
  readonly homedir: string;
  readonly env: Record<string, string | undefined>;
  readonly environmentSettled?: Promise<void>;
}): Promise<ToposHost> {
  return tempHome().then((home) => {
    const { environmentSettled, ...rest } = options;
    const host = new ToposHost({ home, userId: 'local', ...rest });
    if (environmentSettled !== undefined) {
      setHostEnvironmentSettled(host, environmentSettled);
    }
    installPluginCatalog(host, [catalog()]);
    installHostProcessPolicy(host, {
      deployment: {
        version: 1,
        executables: [
          {
            plugin: { id: 'fixture.process', packageDigest: digest },
            requestId: 'check',
            executableId: 'worker',
            source: 'system',
            permissions,
          },
        ],
      },
      backend: {
        launch: async () => {
          throw new Error('不应启动进程');
        },
      },
    });
    return host;
  });
}

it('PATH 不含版本管理器目录时按统一落点找到程序，授权仍记解开后的程序文件', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'topos-program-versioned-'));
  const bin = path.join(directory, '.nvm', 'versions', 'node', 'v24.1.0', 'bin');
  await mkdir(path.join(directory, 'store'), { recursive: true });
  const target = path.join(directory, 'store', 'worker.js');
  await writeFile(target, '#!/bin/sh\nexit 0\n');
  await chmod(target, 0o755);
  await mkdir(bin, { recursive: true });
  await symlink(target, path.join(bin, 'worker'));
  const host = await deploymentOnlyHost({
    homedir: directory,
    env: { HOME: directory, PATH: '/nonexistent' },
  });

  const offer = await previewProcessGrants(host, 'fixture.process', [
    { requestId: 'check', executableId: 'worker', command: 'worker' },
  ]);

  expect(offer.offers[0]?.path).toBe(await realpath(target));
  await host.dispose();
});

it('冷启动时先等宿主回填完用户 PATH，再按命令名查找', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'topos-program-hydrate-'));
  const bin = path.join(directory, 'shell-only', 'bin');
  await mkdir(bin, { recursive: true });
  const command = path.join(bin, 'worker');
  await writeFile(command, '#!/bin/sh\nexit 0\n');
  await chmod(command, 0o755);
  let settle!: () => void;
  const environmentSettled = new Promise<void>((resolve) => {
    settle = resolve;
  });
  const env: Record<string, string | undefined> = { HOME: directory, PATH: '/nonexistent' };
  const host = await deploymentOnlyHost({ homedir: directory, env, environmentSettled });

  const previewing = previewProcessGrants(host, 'fixture.process', [
    { requestId: 'check', executableId: 'worker', command: 'worker' },
  ]);
  env.PATH = `${bin}:/nonexistent`;
  settle();

  expect((await previewing).offers[0]?.path).toBe(await realpath(command));
  await host.dispose();
});

it('多项程序中后一项变化时，前一项也不签发', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'topos-process-batch-'));
  const first = path.join(directory, 'worker');
  const second = path.join(directory, 'worker2');
  await writeFile(first, '#!/bin/sh\nexit 0\n');
  await writeFile(second, '#!/bin/sh\nexit 0\n');
  await chmod(first, 0o755);
  await chmod(second, 0o755);
  const host = createDesktopHost(
    { home: await tempHome(), userId: 'local' },
    {
      pluginCatalog: [catalog()],
      processPolicy: {
        deployment: {
          version: 1,
          executables: [
            {
              plugin: { id: 'fixture.process', packageDigest: digest },
              requestId: 'check',
              executableId: 'worker',
              source: 'system',
              permissions,
            },
            {
              plugin: { id: 'fixture.process', packageDigest: digest },
              requestId: 'task',
              executableId: 'worker2',
              source: 'system',
              permissions,
            },
          ],
        },
        backend: {
          launch: async () => {
            throw new Error('不应启动进程');
          },
        },
      },
    },
  );
  const offer = await previewProcessGrants(host, 'fixture.process', [
    { requestId: 'check', executableId: 'worker', command: first },
    { requestId: 'task', executableId: 'worker2', command: second },
  ]);
  await writeFile(second, '#!/bin/sh\nexit 1\n');
  await expect(confirmProcessGrants(host, offer.token)).rejects.toThrow('发生变化');
  expect(
    await createProcessGrantLedger(host.process.docs).find({
      plugin: { id: 'fixture.process', packageDigest: digest },
      requestId: 'check',
      executableId: 'worker',
    }),
  ).toBeUndefined();
  await host.dispose();
});

it('按命令名找不到程序时给出独立稳定码，请求本身不合法时仍是请求无效', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'topos-program-missing-'));
  const host = new ToposHost({
    home: await tempHome(),
    userId: 'local',
    homedir: directory,
    env: { HOME: directory, PATH: '/nonexistent' },
  });
  installPluginCatalog(host, [catalog()]);
  installHostProcessPolicy(host, {
    deployment: {
      version: 1,
      executables: [
        {
          plugin: { id: 'fixture.process', packageDigest: digest },
          requestId: 'check',
          executableId: 'worker',
          source: 'system',
          permissions,
        },
      ],
    },
    backend: {
      launch: async () => {
        throw new Error('不应启动进程');
      },
    },
  });
  await expect(
    previewProcessGrants(host, 'fixture.process', [
      { requestId: 'check', executableId: 'worker', command: 'worker' },
    ]),
  ).rejects.toMatchObject({ code: 'PROCESS_EXECUTABLE_NOT_FOUND' });
  await expect(
    previewProcessGrants(host, 'fixture.process', [
      { requestId: 'check', executableId: 'worker', command: 'not-declared' },
    ]),
  ).rejects.toMatchObject({ code: 'PROCESS_GRANT_INVALID' });
  await host.dispose();
});
