import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { discoverInstalledPlugins } from '@/index.js';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function pluginPackage(id: string): Record<string, unknown> {
  return {
    name: id,
    version: '1.0.0',
    toposPlugin: {
      protocol: '1.0',
      runtime: { entry: 'index.mjs' },
      capability: {
        key: id,
        title: id,
        description: id,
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
  };
}

function makeDirectory(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-plugin-discovery-'));
  roots.push(root);
  return root;
}

function putPlugin(parent: string, directory: string, id: string): string {
  const root = path.join(parent, directory);
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify(pluginPackage(id)));
  fs.writeFileSync(path.join(root, 'index.mjs'), 'export default { activate() {} };');
  return root;
}

describe('installed 插件发现', () => {
  it('发现、解析和摘要期间不执行入口，候选来源统一标记为 installed', async () => {
    const root = makeDirectory();
    putPlugin(root, 'example', '@scope/example');

    const discovery = await discoverInstalledPlugins(root);

    expect(discovery.rejected).toEqual([]);
    expect(discovery.candidates).toHaveLength(1);
    expect(discovery.candidates[0]).toMatchObject({
      source: 'installed',
      digest: expect.stringMatching(/^sha256:[a-f0-9]{64}$/u),
      manifest: { id: '@scope/example' },
    });
    expect(Reflect.ownKeys(discovery.candidates[0] ?? {})).not.toEqual(
      expect.arrayContaining(['load', 'loadMigration', 'loadExpertPackageMigration']),
    );
  });

  it('坏包只拒绝自己，目录缺失视为空集合', async () => {
    const root = makeDirectory();
    putPlugin(root, 'healthy', '@scope/healthy');
    fs.mkdirSync(path.join(root, 'broken'));
    fs.writeFileSync(path.join(root, 'broken', 'package.json'), '{');

    const discovery = await discoverInstalledPlugins(root);
    const missing = await discoverInstalledPlugins(path.join(root, 'absent'));

    expect(discovery.candidates.map((one) => one.manifest.id)).toEqual(['@scope/healthy']);
    expect(discovery.rejected).toEqual([
      expect.objectContaining({ directory: 'broken', code: 'PLUGIN_MANIFEST_INVALID' }),
    ]);
    expect(missing).toEqual({ candidates: [], rejected: [] });
  });

  it('忽略文档 cleanup 遗留的空目录，但非空无清单目录仍产生拒绝诊断', async () => {
    const root = makeDirectory();
    fs.mkdirSync(path.join(root, 'cleaned-owner-doc'));
    fs.mkdirSync(path.join(root, 'orphan-directory', 'nested'), { recursive: true });
    fs.mkdirSync(path.join(root, 'orphan-file'));
    fs.writeFileSync(path.join(root, 'orphan-file', 'preferences.json'), '{}');

    const discovery = await discoverInstalledPlugins(root);

    expect(discovery.candidates).toEqual([]);
    expect(discovery.rejected).toEqual([
      expect.objectContaining({
        directory: 'orphan-directory',
        code: 'PLUGIN_ENTRY_INVALID',
      }),
      expect.objectContaining({
        directory: 'orphan-file',
        code: 'PLUGIN_ENTRY_INVALID',
      }),
    ]);
  });

  it('包树内有符号链接时拒绝摘要，避免未批准字节逃出摘要范围', async () => {
    const root = makeDirectory();
    const pluginRoot = putPlugin(root, 'linked', '@scope/linked');
    fs.symlinkSync(path.join(pluginRoot, 'index.mjs'), path.join(pluginRoot, 'alias.mjs'));

    const discovery = await discoverInstalledPlugins(root);

    expect(discovery.candidates).toEqual([]);
    expect(discovery.rejected).toEqual([
      expect.objectContaining({ directory: 'linked', code: 'PLUGIN_DIGEST_FAILED' }),
    ]);
  });
});
