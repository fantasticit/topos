/**
 * 随发行物目录的结构核对（`topos-bundled-catalog-trust`）。
 *
 * 守两件事：`'structural'` 下**一次内容摘要都不算**（用注入的摘要桩计数，不靠计时）；
 * 不读字节也照样拦得住的结构错配仍被拒绝。缺省 `'full'` 的篡改拒绝同在此处对照。
 */
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { ToposPluginManifest } from '@topos/plugin-contract';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  loadBundledPluginCandidates,
  pluginPackageDigest,
  type BundledPluginCatalog,
} from '@/index.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function manifest(id: string, migration: boolean): ToposPluginManifest {
  return {
    id,
    version: '1.0.0',
    protocol: { major: 1, minor: 0 },
    runtime: { entry: 'dist/plugin.js' },
    ...(migration
      ? {
          migration: {
            entry: 'dist/migrate.js',
            legacySources: [],
            targets: [],
          },
        }
      : {}),
    capability: {
      key: id.replace(/\W/gu, '-'),
      title: '结构夹具',
      description: '验证随发行物目录的结构核对。',
      defaultEnabled: true,
      dependencies: [],
      requires: [],
      modelSlots: [],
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
  } as ToposPluginManifest;
}

interface Fixture {
  readonly catalogRoot: string;
  readonly catalog: BundledPluginCatalog;
  /** 第 i 个插件包的绝对路径。 */
  packageRootOf(index: number): string;
}

/** 与 `stageWorkspaceBundledPluginCatalog` 同形：`packages/<pluginKey>/<摘要十六进制>` + `node_modules`。 */
async function contentAddressedCatalog(count = 2, migration = false): Promise<Fixture> {
  const catalogRoot = await mkdtemp(path.join(os.tmpdir(), 'topos-bundled-structure-'));
  roots.push(catalogRoot);
  await mkdir(path.join(catalogRoot, 'node_modules', 'dep'), { recursive: true });
  await writeFile(path.join(catalogRoot, 'node_modules', 'dep', 'index.js'), 'export {};');
  const entries: BundledPluginCatalog['entries'][number][] = [];
  for (let index = 0; index < count; index += 1) {
    const pluginKey = `p_fixture_${String(index)}`;
    const staging = path.join(catalogRoot, 'packages', pluginKey, '.staging');
    await mkdir(path.join(staging, 'dist'), { recursive: true });
    await writeFile(path.join(staging, 'package.json'), '{}');
    await writeFile(path.join(staging, 'dist', 'plugin.js'), `export default ${String(index)};`);
    if (migration) {
      await writeFile(path.join(staging, 'dist', 'migrate.js'), 'export default {};');
    }
    const digest = await pluginPackageDigest(staging);
    const relative = path.posix.join('packages', pluginKey, digest.slice('sha256:'.length));
    await rename(staging, path.join(catalogRoot, relative));
    entries.push({
      manifest: manifest(`@fixture/structure-${String(index)}`, migration),
      packageRoot: relative,
      digest,
      pluginKey,
      policy: { trusted: true, removable: false, nativeCapabilities: [] },
      dependencyClosure: [],
    });
  }
  const catalog: BundledPluginCatalog = {
    version: 1,
    profile: 'desktop',
    entries,
    runtimeDependencies: {
      root: 'node_modules',
      digest: await pluginPackageDigest(path.join(catalogRoot, 'node_modules')),
    },
  };
  return {
    catalogRoot,
    catalog,
    packageRootOf: (index) => path.join(catalogRoot, entries[index]!.packageRoot),
  };
}

function importStub() {
  return vi.fn(async () => ({ default: { activate: vi.fn() } }));
}

