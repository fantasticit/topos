import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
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
  const { rm } = await import('node:fs/promises');
  await Promise.all(
    roots.splice(0).map(async (root) => rm(root, { recursive: true, force: true })),
  );
});

function manifest(): ToposPluginManifest {
  return {
    id: '@fixture/bundled',
    version: '1.0.0',
    protocol: { major: 1, minor: 0 },
    runtime: { entry: 'dist/plugin.js' },
    capability: {
      key: 'catalog-fixture',
      title: '目录夹具',
      description: '验证 bundled 入口。',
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
  };
}

async function fixture(): Promise<{
  readonly catalogRoot: string;
  readonly packageRoot: string;
  readonly catalog: BundledPluginCatalog;
}> {
  const catalogRoot = await mkdtemp(path.join(os.tmpdir(), 'topos-bundled-'));
  roots.push(catalogRoot);
  const packageRoot = path.join(catalogRoot, 'packages', 'fixture');
  await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
  await writeFile(path.join(packageRoot, 'package.json'), '{}');
  await writeFile(path.join(packageRoot, 'dist', 'plugin.js'), 'export default {};');
  const digest = await pluginPackageDigest(packageRoot);
  return {
    catalogRoot,
    packageRoot,
    catalog: {
      version: 1,
      profile: 'desktop',
      entries: [
        {
          manifest: manifest(),
          packageRoot,
          digest,
          pluginKey: 'fixture',
          policy: { trusted: true, removable: false, nativeCapabilities: [] },
          dependencyClosure: [],
        },
      ],
    },
  };
}

describe('bundled plugin loader', () => {
  it('摘要验证后才把 catalog 入口变成统一候选', async () => {
    const { catalogRoot, catalog } = await fixture();
    const module = { activate: vi.fn() };
    const importModule = vi.fn(async () => ({ default: module }));

    const result = await loadBundledPluginCandidates(catalog, catalogRoot, { importModule });

    expect(result.rejected).toEqual([]);
    expect(result.candidates).toHaveLength(1);
    await expect(result.candidates[0]?.load()).resolves.toBe(module);
    expect(importModule).toHaveBeenCalledTimes(1);
  });

  it('目录根外与摘要失配的包均拒绝且不执行入口', async () => {
    const { catalogRoot, packageRoot, catalog } = await fixture();
    const importModule = vi.fn();
    const entry = catalog.entries[0];
    if (entry === undefined) {
      throw new Error('测试目录缺少插件条目。');
    }
    const outside = {
      ...entry,
      packageRoot: path.dirname(catalogRoot),
    };
    const changed = {
      ...entry,
      packageRoot,
      digest: 'sha256:changed',
    };

    const result = await loadBundledPluginCandidates(
      { ...catalog, entries: [outside, changed] },
      catalogRoot,
      { importModule },
    );

    expect(result.candidates).toEqual([]);
    expect(result.rejected.map((one) => one.code)).toEqual([
      'PLUGIN_CATALOG_ROOT_VIOLATION',
      'PLUGIN_DIGEST_MISMATCH',
    ]);
    expect(importModule).not.toHaveBeenCalled();
  });

  it('bundled 候选只暴露行为入口，不再带任何历史兼容 loader', async () => {
    const { catalogRoot, catalog } = await fixture();
    const importModule = vi.fn(async (specifier: string) => ({ specifier }));

    const result = await loadBundledPluginCandidates(catalog, catalogRoot, { importModule });

    expect(result.rejected).toEqual([]);
    const candidate = result.candidates[0]!;
    expect(Reflect.ownKeys(candidate)).not.toContain('compatArtifact');
    expect(Object.getOwnPropertySymbols(candidate)).toEqual([]);
    expect(
      Reflect.ownKeys(candidate).filter((key) => typeof Reflect.get(candidate, key) === 'function'),
    ).toEqual(['load', 'loadExpertPackageMigration']);
    expect(importModule).not.toHaveBeenCalled();
  });
});

describe('目录装载期的能力声明校验', () => {
  function withCapability(
    catalog: BundledPluginCatalog,
    id: string,
    capability: Partial<ToposPluginManifest['capability']>,
  ): BundledPluginCatalog['entries'][number] {
    const [entry] = catalog.entries;
    if (entry === undefined) {
      throw new Error('夹具缺少条目');
    }
    return {
      ...entry,
      manifest: {
        ...entry.manifest,
        id,
        capability: { ...entry.manifest.capability, ...capability },
      },
    };
  }

  async function load(
    catalogRoot: string,
    catalog: BundledPluginCatalog,
    entries: BundledPluginCatalog['entries'],
  ) {
    const importModule = vi.fn(async () => ({ default: { activate: vi.fn() } }));
    return {
      importModule,
      result: await loadBundledPluginCandidates({ ...catalog, entries }, catalogRoot, {
        importModule,
      }),
    };
  }

  it('两个插件共用一个能力键或环境键时一并拒绝，不按目录顺序择一', async () => {
    const { catalogRoot, catalog } = await fixture();
    const { result } = await load(catalogRoot, catalog, [
      withCapability(catalog, '@fixture/a', { key: 'shared' }),
      withCapability(catalog, '@fixture/b', { key: 'shared' }),
      withCapability(catalog, '@fixture/c', { key: 'c', environmentKey: 'FIXTURE_SHARED' }),
      withCapability(catalog, '@fixture/d', { key: 'd', environmentKey: 'FIXTURE_SHARED' }),
      withCapability(catalog, '@fixture/e', { key: 'e', environmentKey: 'FIXTURE_E' }),
    ]);

    expect(result.candidates.map((one) => one.manifest.id)).toEqual(['@fixture/e']);
    expect(result.rejected.map((one) => [one.pluginId, one.code])).toEqual([
      ['@fixture/a', 'PLUGIN_MANIFEST_INVALID'],
      ['@fixture/b', 'PLUGIN_MANIFEST_INVALID'],
      ['@fixture/c', 'PLUGIN_MANIFEST_INVALID'],
      ['@fixture/d', 'PLUGIN_MANIFEST_INVALID'],
    ]);
  });

  it('模型槽声明不合法的插件在装载期拒绝，其余照常', async () => {
    const { catalogRoot, catalog } = await fixture();
    const valid = {
      key: 'fixture.model',
      title: '合成模型',
      requirements: { anyOf: [{ purpose: 'chat' }] },
    };
    const invalid = [
      null,
      {},
      { ...valid, requirements: {} },
      { ...valid, requirements: { anyOf: [] } },
      { ...valid, key: ' ' },
      { ...valid, title: '' },
      { ...valid, hint: '' },
    ];
    const { result } = await load(catalogRoot, catalog, [
      withCapability(catalog, '@fixture/ok', { key: 'ok', modelSlots: [valid] }),
      ...invalid.map((slot, index) =>
        withCapability(catalog, `@fixture/bad-${String(index)}`, {
          key: `bad-${String(index)}`,
          modelSlots: [slot],
        }),
      ),
    ]);

    expect(result.candidates.map((one) => one.manifest.id)).toEqual(['@fixture/ok']);
    expect(result.rejected).toHaveLength(invalid.length);
    expect(result.rejected.every((one) => one.code === 'PLUGIN_MANIFEST_INVALID')).toBe(true);
  });
});
