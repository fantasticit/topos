import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { SYSTEM_CONFIG_KEY, createProcessContext, type DocStore } from '@topos/core';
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
  options: {
    readonly sourceId?: string;
    readonly sourceLocator?: string;
    readonly selectors?: readonly string[];
    readonly required?: boolean;
    readonly targets?: readonly {
      readonly locator: string;
      readonly selectors: readonly string[];
    }[];
  } = {},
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
            id: options.sourceId ?? 'legacy',
            locator: options.sourceLocator ?? 'doc:config.json',
            selectors: options.selectors ?? ['/legacy'],
            required: options.required ?? true,
          },
        ],
        targets: options.targets ?? [
          { locator: 'doc:config.json', selectors: ['/extensions/fixture'] },
        ],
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

function interceptDocs(
  docs: DocStore,
  hooks: {
    readonly write?: (key: string, contents: string) => Promise<void> | undefined;
    readonly delete?: (key: string) => Promise<boolean> | undefined;
  },
): DocStore {
  return {
    read: (key) => docs.read(key),
    exists: (key) => docs.exists(key),
    list: (prefix) => docs.list(prefix),
    write: (key, contents) => hooks.write?.(key, contents) ?? docs.write(key, contents),
    delete: (key) => hooks.delete?.(key) ?? docs.delete(key),
    ...(docs.stat === undefined ? {} : { stat: (key: string) => docs.stat!(key) }),
    ...(docs.runExclusive === undefined
      ? {}
      : {
          runExclusive: <T>(key: string, task: () => Promise<T>) => docs.runExclusive!(key, task),
        }),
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
    const entry = catalog(migrate, { selectors: ['/missing'] });

    const report = await runPluginMigrations(runtime.docs, [entry]);

    expect(report[0]).toMatchObject({ state: 'pending', code: 'MIGRATION_SOURCE_MISSING' });
    expect(migrate).not.toHaveBeenCalled();
    runtime.dispose();
  });

  it('声明过的缺失目标文档可由根选择器或嵌套选择器创建', async () => {
    const runtime = await fixture();
    const entry = catalog(
      () => ({
        writes: [
          {
            target: { locator: 'doc:plugins/root.json', selector: '' },
            value: { created: 'root' },
          },
          {
            target: { locator: 'doc:plugins/nested.json', selector: '/settings/enabled' },
            value: true,
          },
        ],
        secretWrites: [],
        cleanup: [],
      }),
      {
        targets: [
          { locator: 'doc:plugins/root.json', selectors: [''] },
          { locator: 'doc:plugins/nested.json', selectors: ['/settings'] },
        ],
      },
    );

    await expect(runPluginMigrations(runtime.docs, [entry])).resolves.toEqual([
      { pluginId: '@fixture/migrating', state: 'complete' },
    ]);
    expect(JSON.parse((await runtime.docs.read('plugins/root.json')) ?? '')).toEqual({
      created: 'root',
    });
    expect(JSON.parse((await runtime.docs.read('plugins/nested.json')) ?? '')).toEqual({
      settings: { enabled: true },
    });
    runtime.dispose();
  });

  it('cleanup 按 declaration 的 sourceId 定位文档，只删嵌套属性并保留同文档其他字段', async () => {
    const runtime = await fixture();
    await runtime.docs.write(
      SYSTEM_CONFIG_KEY,
      JSON.stringify({
        version: 1,
        legacy: { enabled: true, keep: '保留' },
        extensions: {},
      }),
    );
    const entry = catalog(
      () => ({
        writes: [
          {
            target: { locator: 'doc:config.json', selector: '/extensions/fixture' },
            value: { migrated: true },
          },
        ],
        secretWrites: [],
        cleanup: [{ sourceId: 'legacy', selector: '/legacy/enabled' }],
      }),
      { selectors: ['/legacy/enabled'] },
    );

    await expect(runPluginMigrations(runtime.docs, [entry])).resolves.toEqual([
      { pluginId: '@fixture/migrating', state: 'complete' },
    ]);
    expect(JSON.parse((await runtime.docs.read(SYSTEM_CONFIG_KEY)) ?? '')).toEqual({
      version: 1,
      legacy: { keep: '保留' },
      extensions: { fixture: { migrated: true } },
    });
    runtime.dispose();
  });

  it('根 selector cleanup 删除整个声明来源文档', async () => {
    const runtime = await fixture();
    await runtime.docs.write('legacy/root.json', JSON.stringify({ enabled: true }));
    const entry = catalog(
      () => ({
        writes: [
          {
            target: { locator: 'doc:config.json', selector: '/extensions/fixture' },
            value: { migrated: true },
          },
        ],
        secretWrites: [],
        cleanup: [{ sourceId: 'legacy-root', selector: '' }],
      }),
      {
        sourceId: 'legacy-root',
        sourceLocator: 'doc:legacy/root.json',
        selectors: [''],
      },
    );

    await expect(runPluginMigrations(runtime.docs, [entry])).resolves.toEqual([
      { pluginId: '@fixture/migrating', state: 'complete' },
    ]);
    expect(await runtime.docs.read('legacy/root.json')).toBeNull();
    runtime.dispose();
  });

  it('未声明 cleanup 继续 fail-closed，目标与旧来源都不改', async () => {
    const runtime = await fixture();
    const before = await runtime.docs.read(SYSTEM_CONFIG_KEY);
    const entry = catalog(() => ({
      writes: [
        {
          target: { locator: 'doc:config.json', selector: '/extensions/fixture' },
          value: { migrated: true },
        },
      ],
      secretWrites: [],
      cleanup: [{ sourceId: 'legacy', selector: '/legacy/undeclared' }],
    }));

    const report = await runPluginMigrations(runtime.docs, [entry]);

    expect(report[0]).toMatchObject({ state: 'failed', code: 'MIGRATION_CLEANUP_UNDECLARED' });
    expect(await runtime.docs.read(SYSTEM_CONFIG_KEY)).toBe(before);
    runtime.dispose();
  });

  it('拒绝原型链 selector，不触发原型污染', async () => {
    const runtime = await fixture();
    const before = await runtime.docs.read(SYSTEM_CONFIG_KEY);
    const entry = catalog(
      () => ({
        writes: [
          {
            target: { locator: 'doc:config.json', selector: '/__proto__/polluted' },
            value: true,
          },
        ],
        secretWrites: [],
        cleanup: [],
      }),
      { targets: [{ locator: 'doc:config.json', selectors: [''] }] },
    );

    expect((await runPluginMigrations(runtime.docs, [entry]))[0]).toMatchObject({
      state: 'failed',
      code: 'MIGRATION_PLAN_INVALID',
    });
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
    expect(await runtime.docs.read(SYSTEM_CONFIG_KEY)).toBe(before);
    runtime.dispose();
  });

  it('malformed plan 元素与非 JSON 值 fail-closed，且不创建 journal 或改目标', async () => {
    const runtime = await fixture();
    const before = await runtime.docs.read(SYSTEM_CONFIG_KEY);
    const invalidPlans = [
      { writes: [undefined], secretWrites: [], cleanup: [] },
      { writes: [], secretWrites: [], cleanup: [undefined] },
      {
        writes: [
          {
            target: { locator: 'doc:config.json', selector: '/extensions/fixture' },
            value: undefined,
          },
        ],
        secretWrites: [],
        cleanup: [],
      },
    ];

    for (const plan of invalidPlans) {
      const report = await runPluginMigrations(runtime.docs, [catalog(() => plan)]);
      expect(report[0]).toMatchObject({ state: 'failed', code: 'MIGRATION_PLAN_INVALID' });
    }
    expect(await runtime.docs.read(SYSTEM_CONFIG_KEY)).toBe(before);
    expect(
      await runtime.docs.read('migrations/p_QGZpeHR1cmUvbWlncmF0aW5n/journal.json'),
    ).toBeNull();
    runtime.dispose();
  });

  it('目标写入后 cleanup 失败时依 durable journal 重跑，不重新执行迁移入口', async () => {
    const runtime = await fixture();
    await runtime.docs.write('legacy/root.json', JSON.stringify({ enabled: true }));
    let failCleanup = true;
    const docs = interceptDocs(runtime.docs, {
      delete(key) {
        if (key === 'legacy/root.json' && failCleanup) {
          failCleanup = false;
          return Promise.reject(new Error('CLEANUP_FAILED'));
        }
        return undefined;
      },
    });
    const migrate = vi.fn(() => ({
      writes: [
        {
          target: { locator: 'doc:plugins/fixture.json', selector: '' },
          value: { migrated: true },
        },
      ],
      secretWrites: [],
      cleanup: [{ sourceId: 'legacy-root', selector: '' }],
    }));
    const entry = catalog(migrate, {
      sourceId: 'legacy-root',
      sourceLocator: 'doc:legacy/root.json',
      selectors: [''],
      targets: [{ locator: 'doc:plugins/fixture.json', selectors: [''] }],
    });

    expect((await runPluginMigrations(docs, [entry]))[0]).toMatchObject({
      state: 'failed',
      code: 'MIGRATION_FAILED',
    });
    expect(await runtime.docs.read('plugins/fixture.json')).not.toBeNull();
    expect(await runtime.docs.read('legacy/root.json')).not.toBeNull();
    await expect(runPluginMigrations(docs, [entry])).resolves.toEqual([
      { pluginId: '@fixture/migrating', state: 'complete' },
    ]);
    expect(migrate).toHaveBeenCalledTimes(1);
    expect(await runtime.docs.read('legacy/root.json')).toBeNull();
    runtime.dispose();
  });

  it('cleanup 已完成但 receipt 写失败时仍从 journal 收尾，不因 required source 消失而 pending', async () => {
    const runtime = await fixture();
    await runtime.docs.write('legacy/root.json', JSON.stringify({ enabled: true }));
    const receipt = 'migrations/p_QGZpeHR1cmUvbWlncmF0aW5n/receipt.json';
    let failReceipt = true;
    let successfulDeletes = 0;
    const docs = interceptDocs(runtime.docs, {
      write(key) {
        if (key === receipt && failReceipt) {
          failReceipt = false;
          return Promise.reject(new Error('RECEIPT_FAILED'));
        }
        return undefined;
      },
      delete(key) {
        if (key !== 'legacy/root.json') {
          return undefined;
        }
        return runtime.docs.delete(key).then((deleted) => {
          if (deleted) {
            successfulDeletes += 1;
          }
          return deleted;
        });
      },
    });
    const migrate = vi.fn(() => ({
      writes: [
        {
          target: { locator: 'doc:plugins/fixture.json', selector: '' },
          value: { migrated: true },
        },
      ],
      secretWrites: [],
      cleanup: [{ sourceId: 'legacy-root', selector: '' }],
    }));
    const entry = catalog(migrate, {
      sourceId: 'legacy-root',
      sourceLocator: 'doc:legacy/root.json',
      selectors: [''],
      targets: [{ locator: 'doc:plugins/fixture.json', selectors: [''] }],
    });

    expect((await runPluginMigrations(docs, [entry]))[0]).toMatchObject({ state: 'failed' });
    expect(await runtime.docs.read('legacy/root.json')).toBeNull();
    expect(await runtime.docs.read(receipt)).toBeNull();
    await expect(runPluginMigrations(docs, [entry])).resolves.toEqual([
      { pluginId: '@fixture/migrating', state: 'complete' },
    ]);
    expect(migrate).toHaveBeenCalledTimes(1);
    expect(successfulDeletes).toBe(1);
    expect(await runtime.docs.read(receipt)).not.toBeNull();
    runtime.dispose();
  });
});
