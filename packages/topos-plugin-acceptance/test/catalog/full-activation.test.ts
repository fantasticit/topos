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
let defaultDisabledStates: readonly string[] = [];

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
  defaultDisabledStates = pluginHost.catalog
    .filter((entry) => !entry.manifest.capability.defaultEnabled)
    .map((entry) => entry.state);
  // 全目录激活是显式的测试授权，不改变发行清单的默认启用策略。
  await pluginHost.setEnabledPluginIds(new Set(catalog.entries.map((entry) => entry.manifest.id)));
});

afterAll(async () => {
  await pluginHost?.revoke();
  await rm(catalogRoot, { recursive: true, force: true });
});

describe('随发行物提供的完整 CLI 插件目录', () => {
  it('默认配置仍将声明为默认停用的目录项保持停用', () => {
    expect(defaultDisabledStates.length).toBeGreaterThan(0);
    expect(defaultDisabledStates.every((state) => state === 'disabled')).toBe(true);
  });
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
