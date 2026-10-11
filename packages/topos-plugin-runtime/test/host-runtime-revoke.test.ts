import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { pluginPackageDigest, startPluginRuntimeHost, type BundledPluginCatalog } from '@/index.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function revokeFixture(): Promise<{
  readonly root: string;
  readonly catalog: BundledPluginCatalog;
  readonly clean: string;
  readonly failing: string;
}> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-runtime-revoke-'));
  roots.push(root);
  const clean = '@fixture/a-clean';
  const failing = '@fixture/z-failing';
  const entries: BundledPluginCatalog['entries'][number][] = [];
  for (const id of [clean, failing]) {
    const key = id.slice('@fixture/'.length);
    const packageRoot = path.join(root, 'packages', key);
    await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
    await writeFile(
      path.join(packageRoot, 'dist', 'plugin.js'),
      `export function activate(registrar) { registrar.register('control', ${JSON.stringify(key)}, { api: 'topos.platform-control.v1', methods: [${JSON.stringify(key)}], handle: async () => null }); }\n`,
    );
    await writeFile(
      path.join(packageRoot, 'dist', 'expert-compat.js'),
      'export function migrate(_source, text) { return text; }\n',
    );
    const manifest = {
      id,
      version: '1.0.0',
      protocol: { major: 1, minor: 0 },
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key,
        title: key,
        description: key,
        defaultEnabled: true,
        dependencies: [],
        requires: [],
        modelSlots: [],
      },
      declares: {
        tools: [],
        prompts: [],
        controls: [key],
        surfaces: [],
        appActions: [],
        events: [],
        interceptors: [],
        expertPackageMigrations:
          id === failing ? [{ id: 'legacy-expert', entry: 'dist/expert-compat.js' }] : [],
        backgroundServices: [],
        providedSlots: [],
        consumedSlots: [],
      },
    } as const;
    entries.push({
      manifest,
      packageRoot: `packages/${key}`,
      digest: await pluginPackageDigest(packageRoot),
      pluginKey: key,
      policy: { trusted: true, removable: false, nativeCapabilities: [] },
      dependencyClosure: [],
    });
  }
  return { root, catalog: { version: 1, profile: 'fixture', entries }, clean, failing };
}

function injectDrainFailure(
  runtime: Awaited<ReturnType<typeof startPluginRuntimeHost>>,
  failing: string,
): void {
  runtime.registry.onDrain((plugin) => {
    if (plugin.id === failing) {
      throw new Error('INJECTED_DRAIN_FAILURE');
    }
  });
}

describe('host runtime 进程回收裁决', () => {
  it('动态停用遇到首项回收失败仍逆拓扑尝试后项，并发布真实泄漏状态', async () => {
    const fixture = await revokeFixture();
    const runtime = await startPluginRuntimeHost({ bundled: fixture });
    injectDrainFailure(runtime, fixture.failing);

    await expect(runtime.setEnabledPluginIds(new Set())).rejects.toBeInstanceOf(AggregateError);

    expect(runtime.catalog.find((entry) => entry.manifest.id === fixture.failing)).toMatchObject({
      state: 'disabled-with-leaks',
      code: 'PLUGIN_REVOKE_FAILED',
      reason: expect.stringContaining('INJECTED_DRAIN_FAILURE'),
    });
    expect(runtime.catalog.find((entry) => entry.manifest.id === fixture.clean)?.state).toBe(
      'disabled',
    );
    expect(runtime.registry.list('control')).toEqual([]);
    await expect(runtime.setEnabledPluginIds(new Set())).resolves.toBeUndefined();

    const reenableFailure = await runtime.setEnabledPluginIds(new Set([fixture.failing])).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(reenableFailure).toMatchObject({
      code: 'PLUGIN_REENABLE_BLOCKED_BY_LEAKS',
      message: expect.stringContaining('未完成回收'),
    });
    expect(runtime.catalog.find((entry) => entry.manifest.id === fixture.failing)).toMatchObject({
      state: 'disabled-with-leaks',
      code: 'PLUGIN_REVOKE_FAILED',
      reason: expect.stringContaining('INJECTED_DRAIN_FAILURE'),
    });
    expect(runtime.registry.list('control')).toEqual([]);
    await runtime.revoke().catch(() => undefined);
  });

  it('全量回收遇到首项失败仍回收后项与 compatibility，并聚合错误', async () => {
    const fixture = await revokeFixture();
    const runtime = await startPluginRuntimeHost({ bundled: fixture });
    injectDrainFailure(runtime, fixture.failing);

    await expect(runtime.revoke()).rejects.toBeInstanceOf(AggregateError);

    expect(runtime.catalog.find((entry) => entry.manifest.id === fixture.failing)).toMatchObject({
      state: 'disabled-with-leaks',
      code: 'PLUGIN_REVOKE_FAILED',
      reason: expect.stringContaining('INJECTED_DRAIN_FAILURE'),
    });
    expect(runtime.catalog.find((entry) => entry.manifest.id === fixture.clean)?.state).toBe(
      'disabled',
    );
    expect(runtime.registry.list()).toEqual([]);
  });
});
