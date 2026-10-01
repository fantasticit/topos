import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { SYSTEM_CONFIG_KEY, createProcessContext } from '@topos/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { runPluginMigrations, type PluginRuntimeCatalogEntry } from '@/index.js';

const homes: string[] = [];

afterEach(async () => {
  await Promise.all(
    homes.splice(0).map(async (home) => rm(home, { recursive: true, force: true })),
  );
});

async function fixture() {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-plugin-migration-'));
  homes.push(home);
  const runtime = createProcessContext({ home });
  await runtime.docs.write(
    SYSTEM_CONFIG_KEY,
    JSON.stringify({ version: 1, legacy: { enabled: true }, extensions: {} }),
  );
  return runtime;
}

function catalog(
  migrate: (input: unknown) => unknown,
  options: { readonly selector?: string; readonly required?: boolean } = {},
): PluginRuntimeCatalogEntry {
  return {
    manifest: {
      id: '@fixture/migrating',
      version: '1.0.0',
      protocol: { major: 1, minor: 0 },
      runtime: { entry: 'dist/plugin.js' },
      migration: {
        entry: 'dist/migrate.js',
        legacySources: [
          {
            id: 'legacy',
            locator: 'doc:config.json',
            selectors: [options.selector ?? '/legacy'],
            required: options.required ?? true,
          },
        ],
        targets: [{ locator: 'doc:config.json', selectors: ['/extensions/fixture'] }],
      },
      capability: {
        key: 'fixture',
        title: '迁移夹具',
        description: '验证通用迁移编排。',
        defaultEnabled: false,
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
    },
    source: 'bundled',
    packageRoot: '/fixture',
    digest: 'sha256:fixture',
    state: 'disabled',
    loadMigration: async () => ({ migrate: async (input) => migrate(input) as never }),
  };
}

describe('插件迁移 coordinator', () => {
  it('行为停用时仍按声明切片读取旧值、提交目标写并落 receipt', async () => {
    const runtime = await fixture();
    const migrate = vi.fn(() => ({
      writes: [
        {
          target: { locator: 'doc:config.json', selector: '/extensions/fixture' },
          value: { migrated: true },
        },
      ],
      secretWrites: [],
      cleanup: [],
    }));

    const entry = catalog(migrate);
    const report = await runPluginMigrations(runtime.docs, [entry]);

    expect(report).toEqual([{ pluginId: '@fixture/migrating', state: 'complete' }]);
    expect(migrate).toHaveBeenCalledTimes(1);
    expect(migrate).toHaveBeenCalledWith({
      sources: { legacy: { '/legacy': { enabled: true } } },
    });
    expect(JSON.parse((await runtime.docs.read(SYSTEM_CONFIG_KEY)) ?? '')).toMatchObject({
      legacy: { enabled: true },
      extensions: { fixture: { migrated: true } },
    });
    expect(
      await runtime.docs.read('migrations/p_QGZpeHR1cmUvbWlncmF0aW5n/receipt.json'),
    ).not.toBeNull();
    expect(await runPluginMigrations(runtime.docs, [entry])).toEqual([
      { pluginId: '@fixture/migrating', state: 'complete' },
    ]);
    expect(migrate).toHaveBeenCalledTimes(1);
    runtime.dispose();
  });

  it('计划越出 manifest 声明的目标时不写配置', async () => {
    const runtime = await fixture();
    const before = await runtime.docs.read(SYSTEM_CONFIG_KEY);
    const entry = catalog(() => ({
      writes: [
        {
          target: { locator: 'doc:config.json', selector: '/workspaces' },
          value: [],
        },
      ],
      secretWrites: [],
      cleanup: [],
    }));

    const report = await runPluginMigrations(runtime.docs, [entry]);

    expect(report[0]).toMatchObject({ state: 'failed', code: 'MIGRATION_TARGET_UNDECLARED' });
    expect(await runtime.docs.read(SYSTEM_CONFIG_KEY)).toBe(before);
    runtime.dispose();
  });

  it('必需旧来源缺失时保持 pending，且不执行迁移入口', async () => {
    const runtime = await fixture();
    const migrate = vi.fn();
    const entry = catalog(migrate, { selector: '/missing' });

    const report = await runPluginMigrations(runtime.docs, [entry]);

    expect(report[0]).toMatchObject({ state: 'pending', code: 'MIGRATION_SOURCE_MISSING' });
    expect(migrate).not.toHaveBeenCalled();
    runtime.dispose();
  });
});
