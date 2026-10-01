import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SYSTEM_CONFIG_KEY, createProcessContext, readSystemConfig } from '@topos/core';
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
