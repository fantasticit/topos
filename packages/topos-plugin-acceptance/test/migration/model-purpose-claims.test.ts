import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SYSTEM_CONFIG_KEY, createProcessContext, readSystemConfig } from '@topos/core';
import { pluginKeyOf } from '@topos/plugin-contract';
import {
  runPluginMigrations,
  stageWorkspaceBundledPluginCatalog,
  startFilesystemPluginRuntimeHost,
  type PluginRuntimeHost,
} from '@topos/plugin-runtime';

let catalogRoot = '';
let pluginHost: PluginRuntimeHost;

beforeAll(async () => {
  catalogRoot = await mkdtemp(path.join(process.cwd(), '.model-purpose-catalog-'));
  const policy = JSON.stringify({
    version: 1,
    profiles: {
      test: {
        plugins: [
          {
            package: '@topos/plugin-memory',
            trusted: true,
            removable: false,
            nativeCapabilities: [],
          },
        ],
      },
    },
  });
  const catalog = await stageWorkspaceBundledPluginCatalog(
    path.resolve(process.cwd(), '../..'),
    policy,
    'test',
    catalogRoot,
  );
  await writeFile(path.join(catalogRoot, 'plugin-catalog.json'), `${JSON.stringify(catalog)}\n`);
  pluginHost = await startFilesystemPluginRuntimeHost({ bundledRoot: catalogRoot });
});

afterAll(async () => {
  await pluginHost.revoke();
  await rm(catalogRoot, { recursive: true, force: true });
});

describe('插件所有的旧模型用途迁移', () => {
  it('旧 journal 幂等收尾后同一轮完成新增 owner 设置迁移', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-memory-journal-migration-'));
    const runtime = createProcessContext({ home });
    const memoryEntry = pluginHost.catalog.find(
      (entry) => entry.manifest.id === '@topos/plugin-memory',
    )!;
    const ownerSource = memoryEntry.manifest.migration!.legacySources.find(
      (source) => source.id === 'memory-owner-settings',
    )!;
    const ownerSettingsKey = ownerSource.locator.slice('doc:'.length);
    const migrationRoot = `migrations/${pluginKeyOf('@topos/plugin-memory')}`;
    const legacyPlan = {
      writes: [
        {
          target: {
            locator: 'doc:config.json',
            selector: '/models/migrationClaims/legacy/topos.memory:embedding',
          },
          value: {
            purpose: 'embedding',
            inputModalities: ['text'],
            outputModalities: ['text'],
          },
        },
      ],
      secretWrites: [],
      cleanup: [],
    };
    try {
      await runtime.docs.write(
        SYSTEM_CONFIG_KEY,
        JSON.stringify({ version: 1, memoryProposals: true, preserved: { value: 1 } }),
      );
      await runtime.docs.write(
        `${migrationRoot}/journal.json`,
        JSON.stringify({
          version: 1,
          pluginId: '@topos/plugin-memory',
          pluginVersion: '0.0.1',
          inputDigest: 'legacy-input-before-owner-settings',
          planDigest: createHash('sha256').update(JSON.stringify(legacyPlan)).digest('hex'),
          plan: legacyPlan,
        }),
      );

      expect(await runPluginMigrations(runtime.docs, pluginHost.catalog)).toEqual([
        expect.objectContaining({ pluginId: '@topos/plugin-memory', state: 'complete' }),
      ]);
      expect(JSON.parse((await runtime.docs.read(ownerSettingsKey)) ?? '')).toEqual({
        version: 1,
        proposalFormation: true,
      });
      expect(JSON.parse((await runtime.docs.read(SYSTEM_CONFIG_KEY)) ?? '')).toMatchObject({
        version: 1,
        preserved: { value: 1 },
      });
      expect(JSON.parse((await runtime.docs.read(SYSTEM_CONFIG_KEY)) ?? '')).not.toHaveProperty(
        'memoryProposals',
      );
      const receipt = JSON.parse(
        (await runtime.docs.read(`${migrationRoot}/receipt.json`)) ?? '',
      ) as Record<string, unknown>;
      expect(receipt.declarationDigest).toBe(
        createHash('sha256').update(JSON.stringify(memoryEntry.manifest.migration)).digest('hex'),
      );
    } finally {
      runtime.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });

  it('同版本旧 receipt 不会跳过新增的 owner 设置迁移与 cleanup', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-memory-settings-migration-'));
    const runtime = createProcessContext({ home });
    const receiptKey = `migrations/${pluginKeyOf('@topos/plugin-memory')}/receipt.json`;
    const memoryEntry = pluginHost.catalog.find(
      (entry) => entry.manifest.id === '@topos/plugin-memory',
    )!;
    const ownerSource = memoryEntry.manifest.migration!.legacySources.find(
      (source) => source.id === 'memory-owner-settings',
    )!;
    const ownerSettingsKey = ownerSource.locator.slice('doc:'.length);
    try {
      await runtime.docs.write(
        SYSTEM_CONFIG_KEY,
        JSON.stringify({ version: 1, memoryProposals: true, preserved: { value: 1 } }),
      );
      await runtime.docs.write(
        ownerSettingsKey,
        JSON.stringify({ version: 1, proposalFormation: 'broken' }),
      );
      await runtime.docs.write(
        receiptKey,
        JSON.stringify({
          version: 1,
          pluginId: '@topos/plugin-memory',
          pluginVersion: '0.0.1',
          inputDigest: 'receipt-before-owner-settings-declaration',
          planDigest: 'legacy-plan',
        }),
      );

      expect(await runPluginMigrations(runtime.docs, pluginHost.catalog)).toEqual([
        expect.objectContaining({ pluginId: '@topos/plugin-memory', state: 'complete' }),
      ]);
      expect(JSON.parse((await runtime.docs.read(ownerSettingsKey)) ?? '')).toEqual({
        version: 1,
        proposalFormation: true,
      });
      expect(JSON.parse((await runtime.docs.read(SYSTEM_CONFIG_KEY)) ?? '')).toEqual({
        version: 1,
        preserved: { value: 1 },
      });
    } finally {
      runtime.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });

  it('真实记忆插件入口在 core 读取前声明用途', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-memory-migration-'));
    const runtime = createProcessContext({ home });
    try {
      await runtime.docs.write(
        SYSTEM_CONFIG_KEY,
        JSON.stringify({
          version: 1,
          workspaces: [],
          models: {
            currentId: 'chat',
            bindings: {
              'topos.memory:embedding': 'embed',
              'topos.memory:organizer': 'organize',
            },
            profiles: [
              { id: 'chat', baseUrl: 'http://127.0.0.1:9001', model: 'chat' },
              { id: 'embed', baseUrl: 'http://127.0.0.1:9002', model: 'embed' },
              { id: 'organize', baseUrl: 'http://127.0.0.1:9003', model: 'organize' },
            ],
            secrets: {},
          },
        }),
      );

      expect(await runPluginMigrations(runtime.docs, pluginHost.catalog)).toEqual([
        expect.objectContaining({ pluginId: '@topos/plugin-memory', state: 'complete' }),
      ]);
      const config = await readSystemConfig(runtime.docs);
      expect(config.models.profiles.map(({ id, purpose }) => [id, purpose])).toEqual([
        ['chat', 'chat'],
        ['embed', 'embedding'],
        ['organize', 'chat'],
      ]);
    } finally {
      runtime.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});
