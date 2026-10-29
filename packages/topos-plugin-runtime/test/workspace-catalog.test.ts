import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import {
  generateWorkspaceBundledPluginCatalog,
  loadBundledPluginCandidates,
  stageWorkspaceBundledPluginCatalog,
} from '@/index.js';

const roots: string[] = [];
const execFileAsync = promisify(execFile);

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map(async (root) => rm(root, { recursive: true, force: true })),
  );
});

async function plugin(
  root: string,
  directory: string,
  name: string,
  extra: Readonly<Record<string, unknown>> = {},
): Promise<void> {
  const packageRoot = path.join(root, 'packages', directory);
  await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
  await writeFile(
    path.join(packageRoot, 'dist', 'plugin.js'),
    'export const activate = () => undefined;\n',
  );
  await writeFile(
    path.join(packageRoot, 'package.json'),
    JSON.stringify({
      name,
      version: '1.0.0',
      files: ['dist'],
      ...extra,
      toposPlugin: {
        protocol: '1.0',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: name,
          title: name,
          description: name,
          defaultEnabled: true,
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
    }),
  );
}

describe('workspace bundled catalog', () => {
  it('只按发行策略选包并输出与机器路径无关的确定目录', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-workspace-catalog-'));
    roots.push(root);
    await plugin(root, 'selected', '@fixture/selected');
    await plugin(root, 'ignored', '@fixture/ignored');
    await mkdir(path.join(root, 'packages', 'selected', 'node_modules'));
    await symlink(
      path.join(root, 'packages', 'ignored'),
      path.join(root, 'packages', 'selected', 'node_modules', 'ignored'),
    );
    const policy = JSON.stringify({
      version: 1,
      profiles: {
        cli: {
          plugins: [
            {
              package: '@fixture/selected',
              trusted: true,
              removable: false,
              nativeCapabilities: [],
            },
          ],
        },
      },
    });

    const first = await generateWorkspaceBundledPluginCatalog(root, policy, 'cli');
    const second = await generateWorkspaceBundledPluginCatalog(root, policy, 'cli');

    expect(first).toEqual(second);
    expect(first.entries).toHaveLength(1);
    expect(first.entries[0]).toMatchObject({
      manifest: { id: '@fixture/selected' },
      packageRoot: 'packages/selected',
    });
    expect(JSON.stringify(first)).not.toContain(root);
  });

  it('只为发行策略选中的包计算摘要，未选中的包内容不参与目录生成', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-workspace-catalog-'));
    roots.push(root);
    await plugin(root, 'selected', '@fixture/selected');
    await plugin(root, 'ignored', '@fixture/ignored');
    // 摘要拒绝包内符号链接；若未选中的包也被摘要，生成就会因它失败。
    await symlink(
      path.join(root, 'packages', 'ignored', 'dist', 'plugin.js'),
      path.join(root, 'packages', 'ignored', 'dist', 'linked.js'),
    );
    const policy = JSON.stringify({
      version: 1,
      profiles: {
        cli: {
          plugins: [
            {
              package: '@fixture/selected',
              trusted: true,
              removable: false,
              nativeCapabilities: [],
            },
          ],
        },
      },
    });

    const catalog = await generateWorkspaceBundledPluginCatalog(root, policy, 'cli');

    expect(catalog.entries.map((entry) => entry.manifest.id)).toEqual(['@fixture/selected']);
  });

  it('复制到独立 catalog 根后，摘要可由严格 loader 复验', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-workspace-stage-'));
    const catalogRoot = await mkdtemp(path.join(os.tmpdir(), 'topos-plugin-catalog-'));
    roots.push(root, catalogRoot);
    await plugin(root, 'selected', '@fixture/selected');
    await mkdir(path.join(root, 'packages', 'selected', 'node_modules'));
    await symlink(
      path.join(root, 'packages', 'selected', 'dist'),
      path.join(root, 'packages', 'selected', 'node_modules', 'ignored'),
    );
    const policy = JSON.stringify({
      version: 1,
      profiles: {
        desktop: {
          plugins: [
            {
              package: '@fixture/selected',
              trusted: true,
              removable: false,
              nativeCapabilities: [],
            },
          ],
        },
      },
    });

    const catalog = await stageWorkspaceBundledPluginCatalog(root, policy, 'desktop', catalogRoot);
    const loaded = await loadBundledPluginCandidates(catalog, catalogRoot, {
      importModule: async () => ({ activate: () => undefined }),
    });

    expect(loaded.rejected).toEqual([]);
    expect(loaded.candidates).toHaveLength(1);
    expect(catalog.entries[0]?.packageRoot).toMatch(/^packages\/p_[A-Za-z0-9_-]+\/[a-f0-9]{64}$/u);
    // 写入方的落点必须过得了随发行物目录的结构核对：两边任何一侧改布局，这里先红。
    const structural = await loadBundledPluginCandidates(catalog, catalogRoot, {
      importModule: async () => ({ activate: () => undefined }),
      contentVerification: 'structural',
    });
    expect(structural.rejected).toEqual([]);
    expect(structural.candidates).toHaveLength(1);
  });

  it('源工作区离线后，暂存插件仍能从自己的生产依赖闭包直接加载', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-workspace-dependencies-'));
    const catalogRoot = await mkdtemp(path.join(os.tmpdir(), 'topos-plugin-dependencies-'));
    roots.push(root, catalogRoot);
    await plugin(root, 'selected', '@fixture/selected');
    const selectedRoot = path.join(root, 'packages', 'selected');
    await writeFile(
      path.join(selectedRoot, 'package.json'),
      JSON.stringify({
        name: '@fixture/selected',
        version: '1.0.0',
        type: 'module',
        files: ['dist'],
        dependencies: { 'fixture-dependency': '1.0.0' },
        toposPlugin: {
          protocol: '1.0',
          runtime: { entry: 'dist/plugin.js' },
          capability: {
            key: '@fixture/selected',
            title: 'selected',
            description: 'selected',
            defaultEnabled: true,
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
      }),
    );
    await writeFile(
      path.join(selectedRoot, 'dist', 'plugin.js'),
      "import marker from 'fixture-dependency'; export default { activate() { return marker; } };\n",
    );
    const dependencyRoot = path.join(root, 'node_modules', 'fixture-dependency');
    await mkdir(dependencyRoot, { recursive: true });
    await writeFile(
      path.join(dependencyRoot, 'package.json'),
      JSON.stringify({ name: 'fixture-dependency', version: '1.0.0', type: 'module' }),
    );
    await writeFile(path.join(dependencyRoot, 'index.js'), "export default 'from-staging';\n");
    await mkdir(path.join(selectedRoot, 'node_modules'), { recursive: true });
    await symlink(dependencyRoot, path.join(selectedRoot, 'node_modules', 'fixture-dependency'));
    const policy = JSON.stringify({
      version: 1,
      profiles: {
        desktop: {
          plugins: [
            {
              package: '@fixture/selected',
              trusted: true,
              removable: false,
              nativeCapabilities: [],
            },
          ],
        },
      },
    });

    const catalog = await stageWorkspaceBundledPluginCatalog(root, policy, 'desktop', catalogRoot);
    const entry = catalog.entries[0];
    expect(entry).toBeDefined();
    await rename(path.join(root, 'node_modules'), path.join(root, 'source-offline'));
    const entryPath = path.join(catalogRoot, entry?.packageRoot ?? '', 'dist', 'plugin.js');

    const { stdout } = await execFileAsync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const plugin = await import(${JSON.stringify(pathToFileURL(entryPath).href)}); console.log(plugin.default.activate());`,
      ],
      { cwd: catalogRoot },
    );
    expect(stdout.trim()).toBe('from-staging');

    await writeFile(
      path.join(
        catalogRoot,
        catalog.runtimeDependencies?.root ?? '',
        'fixture-dependency',
        'index.js',
      ),
      "export default 'tampered';\n",
    );
    const tampered = await loadBundledPluginCandidates(catalog, catalogRoot);
    expect(tampered.candidates).toEqual([]);
    expect(tampered.rejected).toMatchObject([{ code: 'PLUGIN_DEPENDENCY_DIGEST_MISMATCH' }]);
  });
});

function desktopPolicy(name: string): string {
  return JSON.stringify({
    version: 1,
    profiles: {
      desktop: {
        plugins: [{ package: name, trusted: true, removable: false, nativeCapabilities: [] }],
      },
    },
  });
}

async function workspaceAndCatalog(prefix: string): Promise<readonly [string, string]> {
  const root = await mkdtemp(path.join(os.tmpdir(), `${prefix}-workspace-`));
  const catalogRoot = await mkdtemp(path.join(os.tmpdir(), `${prefix}-catalog-`));
  roots.push(root, catalogRoot);
  return [root, catalogRoot];
}

/** 在工作区根 node_modules 下放一个最小包；`fields` 合入它的 package.json。 */
async function npmPackage(
  root: string,
  name: string,
  fields: Readonly<Record<string, unknown>> = {},
): Promise<void> {
  const dir = path.join(root, 'node_modules', name);
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, 'package.json'),
    JSON.stringify({ name, version: '1.0.0', main: 'index.js', ...fields }),
  );
  await writeFile(path.join(dir, 'index.js'), 'module.exports = 1;\n');
}

describe('catalog 只收发行文件', () => {
  it('staged 插件只含 files 声明与 package.json / README，不带 src、test、coverage，入口仍可由纯 Node 加载', async () => {
    const [root, catalogRoot] = await workspaceAndCatalog('topos-published-files');
    await plugin(root, 'selected', '@fixture/selected', { type: 'module' });
    const packageRoot = path.join(root, 'packages', 'selected');
    for (const [relative, text] of [
      ['src/plugin.ts', 'export {};\n'],
      ['test/plugin.test.ts', 'export {};\n'],
      ['coverage/index.html', '<html></html>\n'],
      ['README.md', '# fixture\n'],
      ['tsconfig.json', '{}\n'],
    ] as const) {
      await mkdir(path.dirname(path.join(packageRoot, relative)), { recursive: true });
      await writeFile(path.join(packageRoot, relative), text);
    }

    const catalog = await stageWorkspaceBundledPluginCatalog(
      root,
      desktopPolicy('@fixture/selected'),
      'desktop',
      catalogRoot,
    );
    const staged = path.join(catalogRoot, catalog.entries[0]?.packageRoot ?? '');

    expect((await readdir(staged)).sort()).toEqual(['README.md', 'dist', 'package.json']);
    const loaded = await loadBundledPluginCandidates(catalog, catalogRoot);
    expect(loaded.rejected).toEqual([]);
    const { stdout } = await execFileAsync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const plugin = await import(${JSON.stringify(pathToFileURL(path.join(staged, 'dist', 'plugin.js')).href)}); console.log(typeof plugin.activate);`,
      ],
      { cwd: catalogRoot },
    );
    expect(stdout.trim()).toBe('function');
  });

  it('未声明 files 的插件拒绝进 catalog，不退回整包照搬', async () => {
    const [root, catalogRoot] = await workspaceAndCatalog('topos-no-files');
    await plugin(root, 'selected', '@fixture/selected', { files: undefined });

    await expect(
      stageWorkspaceBundledPluginCatalog(
        root,
        desktopPolicy('@fixture/selected'),
        'desktop',
        catalogRoot,
      ),
    ).rejects.toThrow(/files/u);
  });
});