describe('随发行物目录：结构核对代替逐字节摘要', () => {
  it('结构模式下一次内容摘要都不算，全部插件照常成为候选', async () => {
    const { catalogRoot, catalog } = await contentAddressedCatalog(3);
    const packageDigest = vi.fn(pluginPackageDigest);

    const result = await loadBundledPluginCandidates(catalog, catalogRoot, {
      importModule: importStub(),
      contentVerification: 'structural',
      packageDigest,
    });

    expect(result.rejected).toEqual([]);
    expect(result.candidates.map((one) => one.manifest.id)).toEqual([
      '@fixture/structure-0',
      '@fixture/structure-1',
      '@fixture/structure-2',
    ]);
    expect(packageDigest).not.toHaveBeenCalled();
  });

  it('缺省仍是全量：每个插件包与生产依赖根各算一次摘要', async () => {
    const { catalogRoot, catalog } = await contentAddressedCatalog(3);
    const packageDigest = vi.fn(pluginPackageDigest);

    const result = await loadBundledPluginCandidates(catalog, catalogRoot, {
      importModule: importStub(),
      packageDigest,
    });

    expect(result.rejected).toEqual([]);
    expect(packageDigest).toHaveBeenCalledTimes(4);
  });

  it('全量模式下篡改一个字节仍被拒绝；结构模式下同一份目录照常放行', async () => {
    const { catalogRoot, catalog, packageRootOf } = await contentAddressedCatalog(2);
    await writeFile(path.join(packageRootOf(1), 'dist', 'plugin.js'), 'export default 9;');

    const full = await loadBundledPluginCandidates(catalog, catalogRoot, {
      importModule: importStub(),
      contentVerification: 'full',
    });
    const structural = await loadBundledPluginCandidates(catalog, catalogRoot, {
      importModule: importStub(),
      contentVerification: 'structural',
    });

    expect(full.rejected.map((one) => [one.pluginId, one.code])).toEqual([
      ['@fixture/structure-1', 'PLUGIN_DIGEST_MISMATCH'],
    ]);
    expect(full.candidates.map((one) => one.manifest.id)).toEqual(['@fixture/structure-0']);
    expect(structural.rejected).toEqual([]);
  });

  it('内容寻址目录名与清单摘要不一致时拒绝，且不执行入口', async () => {
    const { catalogRoot, catalog } = await contentAddressedCatalog(2);
    const [first, second] = catalog.entries;
    const otherDigest = `sha256:${'0'.repeat(64)}`;
    const importModule = importStub();

    const result = await loadBundledPluginCandidates(
      { ...catalog, entries: [{ ...first!, digest: otherDigest }, second!] },
      catalogRoot,
      { importModule, contentVerification: 'structural' },
    );

    expect(result.rejected.map((one) => [one.pluginId, one.code])).toEqual([
      ['@fixture/structure-0', 'PLUGIN_PACKAGE_LAYOUT_INVALID'],
    ]);
    expect(result.candidates.map((one) => one.manifest.id)).toEqual(['@fixture/structure-1']);
    expect(importModule).not.toHaveBeenCalled();
  });

  it('包根不在 packages/<pluginKey>/ 之下时拒绝', async () => {
    const { catalogRoot, catalog } = await contentAddressedCatalog(1);
    const [entry] = catalog.entries;

    const result = await loadBundledPluginCandidates(
      { ...catalog, entries: [{ ...entry!, pluginKey: 'p_someone_else' }] },
      catalogRoot,
      { importModule: importStub(), contentVerification: 'structural' },
    );

    expect(result.rejected.map((one) => one.code)).toEqual(['PLUGIN_PACKAGE_LAYOUT_INVALID']);
  });

  it('包目录整个不见了时拒绝', async () => {
    const { catalogRoot, catalog, packageRootOf } = await contentAddressedCatalog(2);
    await rm(packageRootOf(0), { recursive: true });

    const result = await loadBundledPluginCandidates(catalog, catalogRoot, {
      importModule: importStub(),
      contentVerification: 'structural',
    });

    expect(result.rejected.map((one) => [one.pluginId, one.code])).toEqual([
      ['@fixture/structure-0', 'PLUGIN_PACKAGE_LAYOUT_INVALID'],
    ]);
  });

  it('运行入口缺失时拒绝', async () => {
    const { catalogRoot, catalog, packageRootOf } = await contentAddressedCatalog(2);
    await rm(path.join(packageRootOf(1), 'dist', 'plugin.js'));

    const result = await loadBundledPluginCandidates(catalog, catalogRoot, {
      importModule: importStub(),
      contentVerification: 'structural',
    });

    expect(result.rejected.map((one) => [one.pluginId, one.code])).toEqual([
      ['@fixture/structure-1', 'PLUGIN_ENTRY_INVALID'],
    ]);
  });

  it('声明了的迁移入口缺失时拒绝', async () => {
    const { catalogRoot, catalog, packageRootOf } = await contentAddressedCatalog(1, true);
    await rm(path.join(packageRootOf(0), 'dist', 'migrate.js'));

    const result = await loadBundledPluginCandidates(catalog, catalogRoot, {
      importModule: importStub(),
      contentVerification: 'structural',
    });

    expect(result.rejected.map((one) => one.code)).toEqual(['PLUGIN_ENTRY_INVALID']);
  });

  it('生产依赖根不见了时全部插件拒绝', async () => {
    const { catalogRoot, catalog } = await contentAddressedCatalog(2);
    await rm(path.join(catalogRoot, 'node_modules'), { recursive: true });

    const result = await loadBundledPluginCandidates(catalog, catalogRoot, {
      importModule: importStub(),
      contentVerification: 'structural',
    });

    expect(result.candidates).toEqual([]);
    expect(result.rejected.map((one) => one.code)).toEqual([
      'PLUGIN_DEPENDENCY_ROOT_VIOLATION',
      'PLUGIN_DEPENDENCY_ROOT_VIOLATION',
    ]);
  });
});
