/**
 * 授权预览、确认与执行对入口绑定口径一致：预览与账本记入口路径（符号链接不解开），插件包
 * 更新、入口换指向之后授权仍然有效、执行启动的是入口本身；清单权限扩大时要求重新授权；
 * 部署上限没声明入口绑定时预览即拒绝；撤销覆盖所有包摘要。
 */
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { expect, it } from 'vitest';
import type { ProcessPermissionsV1, ToposPluginManifest } from '@topos/plugin-contract';
import { createProcessGrantLedger } from '@topos/plugin-node-api/node';
import type { PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';

import { confirmProcessGrants, previewProcessGrants } from '@/process-grant-rpc.js';
import {
  installHostProcessPolicy,
  launchHostPluginProcess,
  revokeHostProcessGrant,
} from '@/host-process-policy-wire.js';
import { ToposHost } from '@/host.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';

import { tempHome } from './support.js';

const FIRST = `sha256:${'a'.repeat(64)}` as const;
const SECOND = `sha256:${'c'.repeat(64)}` as const;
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
const plugin = { id: 'fixture.process', version: '1.0.0', generation: 1 } as const;
const request = [{ requestId: 'check', executableId: 'worker', command: 'worker' }];

interface Release {
  readonly digest: `sha256:${string}`;
  readonly permissions?: ProcessPermissionsV1;
  readonly ceilingBinding?: 'entry' | undefined;
}

function catalogOf(release: Release): PluginRuntimeCatalogEntry {
  return {
    manifest: {
      id: plugin.id,
      version: plugin.version,
      protocol: { major: 1, minor: 18 },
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
                binding: 'entry',
                permissions: release.permissions ?? permissions,
              },
            ],
          },
        ],
      },
    } as unknown as ToposPluginManifest,
    source: 'bundled',
    packageRoot: '/fixture',
    digest: release.digest,
    nativeCapabilities: ['process'],
    state: 'active',
  } as PluginRuntimeCatalogEntry;
}

/** 同一份数据目录上按某个发行版本起宿主；入口在 HOME 下的版本管理器目录，PATH 里没有它。 */
async function hostOf(home: string, osHome: string, release: Release, launched: string[]) {
  const host = new ToposHost({
    home,
    userId: 'local',
    homedir: osHome,
    env: { HOME: osHome, PATH: '/usr/bin:/bin' },
  });
  installPluginCatalog(host, [catalogOf(release)]);
  installHostProcessPolicy(host, {
    deployment: {
      version: 1,
      executables: [
        {
          plugin: { id: plugin.id, packageDigest: release.digest },
          requestId: 'check',
          executableId: 'worker',
          source: 'system',
          ...(release.ceilingBinding === undefined ? {} : { binding: release.ceilingBinding }),
          permissions: release.permissions ?? permissions,
        },
      ],
    },
    backend: {
      launch: async (_authorized, launch) => {
        launched.push(launch.command);
        return {
          exited: Promise.resolve({ code: 0 }),
          write: async () => undefined,
          end: () => undefined,
          stop: async () => undefined,
        };
      },
    },
  });
  return host;
}

async function installed() {
  const osHome = await mkdtemp(path.join(tmpdir(), 'topos-entry-grant-'));
  const bin = path.join(osHome, '.nvm', 'versions', 'node', 'v24.1.0', 'bin');
  for (const version of ['1', '2']) {
    const file = path.join(osHome, 'store', version, 'worker');
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, `#!/bin/sh\necho ${version}\n`);
    await chmod(file, 0o755);
  }
  await mkdir(bin, { recursive: true });
  const entry = path.join(bin, 'worker');
  await symlink(path.join(osHome, 'store', '1', 'worker'), entry);
  /** 自动更新：入口改指向新版本，旧版本目录被清理。 */
  const update = async () => {
    await rm(entry);
    await symlink(path.join(osHome, 'store', '2', 'worker'), entry);
    await rm(path.join(osHome, 'store', '1'), { recursive: true });
  };
  return { home: await tempHome(), osHome, entry, update };
}

function launchOn(host: ToposHost) {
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
      inheritEnvKeys: ['PATH'],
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

it('预览与账本记入口路径；插件与程序都更新后授权仍有效，执行启动入口本身', async () => {
  const { home, osHome, entry, update } = await installed();
  const launched: string[] = [];
  const first = await hostOf(home, osHome, { digest: FIRST, ceilingBinding: 'entry' }, launched);

  const preview = await previewProcessGrants(first, plugin.id, request);
  expect(preview.offers[0]).toMatchObject({ path: entry, binding: 'entry', alreadyGranted: false });
  await confirmProcessGrants(first, preview.token);
  await first.dispose();

  await update();
  const second = await hostOf(home, osHome, { digest: SECOND, ceilingBinding: 'entry' }, launched);
  const again = await previewProcessGrants(second, plugin.id, request);

  expect(again).toMatchObject({ token: '', offers: [{ path: entry, alreadyGranted: true }] });
  expect(await launchOn(second)).toMatchObject({ ok: true });
  expect(launched).toEqual([entry]);
  await second.dispose();
});

it('清单权限扩大时要求重新授权，确认后旧授权被替换', async () => {
  const { home, osHome } = await installed();
  const first = await hostOf(home, osHome, { digest: FIRST, ceilingBinding: 'entry' }, []);
  await confirmProcessGrants(first, (await previewProcessGrants(first, plugin.id, request)).token);
  await first.dispose();
  const widened = {
    ...permissions,
    args: { ...permissions.args, fixedPrefixes: [['--version'], ['serve']] },
  };
  const second = await hostOf(
    home,
    osHome,
    { digest: SECOND, ceilingBinding: 'entry', permissions: widened },
    [],
  );

  expect(await launchOn(second)).toMatchObject({ ok: false, code: 'grant-missing-or-stale' });
  const preview = await previewProcessGrants(second, plugin.id, request);
  expect(preview.offers[0]?.alreadyGranted).toBe(false);
  await confirmProcessGrants(second, preview.token);

  expect(await launchOn(second)).toMatchObject({ ok: true });
  const ledger = createProcessGrantLedger(second.process.docs);
  expect(
    await ledger.find({ plugin: { id: plugin.id, packageDigest: FIRST }, ...request[0]! }),
  ).toBeUndefined();
  await second.dispose();
});

it('部署上限没有声明入口绑定：预览即拒绝', async () => {
  const { home, osHome } = await installed();
  const host = await hostOf(home, osHome, { digest: FIRST }, []);

  await expect(previewProcessGrants(host, plugin.id, request)).rejects.toMatchObject({
    code: 'PROCESS_GRANT_INVALID',
  });
  await host.dispose();
});

it('撤销覆盖旧包摘要下签发的授权', async () => {
  const { home, osHome } = await installed();
  const first = await hostOf(home, osHome, { digest: FIRST, ceilingBinding: 'entry' }, []);
  await confirmProcessGrants(first, (await previewProcessGrants(first, plugin.id, request)).token);
  await first.dispose();
  const second = await hostOf(home, osHome, { digest: SECOND, ceilingBinding: 'entry' }, []);

  await revokeHostProcessGrant(second, {
    plugin: { id: plugin.id, packageDigest: SECOND },
    requestId: 'check',
    executableId: 'worker',
  });

  expect(await launchOn(second)).toMatchObject({ ok: false, code: 'grant-missing-or-revoked' });
  await second.dispose();
});
