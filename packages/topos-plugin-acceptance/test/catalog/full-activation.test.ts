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

function soleDeclaredSlotId(entries: readonly unknown[]): string | undefined {
  if (entries.length !== 1) {
    return undefined;
  }
  const [candidate] = entries;
  if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
    return undefined;
  }
  const id = (candidate as Readonly<Record<string, unknown>>).id;
  return typeof id === 'string' && id.trim() !== '' ? id : undefined;
}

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
});

afterAll(async () => {
  await pluginHost?.revoke();
  await rm(catalogRoot, { recursive: true, force: true });
});

describe('随发行物提供的完整 CLI 插件目录', () => {
  it('所有启用插件可在同一进程完成激活，不受公开入口副作用污染', () => {
    expect(pluginHost.diagnostics).toEqual([]);
    /*
     * 唯一允许的"未满员"：声明了**可选**依赖、而该依赖不在 CLI 档位里。点名成表，
     * 多出任何一个（包括必需依赖缺失、版本不符、声明缺漏）都会红。
     */
    const optionalGapPlugins = new Set(
      pluginHost.outcomes
        .filter(
          (outcome) =>
            outcome.state === 'degraded' &&
            outcome.code === 'PLUGIN_OPTIONAL_DEPENDENCY_MISSING' &&
            outcome.missingDeclarations === undefined,
        )
        .map((outcome) => outcome.pluginId),
    );
    expect([...optionalGapPlugins]).toEqual(['@topos/plugin-automation']);
    expect(
      pluginHost.outcomes.filter(
        (outcome) => outcome.state !== 'active' && !optionalGapPlugins.has(outcome.pluginId),
      ),
    ).toEqual([]);
    expect(
      pluginHost.catalog.filter(
        (entry) => entry.state !== 'active' && !optionalGapPlugins.has(entry.manifest.id),
      ),
    ).toEqual([]);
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

  it('图像理解从发行清单读取可选 consumed slot 并完成真实注册', () => {
    const imageUnderstanding = pluginHost.catalog.find(
      (entry) => entry.manifest.id === '@topos/plugin-image-understanding',
    );
    const declaredSlot = soleDeclaredSlotId(
      imageUnderstanding?.manifest.declares.consumedSlots ?? [],
    );
    const registeredSlots = pluginHost.registry
      .list('consumed-slot')
      .filter((record) => record.plugin.id === imageUnderstanding?.manifest.id)
      .map((record) => record.id);

    expect(declaredSlot).not.toBeUndefined();
    expect(registeredSlots).toEqual([declaredSlot]);
  });
});