describe('catalog 的原生可选依赖按目标平台选', () => {
  async function nativeFanOut(root: string, installed: readonly string[]): Promise<void> {
    await plugin(root, 'selected', '@fixture/selected', {
      dependencies: { 'native-parent': '1.0.0' },
    });
    await npmPackage(root, 'native-parent', {
      optionalDependencies: { 'native-fakeos-a': '1.0.0', 'native-fakeos-b': '1.0.0' },
    });
    for (const variant of installed) {
      await npmPackage(root, `native-${variant}`, { os: [variant], cpu: ['x64'] });
    }
  }

  it('铺的是目标平台那一份，不是构建机那一份', async () => {
    const [root, catalogRoot] = await workspaceAndCatalog('topos-native-target');
    await nativeFanOut(root, ['fakeos-a', 'fakeos-b']);

    await stageWorkspaceBundledPluginCatalog(
      root,
      desktopPolicy('@fixture/selected'),
      'desktop',
      catalogRoot,
      { target: { os: 'fakeos-b', cpu: 'x64' } },
    );
    const modules = await readdir(path.join(catalogRoot, 'node_modules'));

    expect(modules).toContain('native-fakeos-b');
    expect(modules).not.toContain('native-fakeos-a');
  });

  it('目标平台那一份没装时当场报错，不静默铺一棵到目标机器上加载即炸的树', async () => {
    const [root, catalogRoot] = await workspaceAndCatalog('topos-native-missing');
    await nativeFanOut(root, ['fakeos-a']);

    await expect(
      stageWorkspaceBundledPluginCatalog(
        root,
        desktopPolicy('@fixture/selected'),
        'desktop',
        catalogRoot,
        { target: { os: 'fakeos-b', cpu: 'x64' } },
      ),
    ).rejects.toThrow(/native-fakeos-b/u);
  });
});

describe('catalog 的插件级并发暂存', () => {
  it('某个插件暂存失败时整体失败，且不留下半成品之外的静默成功', async () => {
    const [root, catalogRoot] = await workspaceAndCatalog('topos-stage-failure');
    await plugin(root, 'healthy', '@fixture/healthy');
    await plugin(root, 'broken', '@fixture/broken');
    // 命名管道摘要时被跳过（非文件非目录），复制时 cp 拒绝：失败只发生在并发的暂存阶段。
    await execFileAsync('mkfifo', [path.join(root, 'packages', 'broken', 'dist', 'pipe')]);
    const policy = JSON.stringify({
      version: 1,
      profiles: {
        desktop: {
          plugins: ['@fixture/healthy', '@fixture/broken'].map((name) => ({
            package: name,
            trusted: true,
            removable: false,
            nativeCapabilities: [],
          })),
        },
      },
    });

    await expect(
      stageWorkspaceBundledPluginCatalog(root, policy, 'desktop', catalogRoot),
    ).rejects.toThrow();
  });
});
