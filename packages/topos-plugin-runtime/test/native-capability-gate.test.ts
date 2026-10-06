import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { ProcessCapabilityRequestV1, ToposPluginManifest } from '@topos/plugin-contract';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  loadBundledPluginCandidates,
  pluginPackageDigest,
  startPluginRuntimeHost,
  type BundledPluginCatalog,
} from '@/index.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const processRequest: ProcessCapabilityRequestV1 = {
  id: 'process',
  version: 1,
  requestId: 'worker',
  executables: [
    {
      id: 'worker',
      source: 'packaged',
      path: 'bin/worker',
      sha256: `sha256:${'a'.repeat(64)}`,
      permissions: {
        args: { fixedPrefixes: [[]], allowTrailing: false, maxCount: 0, maxBytes: 0 },
        env: { inheritKeys: [], literalKeys: [], secretSlots: [] },
        cwd: { kinds: ['plugin-data'] },
        network: false,
        gui: false,
        signals: ['terminate'],
        readyDeadlineMs: 1_000,
        health: 'process',
        restart: { maxAttempts: 0, windowMs: 0 },
      },
    },
  ],
};

function manifest(nativeCapabilities = [processRequest]): ToposPluginManifest {
  return {
    id: '@fixture/native-owner',
    version: '1.0.0',
    protocol: { major: 1, minor: 0 },
    runtime: { entry: 'dist/plugin.js', nativeCapabilities },
    capability: {
      key: 'native-owner',
      title: '原生能力夹具',
      description: '验证进程能力许可。',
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

async function bundledFixture(nativeCapabilities: readonly string[]) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-native-bundled-'));
  roots.push(root);
  const packageRoot = path.join(root, 'packages', 'native-owner');
  await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
  await writeFile(path.join(packageRoot, 'dist', 'plugin.js'), 'export function activate() {}\n');
  const policy = Object.freeze({
    trusted: true,
    removable: false,
    nativeCapabilities: Object.freeze(nativeCapabilities),
  });
  const catalog: BundledPluginCatalog = {
    version: 1,
    profile: 'fixture',
    entries: [
      {
        manifest: manifest(),
        packageRoot: 'packages/native-owner',
        digest: await pluginPackageDigest(packageRoot),
        pluginKey: 'native-owner',
        policy,
        dependencyClosure: [],
      },
    ],
  };
  return { root, catalog, policy };
}

describe('native capability eligibility', () => {
  it('bundled distribution 事实原样进入 candidate 与 runtime catalog', async () => {
    const fixture = await bundledFixture(['process']);
    const loaded = await loadBundledPluginCandidates(fixture.catalog, fixture.root, {
      importModule: vi.fn(async () => ({ activate() {} })),
    });

    expect(loaded.candidates[0]?.nativeCapabilities).toBe(fixture.policy.nativeCapabilities);

    const runtime = await startPluginRuntimeHost({
      bundled: {
        catalog: fixture.catalog,
        root: fixture.root,
        importModule: async () => ({ activate() {} }),
      },
    });
    expect(runtime.catalog[0]?.nativeCapabilities).toBe(fixture.policy.nativeCapabilities);
    await runtime.revoke();
  });

  it('bundled 未列入 process 时在入口执行前 unavailable', async () => {
    const fixture = await bundledFixture([]);
    const importModule = vi.fn(async () => ({ activate() {} }));

    const runtime = await startPluginRuntimeHost({
      bundled: { catalog: fixture.catalog, root: fixture.root, importModule },
    });

    expect(runtime.catalog[0]).toMatchObject({
      state: 'unavailable',
      code: 'PLUGIN_NATIVE_CAPABILITY_UNAVAILABLE',
      nativeCapabilities: [],
    });
    expect(importModule).not.toHaveBeenCalled();
    await runtime.revoke();
  });

  it('installed 请求 process 但无显式 eligibility 时 load 计数保持 0', async () => {
    const installedRoot = await mkdtemp(path.join(os.tmpdir(), 'topos-native-installed-'));
    roots.push(installedRoot);
    const packageRoot = path.join(installedRoot, 'native-owner');
    await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
    await writeFile(path.join(packageRoot, 'dist', 'plugin.js'), 'export function activate() {}\n');
    await writeFile(
      path.join(packageRoot, 'package.json'),
      JSON.stringify({
        name: '@fixture/native-owner',
        version: '1.0.0',
        toposPlugin: {
          protocol: '1.0',
          runtime: { entry: 'dist/plugin.js', nativeCapabilities: [processRequest] },
          capability: manifest().capability,
          declares: manifest().declares,
        },
      }),
    );
    const importModule = vi.fn(async () => ({ activate() {} }));

    const runtime = await startPluginRuntimeHost({
      installedRoot,
      installedImportModule: importModule,
      enabled: () => true,
    });

    expect(runtime.catalog[0]).toMatchObject({
      source: 'installed',
      state: 'unavailable',
      code: 'PLUGIN_NATIVE_CAPABILITY_UNAVAILABLE',
      nativeCapabilities: [],
    });
    expect(importModule).not.toHaveBeenCalled();
    await runtime.setEnabledPluginIds(new Set(['@fixture/native-owner']));
    expect(importModule).not.toHaveBeenCalled();
    await runtime.revoke();
  });
});
