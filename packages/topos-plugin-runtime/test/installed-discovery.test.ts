import fs from 'node:fs';
import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { captureCompatCapsule } from '@/compat-capsule.js';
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

function compareSnapshotsInChild(left: string, right: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [
        '--input-type=module',
        '--eval',
        [
          'const left = await import(process.argv[1]);',
          'const right = await import(process.argv[2]);',
          'console.log(JSON.stringify({ sameNamespace: left === right, sameDefault: left.default === right.default }));',
        ].join(' '),
        left,
        right,
      ],
      (error, stdout) => {
        if (error !== null) {
          reject(error);
          return;
        }
        resolve(JSON.parse(stdout) as unknown);
      },
    );
  });
}

describe('installed 插件发现', () => {
  it('compat capsule 只摘要规范入口与字节，并从不可变内容快照加载', async () => {
    const root = makeDirectory();
    const pluginRoot = putPlugin(root, 'compat', '@scope/compat');
    const entry = 'compat/index.mjs';
    fs.mkdirSync(path.join(pluginRoot, 'compat'));
    fs.writeFileSync(path.join(pluginRoot, entry), "export const marker = 'trusted';\n");
    const importModule = vi.fn(async (specifier: string) => ({ specifier }));

    const capsule = await captureCompatCapsule(
      pluginRoot,
      entry,
      '1.0.0',
      { ownerId: '@scope/compat', runtimeId: 'runtime-a' },
      importModule,
    );
    fs.writeFileSync(path.join(pluginRoot, 'unrelated.txt'), '不属于 capsule');
    const afterUnrelatedChange = await captureCompatCapsule(pluginRoot, entry, '1.0.0', {
      ownerId: '@scope/compat',
      runtimeId: 'runtime-b',
    });
    fs.writeFileSync(
      path.join(pluginRoot, 'compat/other.mjs'),
      "export const marker = 'trusted';\n",
    );
    const otherPath = await captureCompatCapsule(pluginRoot, 'compat/other.mjs', '1.0.0', {
      ownerId: '@scope/compat',
      runtimeId: 'runtime-c',
    });
    fs.writeFileSync(path.join(pluginRoot, entry), "export const marker = 'replaced';\n");

    const loaded = await capsule.load();
    expect(capsule.identity.digest).toMatch(/^sha256:[a-f0-9]{64}$/u);
    expect(afterUnrelatedChange.identity.digest).toBe(capsule.identity.digest);
    expect(otherPath.identity.digest).not.toBe(capsule.identity.digest);
    expect(loaded).toEqual({ specifier: expect.stringMatching(/^data:text\/javascript;base64,/u) });
    const specifier = importModule.mock.calls[0]?.[0];
    const encoded = specifier!.split(',')[1]!.split('#')[0]!;
    expect(Buffer.from(encoded, 'base64').toString('utf8')).toBe(
      "export const marker = 'trusted';\n",
    );
    expect(specifier).toContain(`#${capsule.identity.digest}`);
  });

  it('entry 先规范化再进入摘要，direct 与 ./ 形式共享同一 artifact identity', async () => {
    const root = makeDirectory();
    const pluginRoot = putPlugin(root, 'canonical-entry', '@scope/canonical-entry');
    fs.writeFileSync(path.join(pluginRoot, 'compat.mjs'), 'export default { trusted: true };\n');

    const direct = await captureCompatCapsule(pluginRoot, 'compat.mjs', '1.0.0', {
      ownerId: '@scope/canonical-entry',
      runtimeId: 'runtime-a',
    });
    const dotted = await captureCompatCapsule(pluginRoot, './compat.mjs', '1.0.0', {
      ownerId: '@scope/canonical-entry',
      runtimeId: 'runtime-b',
    });

    expect(dotted.identity).toEqual(direct.identity);
  });

  it.each([
    ["export default import('data:text/javascript,export default 1');\n", 'dynamic import'],
    ["export default eval('({ trusted: false })');\n", 'direct eval'],
    ["export default Function('return ({ trusted: false })')();\n", 'Function'],
    ["const execute = eval; export default execute('({ trusted: false })');\n", 'indirect eval'],
    ["export default globalThis.eval('({ trusted: false })');\n", 'globalThis.eval'],
  ])('声明式 capsule 拒绝 %s 字符串代码入口（%s）', async (source) => {
    const root = makeDirectory();
    const pluginRoot = putPlugin(root, 'string-code', '@scope/string-code');
    fs.writeFileSync(path.join(pluginRoot, 'compat.mjs'), source);

    await expect(
      captureCompatCapsule(pluginRoot, 'compat.mjs', '1.0.0', {
        ownerId: '@scope/string-code',
        runtimeId: 'runtime-a',
      }),
    ).rejects.toThrow(/声明式数据/u);
  });

  it('声明式 capsule 接受括号包裹的有限数据字面量', async () => {
    const root = makeDirectory();
    const pluginRoot = putPlugin(root, 'parenthesized-data', '@scope/parenthesized-data');
    fs.writeFileSync(
      path.join(pluginRoot, 'compat.mjs'),
      'export default ({ nested: [null, true, -1] });\n',
    );

    await expect(
      captureCompatCapsule(pluginRoot, 'compat.mjs', '1.0.0', {
        ownerId: '@scope/parenthesized-data',
        runtimeId: 'runtime-a',
      }),
    ).resolves.toMatchObject({ identity: { version: '1.0.0' } });
  });

  it('声明式 capsule 在解析前拒绝超过程序字节上限的来源', async () => {
    const root = makeDirectory();
    const pluginRoot = putPlugin(root, 'oversized-program', '@scope/oversized-program');
    fs.writeFileSync(
      path.join(pluginRoot, 'compat.mjs'),
      `export default { trusted: true };/*${'x'.repeat(1_100_000)}*/\n`,
    );

    await expect(
      captureCompatCapsule(pluginRoot, 'compat.mjs', '1.0.0', {
        ownerId: '@scope/oversized-program',
        runtimeId: 'runtime-a',
      }),
    ).rejects.toThrow(/程序.*字节/u);
  });

  it.each([
    ['export default `text`;\n', 'template'],
    ['export default 1n;\n', 'bigint'],
    ['export default /text/u;\n', 'regexp'],
    ['export default tag`text`;\n', 'tagged template'],
    ['export default class Capsule {};\n', 'class'],
    ['export default class { static {} };\n', 'static block'],
    ['export default { __proto__: null, "__proto__": null };\n', 'duplicate proto'],
    ['export default { __pr\\u006fto__: null };\n', 'unicode proto key'],
    ['"use strict"; export default { trusted: true };\n', 'directive'],
    ['export default await Promise.resolve(1);\n', 'top-level await'],
    ['const value = { trusted: true }; export { value };\n', 'export alias'],
  ])('声明式 capsule 语法闭集拒绝 %s（%s）', async (source) => {
    const root = makeDirectory();
    const pluginRoot = putPlugin(root, 'syntax-boundary', '@scope/syntax-boundary');
    fs.writeFileSync(path.join(pluginRoot, 'compat.mjs'), source);

    await expect(
      captureCompatCapsule(pluginRoot, 'compat.mjs', '1.0.0', {
        ownerId: '@scope/syntax-boundary',
        runtimeId: 'runtime-a',
      }),
    ).rejects.toThrow(/声明式数据/u);
  });

  it('capture 公共边界拒绝经符号链接逃出 package root 的 capsule', async () => {
    const root = makeDirectory();
    const pluginRoot = putPlugin(root, 'linked-capsule', '@scope/linked-capsule');
    const outside = path.join(root, 'outside.mjs');
    fs.writeFileSync(outside, 'export default { outside: true };\n');
    fs.symlinkSync(outside, path.join(pluginRoot, 'compat.mjs'));

    await expect(
      captureCompatCapsule(pluginRoot, 'compat.mjs', '1.0.0', {
        ownerId: '@scope/linked-capsule',
        runtimeId: 'runtime-a',
      }),
    ).rejects.toThrow(/符号链接|包根/u);
  });

  it('capture 公共边界也拒绝仍指向 package root 内部的目录符号链接', async () => {
    const root = makeDirectory();
    const pluginRoot = putPlugin(root, 'internal-link', '@scope/internal-link');
    const actual = path.join(pluginRoot, 'actual');
    fs.mkdirSync(actual);
    fs.writeFileSync(path.join(actual, 'compat.mjs'), 'export default { trusted: true };\n');
    fs.symlinkSync(actual, path.join(pluginRoot, 'linked'));

    await expect(
      captureCompatCapsule(pluginRoot, 'linked/compat.mjs', '1.0.0', {
        ownerId: '@scope/internal-link',
        runtimeId: 'runtime-a',
      }),
    ).rejects.toThrow(/符号链接/u);
  });

  it('capture 公共边界拒绝把 package root 本身替换为根外符号链接', async () => {
    const root = makeDirectory();
    const actualRoot = putPlugin(root, 'actual-root', '@scope/root-link');
    fs.writeFileSync(path.join(actualRoot, 'compat.mjs'), 'export default { trusted: true };\n');
    const linkedRoot = path.join(root, 'linked-root');
    fs.symlinkSync(actualRoot, linkedRoot);

    await expect(
      captureCompatCapsule(linkedRoot, 'compat.mjs', '1.0.0', {
        ownerId: '@scope/root-link',
        runtimeId: 'runtime-a',
      }),
    ).rejects.toThrow(/包根.*真实目录/u);
  });

  it('capture 期间 package root 被同路径新目录替换时 fail closed', async () => {
    const root = makeDirectory();
    const pluginRoot = putPlugin(root, 'replace-root', '@scope/replace-root');
    fs.writeFileSync(path.join(pluginRoot, 'compat.mjs'), 'export default { trusted: true };\n');
    const displacedRoot = path.join(root, 'replace-root-original');

    await expect(
      captureCompatCapsule(
        pluginRoot,
        'compat.mjs',
        '1.0.0',
        { ownerId: '@scope/replace-root', runtimeId: 'runtime-a' },
        undefined,
        {
          afterPathInspection() {
            fs.renameSync(pluginRoot, displacedRoot);
            fs.mkdirSync(pluginRoot);
            fs.writeFileSync(
              path.join(pluginRoot, 'compat.mjs'),
              'export default { trusted: false };\n',
            );
          },
        },
      ),
    ).rejects.toThrow(/捕获期间发生变化/u);
  });

  it('capture 期间中间目录被同路径新目录替换时 fail closed', async () => {
    const root = makeDirectory();
    const pluginRoot = putPlugin(root, 'replace-directory', '@scope/replace-directory');
    const compatDirectory = path.join(pluginRoot, 'compat');
    const displacedDirectory = path.join(pluginRoot, 'compat-original');
    fs.mkdirSync(compatDirectory);
    fs.writeFileSync(
      path.join(compatDirectory, 'index.mjs'),
      'export default { trusted: true };\n',
    );

    await expect(
      captureCompatCapsule(
        pluginRoot,
        'compat/index.mjs',
        '1.0.0',
        { ownerId: '@scope/replace-directory', runtimeId: 'runtime-a' },
        undefined,
        {
          afterPathInspection() {
            fs.renameSync(compatDirectory, displacedDirectory);
            fs.mkdirSync(compatDirectory);
            fs.writeFileSync(
              path.join(compatDirectory, 'index.mjs'),
              'export default { trusted: false };\n',
            );
          },
        },
      ),
    ).rejects.toThrow(/捕获期间发生变化/u);
  });

  it('capture 期间叶文件被同路径新文件替换时 fail closed', async () => {
    const root = makeDirectory();
    const pluginRoot = putPlugin(root, 'replace-file', '@scope/replace-file');
    const compatFile = path.join(pluginRoot, 'compat.mjs');
    const displacedFile = path.join(pluginRoot, 'compat-original.mjs');
    fs.writeFileSync(compatFile, 'export default { trusted: true };\n');

    await expect(
      captureCompatCapsule(
        pluginRoot,
        'compat.mjs',
        '1.0.0',
        { ownerId: '@scope/replace-file', runtimeId: 'runtime-a' },
        undefined,
        {
          afterPathInspection() {
            fs.renameSync(compatFile, displacedFile);
            fs.writeFileSync(compatFile, 'export default { trusted: false };\n');
          },
        },
      ),
    ).rejects.toThrow(/捕获期间发生变化/u);
  });

  it('capsule instance identity 拒绝 NUL，避免 owner/runtime 拼接碰撞', async () => {
    const root = makeDirectory();
    const pluginRoot = putPlugin(root, 'nul-identity', '@scope/nul-identity');
    fs.writeFileSync(path.join(pluginRoot, 'compat.mjs'), 'export default { trusted: true };\n');

    await expect(
      captureCompatCapsule(pluginRoot, 'compat.mjs', '1.0.0', {
        ownerId: '@scope/nul-identity\0runtime-a',
        runtimeId: 'runtime-b',
      }),
    ).rejects.toThrow(/instance identity/u);
  });

  it('相同字节在不同 owner/runtime capsule instance 中不共享模块 namespace', async () => {
    const root = makeDirectory();
    const pluginRoot = putPlugin(root, 'isolated-capsule', '@scope/isolated-capsule');
    fs.writeFileSync(path.join(pluginRoot, 'compat.mjs'), 'export default { count: 0 };\n');
    const specifiers: string[] = [];
    const captureSpecifier = async (specifier: string): Promise<unknown> => {
      specifiers.push(specifier);
      return { specifier };
    };
    const left = await captureCompatCapsule(
      pluginRoot,
      'compat.mjs',
      '1.0.0',
      { ownerId: '@scope/owner-a', runtimeId: 'runtime-a' },
      captureSpecifier,
    );
    const right = await captureCompatCapsule(
      pluginRoot,
      'compat.mjs',
      '1.0.0',
      { ownerId: '@scope/owner-b', runtimeId: 'runtime-b' },
      captureSpecifier,
    );

    await left.load();
    await right.load();

    await expect(compareSnapshotsInChild(specifiers[0]!, specifiers[1]!)).resolves.toEqual({
      sameNamespace: false,
      sameDefault: false,
    });
  });

  it('compat capsule 的声明式数据子集拒绝 import 与 import.meta', async () => {
    const root = makeDirectory();
    const pluginRoot = putPlugin(root, 'compat-import', '@scope/compat-import');
    fs.writeFileSync(
      path.join(pluginRoot, 'compat.mjs'),
      "import fs from 'node:fs'; export { fs };\n",
    );

    await expect(
      captureCompatCapsule(pluginRoot, 'compat.mjs', '1.0.0', {
        ownerId: '@scope/compat-import',
        runtimeId: 'runtime-a',
      }),
    ).rejects.toThrow(/声明式数据/u);
  });

  it('installed discovery 与 bundled loader 对字符串代码使用同一捕获拒绝边界', async () => {
    const root = makeDirectory();
    const pluginRoot = putPlugin(root, 'unsafe-compat', '@scope/unsafe-compat');
    const packageDocument = pluginPackage('@scope/unsafe-compat');
    (packageDocument.toposPlugin as Record<string, unknown>).compat = {
      entry: 'compat.mjs',
      version: '1.0.0',
      legacyEventVersions: ['1.0'],
      ownedLegacyEventTypes: ['legacy.fixture.event'],
      ownedLegacyToolIds: [],
    };
    fs.writeFileSync(path.join(pluginRoot, 'package.json'), JSON.stringify(packageDocument));
    fs.writeFileSync(
      path.join(pluginRoot, 'compat.mjs'),
      "export default globalThis.eval('({ trusted: false })');\n",
    );
    const importModule = vi.fn();

    const discovery = await discoverInstalledPlugins(root, { importModule });

    expect(discovery.candidates).toEqual([]);
    expect(discovery.rejected).toEqual([
      expect.objectContaining({
        directory: 'unsafe-compat',
        code: 'PLUGIN_ENTRY_INVALID',
        reason: expect.stringMatching(/声明式数据/u),
      }),
    ]);
    expect(importModule).not.toHaveBeenCalled();
  });

  it('public installed discovery 只返回 capsule identity，不暴露未对账 loader', async () => {
    const root = makeDirectory();
    const pluginRoot = putPlugin(root, 'safe-compat', '@scope/safe-compat');
    const packageDocument = pluginPackage('@scope/safe-compat');
    (packageDocument.toposPlugin as Record<string, unknown>).compat = {
      entry: 'compat.mjs',
      version: '1.0.0',
      legacyEventVersions: ['1.0'],
      ownedLegacyEventTypes: ['legacy.fixture.event'],
      ownedLegacyToolIds: [],
    };
    fs.writeFileSync(path.join(pluginRoot, 'package.json'), JSON.stringify(packageDocument));
    fs.writeFileSync(path.join(pluginRoot, 'compat.mjs'), 'export default { trusted: true };\n');
    const importModule = vi.fn();

    const discovery = await discoverInstalledPlugins(root, { importModule });

    expect(discovery.candidates).toHaveLength(1);
    expect(discovery.candidates[0]?.compatArtifact).toEqual({
      version: '1.0.0',
      digest: expect.stringMatching(/^sha256:[a-f0-9]{64}$/u),
    });
    const candidate = discovery.candidates[0]!;
    expect(Reflect.ownKeys(candidate)).not.toContain('loadCompat');
    expect(Object.getOwnPropertySymbols(candidate)).toEqual([]);
    expect(
      Reflect.ownKeys(candidate).filter((key) => typeof Reflect.get(candidate, key) === 'function'),
    ).toEqual([]);
    expect(importModule).not.toHaveBeenCalled();
  });

  it('发现、解析和摘要期间不执行入口，候选来源统一标记为 installed', async () => {
    const root = makeDirectory();
    putPlugin(root, 'example', '@scope/example');
    const importModule = vi.fn(async () => ({ default: { activate() {} } }));

    const discovery = await discoverInstalledPlugins(root, { importModule });

    expect(importModule).not.toHaveBeenCalled();
    expect(discovery.rejected).toEqual([]);
    expect(discovery.candidates).toHaveLength(1);
    expect(discovery.candidates[0]).toMatchObject({
      source: 'installed',
      digest: expect.stringMatching(/^sha256:[a-f0-9]{64}$/u),
      manifest: { id: '@scope/example' },
    });
    expect(Reflect.ownKeys(discovery.candidates[0] ?? {})).not.toEqual(
      expect.arrayContaining(['load', 'loadMigration', 'loadExpertPackageMigration', 'loadCompat']),
    );
    expect(importModule).not.toHaveBeenCalled();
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
