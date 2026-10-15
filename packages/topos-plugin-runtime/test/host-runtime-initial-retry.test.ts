import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import {
  createPluginDataScopeRuntime,
  pluginPackageDigest,
  startPluginRuntimeHost,
  type BundledPluginCatalog,
} from '@/index.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

type FailureMode = 'load' | 'activate' | 'rollback' | 'dynamic-rollback' | 'scope-rollback';

function pluginSource(mode: FailureMode): string {
  if (mode === 'activate') {
    return "let activations = 0; export function activate(registrar) { activations += 1; registrar.register('control', 'attached', { api: 'topos.platform-control.v1', methods: ['attached'], handle: async () => null }); if (activations === 1) throw new Error('INITIAL_ATTACH_FAILED'); }\n";
  }
  if (mode === 'rollback') {
    return "export function activate(registrar) { registrar.register('control', 'attached', { api: 'topos.platform-control.v1', methods: ['attached'], handle: async () => null }, () => { throw new Error('INITIAL_ROLLBACK_FAILED'); }); throw new Error('INITIAL_ATTACH_FAILED'); }\n";
  }
  if (mode === 'dynamic-rollback') {
    return "let activations = 0; export function activate(registrar) { activations += 1; registrar.register('control', 'attached', { api: 'topos.platform-control.v1', methods: ['attached'], handle: async () => null }, activations === 2 ? () => { throw new Error('DYNAMIC_ROLLBACK_FAILED'); } : () => {}); if (activations === 2) throw new Error('DYNAMIC_ATTACH_FAILED'); }\n";
  }
  if (mode === 'scope-rollback') {
    return "export function activate(registrar) { registrar.register('lifecycle', 'a-prepare', { openUser() { return { close() { throw new Error('SCOPE_CLOSE_FAILED'); } }; } }); registrar.register('lifecycle', 'z-fail', { openUser() { throw new Error('SCOPE_ATTACH_FAILED'); } }); }\n";
  }
  return "export function activate(registrar) { registrar.register('control', 'attached', { api: 'topos.platform-control.v1', methods: ['attached'], handle: async () => null }); }\n";
}

async function initialFailureFixture(mode: FailureMode): Promise<{
  readonly root: string;
  readonly catalog: BundledPluginCatalog;
  readonly pluginId: string;
  readonly importModule: (entryPath: string) => Promise<unknown>;
  loadCount(): number;
}> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-runtime-initial-retry-'));
  roots.push(root);
  const pluginId = '@fixture/initial-retry';
  const packageRoot = path.join(root, 'packages', 'initial-retry');
  await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
  await writeFile(path.join(packageRoot, 'dist', 'plugin.js'), pluginSource(mode));
  const manifest = {
    id: pluginId,
    version: '1.0.0',
    protocol: { major: 1, minor: 0 },
    runtime: { entry: 'dist/plugin.js' },
    capability: {
      key: 'initial-retry',
      title: 'initial-retry',
      description: 'initial-retry',
      defaultEnabled: true,
      dependencies: [],
      requires: [],
      modelSlots: [],
    },
    declares: {
      tools: [],
      prompts: [],
      controls: ['attached'],
      surfaces: [],
      appActions: [],
      events: [],
      interceptors: [],
      lifecycles: mode === 'scope-rollback' ? [{ id: 'a-prepare' }, { id: 'z-fail' }] : [],
      backgroundServices: [],
      providedSlots: [],
      consumedSlots: [],
    },
  } as const;
  let loads = 0;
  return {
    root,
    pluginId,
    catalog: {
      version: 1,
      profile: 'fixture',
      entries: [
        {
          manifest,
          packageRoot: 'packages/initial-retry',
          digest: await pluginPackageDigest(packageRoot),
          pluginKey: 'initial-retry',
          policy: { trusted: true, removable: false, nativeCapabilities: [] },
          dependencyClosure: [],
        },
      ],
    },
    async importModule(entryPath: string): Promise<unknown> {
      loads += 1;
      if (mode === 'load' && loads === 1) {
        throw new Error('INITIAL_LOAD_FAILED');
      }
      return import(pathToFileURL(entryPath).href);
    },
    loadCount: () => loads,
  };
}

