import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import {
  loadBundledPluginCandidates,
  pluginPackageDigest,
  stageWorkspaceBundledPluginCatalog,
} from '@/index.js';
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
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

describe('发行编译映射裁剪', () => {
  it('files 把 dist 声明为普通文件时保留原有发行语义', async () => {
    const [root, catalogRoot] = await workspaceAndCatalog('topos-dist-file');
    await plugin(root, 'selected', '@fixture/selected', { type: 'module' });
    const source = path.join(root, 'packages', 'selected');
    const manifestPath = path.join(source, 'package.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.toposPlugin.runtime.entry = 'dist';
    await writeFile(manifestPath, JSON.stringify(manifest));
    await rm(path.join(source, 'dist'), { recursive: true });
    const code = 'export const activate = () => undefined;';
    await writeFile(path.join(source, 'dist'), code);

    const catalog = await stageWorkspaceBundledPluginCatalog(
      root,
      desktopPolicy('@fixture/selected'),
      'desktop',
      catalogRoot,
    );

    expect(
      await readFile(path.join(catalogRoot, catalog.entries[0]!.packageRoot, 'dist'), 'utf8'),
    ).toBe(code);
    expect((await loadBundledPluginCandidates(catalog, catalogRoot)).rejected).toEqual([]);
  });

  it('发行目录省去编译映射，保留运行资源与声明，严格校验仍拒绝代码篡改', async () => {
    const [root, catalogRoot] = await workspaceAndCatalog('topos-runtime-files');
    await plugin(root, 'selected', '@fixture/selected', {
      type: 'module',
      files: ['dist', 'assets'],
      dependencies: { 'fixture-dependency': '1.0.0' },
    });
    await npmPackage(root, 'fixture-dependency');
    const source = path.join(root, 'packages', 'selected');
    const dependency = path.join(root, 'node_modules', 'fixture-dependency');
    await writeFile(
      path.join(source, 'dist', 'plugin.js'),
      "export { default as marker } from 'fixture-dependency'; export const activate = () => undefined;",
    );
    for (const [directory, files] of [
      [
        path.join(source, 'dist'),
        ['plugin.js.map', 'plugin.d.ts', 'plugin.d.ts.map', 'region.map', 'data.wasm'],
      ],
      [path.join(source, 'assets'), ['example.js', 'example.js.map']],
      [dependency, ['index.js.map', 'index.d.ts', 'index.d.ts.map', 'LICENSE', 'data.wasm']],
    ] as const) {
      await mkdir(directory, { recursive: true });
      await Promise.all(files.map((file) => writeFile(path.join(directory, file), 'fixture')));
    }

    const catalog = await stageWorkspaceBundledPluginCatalog(
      root,
      desktopPolicy('@fixture/selected'),
      'desktop',
      catalogRoot,
    );
    const staged = path.join(catalogRoot, catalog.entries[0]!.packageRoot);
    expect((await readdir(path.join(staged, 'dist'))).sort()).toEqual([
      'data.wasm',
      'plugin.d.ts',
      'plugin.js',
      'region.map',
    ]);
    expect((await readdir(path.join(staged, 'assets'))).sort()).toEqual([
      'example.js',
      'example.js.map',
    ]);
    expect(
      (await readdir(path.join(catalogRoot, 'node_modules', 'fixture-dependency'))).sort(),
    ).toEqual(['LICENSE', 'data.wasm', 'index.d.ts', 'index.js', 'package.json']);
    expect(await readFile(path.join(source, 'dist', 'plugin.js.map'), 'utf8')).toBe('fixture');
    expect((await loadBundledPluginCandidates(catalog, catalogRoot)).rejected).toEqual([]);
    const entryUrl = pathToFileURL(path.join(staged, 'dist', 'plugin.js')).href;
    const { stdout } = await promisify(execFile)(process.execPath, [
      '--input-type=module',
      '-e',
      `const plugin = await import(${JSON.stringify(entryUrl)}); console.log(plugin.marker);`,
    ]);
    expect(stdout.trim()).toBe('1');
    await writeFile(path.join(staged, 'dist', 'plugin.js'), 'export const activate = () => 1;');
    const tampered = await loadBundledPluginCandidates(catalog, catalogRoot);
    expect(tampered.candidates).toEqual([]);
    expect(tampered.rejected).toMatchObject([{ code: 'PLUGIN_DIGEST_MISMATCH' }]);
  });
});

it('原生依赖按目标裁剪后再封存摘要，后续幂等筛选不破坏严格校验', async () => {
  const [root, catalogRoot] = await workspaceAndCatalog('topos-native-digest');
  await plugin(root, 'selected', '@fixture/selected', {
    dependencies: { 'fixture-native': '1.0.0' },
  });
  await npmPackage(root, 'fixture-native');
  const nativeSource = path.join(root, 'node_modules', 'fixture-native');
  for (const directory of ['prebuilds/target', 'prebuilds/foreign', 'build/Release', 'deps']) {
    await mkdir(path.join(nativeSource, directory), { recursive: true });
    await writeFile(path.join(nativeSource, directory, 'native.node'), directory);
  }
  const prepareRuntimeDependencies = async (stagedRoot: string) => {
    const native = path.join(stagedRoot, 'node_modules', 'fixture-native');
    await Promise.all(
      ['prebuilds/foreign', 'build', 'deps'].map((directory) =>
        rm(path.join(native, directory), { recursive: true, force: true }),
      ),
    );
  };
  const catalog = await stageWorkspaceBundledPluginCatalog(
    root,
    desktopPolicy('@fixture/selected'),
    'desktop',
    catalogRoot,
    { prepareRuntimeDependencies },
  );
  // 再次目标整备必须幂等；第一次删文件推迟到封存后会导致这里摘要不一致。
  await prepareRuntimeDependencies(catalogRoot);
  expect(await pluginPackageDigest(path.join(catalogRoot, 'node_modules'))).toBe(
    catalog.runtimeDependencies?.digest,
  );
  expect((await loadBundledPluginCandidates(catalog, catalogRoot)).rejected).toEqual([]);
  expect((await loadBundledPluginCandidates(catalog, catalogRoot)).candidates).toHaveLength(1);
  await writeFile(
    path.join(catalogRoot, 'node_modules', 'fixture-native', 'prebuilds/target/native.node'),
    'tampered',
  );
  expect((await loadBundledPluginCandidates(catalog, catalogRoot)).rejected).toMatchObject([
    { code: 'PLUGIN_DEPENDENCY_DIGEST_MISMATCH' },
  ]);
});
