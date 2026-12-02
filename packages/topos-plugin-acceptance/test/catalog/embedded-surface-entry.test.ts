import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  stageWorkspaceBundledPluginCatalog,
  startFilesystemPluginRuntimeHost,
  type PluginRuntimeHost,
} from '@topos/plugin-runtime';

/*
 * 嵌入式界面能不能打开，取决于三处说的是同一件事：manifest 声明的入口、插件 `activate`
 * 里注册的 `surface` 贡献、铺好的 catalog 里真有这个文件。宿主 `plugin.surface.open` 对前两者
 * 不一致一律报「界面不可用」（轨迹插件就这样整个打不开过）。本用例对**所有**发行插件逐个核对，
 * 不是只盯某一个。
 */
let catalogRoot = '';
let pluginHost: PluginRuntimeHost;

beforeAll(async () => {
  const workspaceRoot = path.resolve(process.cwd(), '../..');
  catalogRoot = await mkdtemp(path.join(tmpdir(), 'topos-embedded-surface-catalog-'));
  const policy = await readFile(
    path.join(workspaceRoot, 'distribution/topos-plugin-bundles.json'),
    'utf8',
  );
  const catalog = await stageWorkspaceBundledPluginCatalog(
    workspaceRoot,
    policy,
    'desktop',
    catalogRoot,
  );
  await writeFile(path.join(catalogRoot, 'plugin-catalog.json'), `${JSON.stringify(catalog)}\n`);
  pluginHost = await startFilesystemPluginRuntimeHost({ bundledRoot: catalogRoot });
  const disabled = pluginHost.catalog.filter((entry) => !entry.manifest.capability.defaultEnabled);
  expect(disabled.length).toBeGreaterThan(0);
  expect(disabled.every((entry) => entry.state === 'disabled')).toBe(true);
  await pluginHost.setEnabledPluginIds(new Set(catalog.entries.map((entry) => entry.manifest.id)));
});

afterAll(async () => {
  await pluginHost?.revoke();
  await rm(catalogRoot, { recursive: true, force: true });
});

describe('随发行物提供的嵌入式插件界面', () => {
  it('每个嵌入式界面的注册入口与声明入口一致，且入口文件已铺进 catalog', async () => {
    const problems: string[] = [];
    let checked = 0;
    for (const entry of pluginHost.catalog) {
      for (const surface of entry.manifest.declares.surfaces) {
        if (surface.execution !== 'embedded') {
          continue;
        }
        checked += 1;
        const label = `${entry.manifest.id}#${surface.id}`;
        const record = pluginHost.registry
          .list('surface')
          .find((one) => one.plugin.id === entry.manifest.id && one.id === surface.id);
        const value = (record?.value ?? {}) as Readonly<Record<string, unknown>>;
        if (value.entry !== surface.entry) {
          problems.push(`${label}: 注册入口 ${String(value.entry)} ≠ 声明入口 ${surface.entry}`);
        }
        if (typeof value.export !== 'string' || value.export.trim() === '') {
          problems.push(`${label}: 缺少挂载导出名`);
        }
        await access(path.join(entry.packageRoot, surface.entry)).catch(() => {
          problems.push(`${label}: 入口文件 ${surface.entry} 不在铺好的 catalog 里`);
        });
      }
    }

    expect(checked).toBeGreaterThan(0);
    expect(problems).toEqual([]);
  });
});
