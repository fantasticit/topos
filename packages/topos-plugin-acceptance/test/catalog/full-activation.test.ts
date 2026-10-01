import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  stageWorkspaceBundledPluginCatalog,
  startFilesystemPluginRuntimeHost,
  type PluginRuntimeHost,
} from '@topos/plugin-runtime';

let catalogRoot = '';
let pluginHost: PluginRuntimeHost;

beforeAll(async () => {
  const workspaceRoot = path.resolve(process.cwd(), '../..');
  catalogRoot = await mkdtemp(path.join(tmpdir(), 'topos-full-plugin-catalog-'));
  const policy = await readFile(
    path.join(workspaceRoot, 'distribution/topos-plugin-bundles.json'),
    'utf8',
  );
  const catalog = await stageWorkspaceBundledPluginCatalog(
    workspaceRoot,
    policy,
    'cli',
    catalogRoot,
  );
  await writeFile(path.join(catalogRoot, 'plugin-catalog.json'), `${JSON.stringify(catalog)}\n`);
  pluginHost = await startFilesystemPluginRuntimeHost({ bundledRoot: catalogRoot });
}, 30_000);

afterAll(async () => {
  await pluginHost?.revoke();
  await rm(catalogRoot, { recursive: true, force: true });
});

describe('随发行物提供的完整 CLI 插件目录', () => {
  it('所有启用插件可在同一进程完成激活，不受公开入口副作用污染', () => {
    expect(pluginHost.diagnostics).toEqual([]);
    expect(pluginHost.outcomes.filter((outcome) => outcome.state !== 'active')).toEqual([]);
    expect(pluginHost.catalog.filter((entry) => entry.state !== 'active')).toEqual([]);
  });

  it('每一份提示词贡献都直接给出可装配目录，不依赖平台识别插件专用导出', () => {
    const malformed = pluginHost.registry.list('prompt').filter((record) => {
      if (typeof record.value !== 'object' || record.value === null) {
        return true;
      }
      return typeof (record.value as Readonly<Record<string, unknown>>).dir !== 'string';
    });

    expect(malformed).toEqual([]);
  });
});
