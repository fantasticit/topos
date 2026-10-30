/**
 * 随发行物插件目录的授信判据与接线（`openspec/changes/topos-bundled-catalog-trust`）。
 *
 * 判据只看位置；接线那一节走真实的 `startDaemon`，用「改过字节、结构完好」的目录区分
 * 两条路：全量会因摘要失配拒绝它，结构核对会放它过去。哪条路被走到，看插件贡献在不在。
 */
import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { pluginPackageDigest } from '@topos/plugin-runtime';

import { startDaemon, type DaemonHandle } from '@/main.js';
import {
  bundledCatalogVerificationOf,
  PLUGIN_CATALOG_VERIFY_ENV,
  shippedPluginCatalogRootOf,
} from '@/plugin-catalog-trust.js';

import { tempHome } from './support.js';

const dirs: string[] = [];
const running: DaemonHandle[] = [];

afterEach(async () => {
  for (const one of running.splice(0)) {
    await one.stop();
  }
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

describe('随发行物目录的判据', () => {
  it('包根的兄弟 plugin-catalog 即随发行物目录', () => {
    const moduleUrl = pathToFileURL(path.join('/opt', 'app', 'sidecar', 'dist', 'x.js')).href;

    expect(shippedPluginCatalogRootOf(moduleUrl)).toBe(path.resolve('/opt/app/plugin-catalog'));
  });

  it('规范化后同一目录走结构核对，经符号链接指过来的也算', async () => {
    const shipped = await tempDir('topos-shipped-');
    const alias = path.join(await tempDir('topos-alias-'), 'catalog');
    await symlink(shipped, alias, 'dir');

    expect(await bundledCatalogVerificationOf(shipped, shipped)).toBe('structural');
    expect(await bundledCatalogVerificationOf(alias, shipped)).toBe('structural');
  });

  it('别处的目录、不存在的目录一律全量', async () => {
    const shipped = await tempDir('topos-shipped-');
    const elsewhere = await tempDir('topos-elsewhere-');

    expect(await bundledCatalogVerificationOf(elsewhere, shipped)).toBe('full');
    expect(await bundledCatalogVerificationOf(path.join(shipped, 'missing'), shipped)).toBe('full');
    expect(await bundledCatalogVerificationOf(shipped, path.join(shipped, 'missing'))).toBe('full');
  });

  it('排障开关只认 full；其它值等于没设', async () => {
    const shipped = await tempDir('topos-shipped-');

    expect(
      await bundledCatalogVerificationOf(shipped, shipped, { [PLUGIN_CATALOG_VERIFY_ENV]: 'full' }),
    ).toBe('full');
    expect(
      await bundledCatalogVerificationOf(shipped, shipped, { [PLUGIN_CATALOG_VERIFY_ENV]: 'off' }),
    ).toBe('structural');
  });
});

const PLUGIN_SOURCE =
  "export function activate(registrar) { registrar.register('control', 'ping', { api: 'topos.platform-control.v1', methods: ['ping'], handle: async () => ({ ok: true }) }); }\n";

/** 内容寻址的目录，随后把入口改掉一个注释——结构完好、摘要失配。 */
async function tamperedContentAddressedCatalog(): Promise<string> {
  const root = await tempDir('topos-host-trust-catalog-');
  const id = '@fixture/host-trust';
  const pluginKey = `p_${Buffer.from(id).toString('base64url')}`;
  const staging = path.join(root, 'packages', pluginKey, '.staging');
  await mkdir(path.join(staging, 'dist'), { recursive: true });
  await writeFile(path.join(staging, 'dist', 'plugin.js'), PLUGIN_SOURCE);
  await mkdir(path.join(root, 'node_modules'));
  const digest = await pluginPackageDigest(staging);
  const packageRoot = path.posix.join('packages', pluginKey, digest.slice('sha256:'.length));
  await rename(staging, path.join(root, packageRoot));
  await writeFile(path.join(root, packageRoot, 'dist', 'plugin.js'), `// 改过\n${PLUGIN_SOURCE}`);
  const manifest = {
    id,
    version: '1.0.0',
    protocol: { major: 1, minor: 0 },
    runtime: { entry: 'dist/plugin.js' },
    capability: {
      key: 'host-trust-fixture',
      title: '授信接线夹具',
      description: '验证随发行物目录走结构核对。',
      defaultEnabled: true,
      dependencies: [],
      requires: [],
      modelSlots: [],
    },
    declares: {
      tools: [],
      prompts: [],
      controls: ['ping'],
      surfaces: [],
      appActions: [],
      events: [],
      interceptors: [],
      backgroundServices: [],
      providedSlots: [],
      consumedSlots: [],
    },
  };
  await writeFile(
    path.join(root, 'plugin-catalog.json'),
    JSON.stringify({
      version: 1,
      profile: 'fixture',
      entries: [
        {
          manifest,
          packageRoot,
          digest,
          pluginKey,
          policy: { trusted: true, removable: false, nativeCapabilities: [] },
          dependencyClosure: [],
        },
      ],
      runtimeDependencies: {
        root: 'node_modules',
        digest: await pluginPackageDigest(path.join(root, 'node_modules')),
      },
    }),
  );
  return root;
}

async function start(
  pluginCatalogRoot: string,
  shippedPluginCatalogRoot: string,
  env: Readonly<Record<string, string>> = {},
): Promise<DaemonHandle> {
  const home = await tempHome();
  dirs.push(home);
  const daemon = await startDaemon({
    target: { home, userId: 'local' },
    argv: [],
    env,
    stderr: { write: () => true },
    pluginCatalogRoot,
    shippedPluginCatalogRoot,
  });
  running.push(daemon);
  return daemon;
}

function pingRegistered(daemon: DaemonHandle): boolean {
  return daemon.plugins.registry.list('control').some((one) => one.id === 'ping');
}

describe('启动路径接线', () => {
  it('随发行物目录走结构核对：改过字节的插件照常激活', async () => {
    const catalog = await tamperedContentAddressedCatalog();

    const daemon = await start(catalog, catalog);

    expect(daemon.plugins.diagnostics).toEqual([]);
    expect(pingRegistered(daemon)).toBe(true);
  });

  it('别处的目录走全量：同一份目录因摘要失配被拒绝', async () => {
    const catalog = await tamperedContentAddressedCatalog();

    const daemon = await start(catalog, await tempDir('topos-other-shipped-'));

    expect(daemon.plugins.diagnostics.map((one) => one.code)).toEqual(['PLUGIN_DIGEST_MISMATCH']);
    expect(pingRegistered(daemon)).toBe(false);
  });

  it('排障开关让随发行物目录也走全量', async () => {
    const catalog = await tamperedContentAddressedCatalog();

    const daemon = await start(catalog, catalog, { [PLUGIN_CATALOG_VERIFY_ENV]: 'full' });

    expect(daemon.plugins.diagnostics.map((one) => one.code)).toEqual(['PLUGIN_DIGEST_MISMATCH']);
    expect(pingRegistered(daemon)).toBe(false);
  });
});