describe('host runtime 初始失败后的 generation', () => {
  it.each([
    { mode: 'activate' as const, reason: 'INITIAL_ATTACH_FAILED' },
    { mode: 'load' as const, reason: 'INITIAL_LOAD_FAILED' },
  ])(
    '初始 $mode 失败后占用 generation 1，重试使用 2 且新资源仍可 drain',
    async ({ mode, reason }) => {
      const fixture = await initialFailureFixture(mode);
      const runtime = await startPluginRuntimeHost({ bundled: fixture });

      expect(runtime.catalog[0]).toMatchObject({
        state: 'failed',
        reason: expect.stringContaining(reason),
      });
      expect(runtime.registry.list('control')).toEqual([]);
      expect(
        runtime.registry.generationState({
          id: fixture.pluginId,
          version: '1.0.0',
          generation: 1,
        }),
      ).toBe('failed');

      await runtime.setEnabledPluginIds(new Set([fixture.pluginId]));
      const retried = runtime.registry.list('control')[0]?.plugin;
      expect(retried).toMatchObject({ id: fixture.pluginId, generation: 2 });

      await runtime.setEnabledPluginIds(new Set());
      expect(runtime.registry.generationState(retried!)).toBe('disabled');
      expect(runtime.registry.list('control')).toEqual([]);
      await runtime.revoke();
    },
  );

  it('初始激活失败且回滚失败时发布泄漏裁决，并拒绝同进程重试', async () => {
    const fixture = await initialFailureFixture('rollback');
    const runtime = await startPluginRuntimeHost({ bundled: fixture });
    const initialIdentity = {
      id: fixture.pluginId,
      version: '1.0.0',
      generation: 1,
    } as const;

    expect(runtime.registry.generationState(initialIdentity)).toBe('disabled-with-leaks');
    expect(runtime.catalog[0]).toMatchObject({
      state: 'disabled-with-leaks',
      code: 'PLUGIN_ACTIVATION_ROLLBACK_FAILED',
      reason: expect.stringContaining('INITIAL_ATTACH_FAILED'),
    });
    expect(runtime.catalog[0]?.reason).toContain('INITIAL_ROLLBACK_FAILED');

    await expect(runtime.setEnabledPluginIds(new Set([fixture.pluginId]))).rejects.toMatchObject({
      code: 'PLUGIN_REENABLE_BLOCKED_BY_LEAKS',
    });
    expect(runtime.registry.generationState(initialIdentity)).toBe('disabled-with-leaks');
    await runtime.revoke().catch(() => undefined);
  });

  it('动态激活失败且回滚失败时保留失败代际，并拒绝再次启用', async () => {
    const fixture = await initialFailureFixture('dynamic-rollback');
    const runtime = await startPluginRuntimeHost({ bundled: fixture });
    await runtime.setEnabledPluginIds(new Set());

    await expect(runtime.setEnabledPluginIds(new Set([fixture.pluginId]))).rejects.toBeInstanceOf(
      AggregateError,
    );
    const failedIdentity = {
      id: fixture.pluginId,
      version: '1.0.0',
      generation: 2,
    } as const;
    expect(runtime.registry.generationState(failedIdentity)).toBe('disabled-with-leaks');
    expect(runtime.catalog[0]).toMatchObject({
      state: 'disabled-with-leaks',
      code: 'PLUGIN_ACTIVATION_ROLLBACK_FAILED',
      reason: expect.stringContaining('DYNAMIC_ATTACH_FAILED'),
    });
    expect(runtime.catalog[0]?.reason).toContain('DYNAMIC_ROLLBACK_FAILED');

    await expect(runtime.setEnabledPluginIds(new Set([fixture.pluginId]))).rejects.toMatchObject({
      code: 'PLUGIN_REENABLE_BLOCKED_BY_LEAKS',
    });
    expect(runtime.registry.generationState(failedIdentity)).toBe('disabled-with-leaks');
    await runtime.revoke().catch(() => undefined);
  });

  it('数据作用域补挂局部回滚失败时发布泄漏裁决，并在 load 与新 generation 前阻断重启', async () => {
    const fixture = await initialFailureFixture('scope-rollback');
    const runtime = await startPluginRuntimeHost({
      bundled: fixture,
      enabled: () => false,
    });
    const user = await createPluginDataScopeRuntime(runtime.registry).openUser({
      id: 'u',
      platform: {},
    });

    await expect(runtime.setEnabledPluginIds(new Set([fixture.pluginId]))).rejects.toBeInstanceOf(
      AggregateError,
    );
    const failedIdentity = {
      id: fixture.pluginId,
      version: '1.0.0',
      generation: 1,
    } as const;
    expect(runtime.registry.generationState(failedIdentity)).toBe('disabled-with-leaks');
    expect(runtime.catalog[0]).toMatchObject({
      state: 'disabled-with-leaks',
      code: 'PLUGIN_ACTIVATION_ROLLBACK_FAILED',
      reason: expect.stringContaining('SCOPE_ATTACH_FAILED'),
    });
    expect(runtime.catalog[0]?.reason).toContain('SCOPE_CLOSE_FAILED');
    expect(fixture.loadCount()).toBe(1);

    await expect(runtime.setEnabledPluginIds(new Set([fixture.pluginId]))).rejects.toMatchObject({
      code: 'PLUGIN_REENABLE_BLOCKED_BY_LEAKS',
    });
    expect(fixture.loadCount()).toBe(1);
    expect(runtime.registry.generationState({ ...failedIdentity, generation: 2 })).toBe('disabled');

    await user.close();
    await runtime.revoke().catch(() => undefined);
  });
});
