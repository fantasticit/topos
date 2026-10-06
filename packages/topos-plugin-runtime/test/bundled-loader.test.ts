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

function manifest(withCompat = false): ToposPluginManifest {
  return {
    id: '@fixture/bundled',
    version: '1.0.0',
    protocol: { major: 1, minor: 0 },
    runtime: { entry: 'dist/plugin.js' },
    ...(withCompat
      ? {
          compat: {
            entry: 'dist/compat.js',
            version: '1.0.0',
            legacyEventVersions: ['1.0'],
            ownedLegacyEventTypes: ['legacy.fixture.event'],
            ownedLegacyToolIds: [],
          },
        }
      : {}),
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

async function fixture(compatSource?: string): Promise<{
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
  if (compatSource !== undefined) {
    await writeFile(path.join(packageRoot, 'dist', 'compat.js'), compatSource);
  }
  const digest = await pluginPackageDigest(packageRoot);
  return {
    catalogRoot,
    packageRoot,
    catalog: {
      version: 1,
      profile: 'desktop',
      entries: [
        {
          manifest: manifest(compatSource !== undefined),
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

  it('public bundled loader 只返回 capsule identity，不暴露未对账 loader', async () => {
    const { catalogRoot, catalog } = await fixture('export default { trusted: true };\n');
    const importModule = vi.fn(async (specifier: string) => ({ specifier }));

    const result = await loadBundledPluginCandidates(catalog, catalogRoot, { importModule });

    expect(result.rejected).toEqual([]);
    expect(result.candidates[0]?.compatArtifact).toEqual({
      version: '1.0.0',
      digest: expect.stringMatching(/^sha256:[a-f0-9]{64}$/u),
    });
    const candidate = result.candidates[0]!;
    expect(Reflect.ownKeys(candidate)).not.toContain('loadCompat');
    expect(Object.getOwnPropertySymbols(candidate)).toEqual([]);
    expect(
      Reflect.ownKeys(candidate).filter((key) => typeof Reflect.get(candidate, key) === 'function'),
    ).toEqual(['load', 'loadExpertPackageMigration']);
    expect(importModule).not.toHaveBeenCalled();
  });

  it('bundled capsule 的字符串代码攻击与 installed 一样在捕获期拒绝', async () => {
    const { catalogRoot, catalog } = await fixture(
      "export default globalThis.eval('({ trusted: false })');\n",
    );
    const importModule = vi.fn();

    const result = await loadBundledPluginCandidates(catalog, catalogRoot, { importModule });

    expect(result.candidates).toEqual([]);
    expect(result.rejected).toEqual([
      expect.objectContaining({
        code: 'PLUGIN_ENTRY_INVALID',
        reason: expect.stringMatching(/声明式数据/u),
      }),
    ]);
    expect(importModule).not.toHaveBeenCalled();
  });
});
