import { mkdtemp, mkdir, writeFile, rm, readFile, cp, rename, readdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { DESKTOP_CATALOG_PACKAGES, stagePluginCatalog } from '../scripts/build-sidecar.mjs';
import { stageExternalRuntimeDependencies } from '../scripts/stage-runtime-dependencies.mjs';

const execFileAsync = promisify(execFile);

function buildLikeEnv(): NodeJS.ProcessEnv {
  const { NODE_PATH, NODE_OPTIONS, ...rest } = process.env;
  void NODE_PATH;
  void NODE_OPTIONS;
  return rest;
}

interface WorkspacePackageManifest {
  readonly files?: readonly string[];
  readonly name?: string;
  readonly topos?: { readonly runtimeDependencies?: readonly string[] };
}

async function catalogPackageWithRuntimeDependency(repoRoot: string, dependency: string) {
  const packagesRoot = path.join(repoRoot, 'packages');
  const packageDirs = (await readdir(packagesRoot, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const packages = (
    await Promise.all(
      packageDirs.map(async (dir) => {
        try {
          const manifest = JSON.parse(
            await readFile(path.join(packagesRoot, dir, 'package.json'), 'utf8'),
          ) as WorkspacePackageManifest;
          return { dir, manifest };
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            return undefined;
          }
          throw error;
        }
      }),
    )
  ).filter(
    (entry): entry is { dir: string; manifest: WorkspacePackageManifest } => entry !== undefined,
  );
  const catalogNames = new Set(DESKTOP_CATALOG_PACKAGES);
  const matches = packages.filter(
    ({ manifest }) =>
      manifest.name !== undefined &&
      catalogNames.has(manifest.name) &&
      manifest.topos?.runtimeDependencies?.includes(dependency) === true,
  );
  if (matches.length !== 1 || matches[0]?.manifest.name === undefined) {
    throw new Error(
      `desktop catalog 中应恰有一个包声明 ${dependency}，实际命中 ${String(matches.length)} 个。`,
    );
  }
  return { dir: matches[0].dir, name: matches[0].manifest.name, manifest: matches[0].manifest };
}

async function firstPublishedWebp(packageRoot: string, manifest: WorkspacePackageManifest) {
  if (manifest.files?.includes('assets') !== true) {
    throw new Error(
      `${manifest.name ?? packageRoot} 未公开 assets，无法选取发行中的 WebP fixture。`,
    );
  }
  const assets = path.join(packageRoot, 'assets');
  const webps = (await readdir(assets, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith('.webp'))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort();
  if (webps[0] === undefined) {
    throw new Error(`${manifest.name ?? packageRoot} 公开的 assets 中没有 WebP fixture。`);
  }
  return webps[0];
}

interface StagedPluginCatalog {
  readonly entries: readonly {
    readonly manifest: { readonly id: string; readonly runtime: { readonly entry: string } };
    readonly packageRoot: string;
  }[];
}

function stagedCatalogEntry(catalog: StagedPluginCatalog, packageName: string) {
  const matches = catalog.entries.filter((entry) => entry.manifest.id === packageName);
  if (matches.length !== 1 || matches[0] === undefined) {
    throw new Error(
      `desktop catalog 产物中应恰有一个 ${packageName} 入口，实际命中 ${String(matches.length)} 个。`,
    );
  }
  return matches[0];
}

it.each([
  ['import-only', { type: 'module', exports: { '.': { import: './index.js' } } }],
  ['buffer', { main: 'index.js' }],
  ['subpath-only', { exports: { './package.json': './package.json' } }],
  ['private-manifest', { exports: { '.': './index.js' } }],
])('装配明确声明的 npm 包 %s，不误用内置模块或遗漏受限导出', async (name, fields) => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-dependency-'));
  try {
    const host = path.join(root, 'packages', 'topos-host');
    const dependency = path.join(host, 'node_modules', name);
    await mkdir(dependency, { recursive: true });
    await writeFile(
      path.join(host, 'package.json'),
      JSON.stringify({ dependencies: { [name]: '1.0.0' } }),
    );
    await writeFile(
      path.join(dependency, 'package.json'),
      JSON.stringify({ name, version: '1.0.0', ...fields }),
    );
    await writeFile(path.join(dependency, 'index.js'), 'module.exports = { marker: 1 };');
    const staged: string[] = [];
    await stageExternalRuntimeDependencies({
      repoRoot: root,
      packages: [{ dir: 'topos-host', name: '@topos/host' }],
      copy: async (source: string, target: string) => {
        expect(await readFile(path.join(source, 'index.js'), 'utf8')).toContain('marker');
        staged.push(target);
      },
    });
    expect(staged).toEqual([path.join('node_modules', name)]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('共享依赖只复制一次，两个消费者都能在隔离产物中运行', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-shared-dependency-'));
  try {
    const host = path.join(root, 'packages', 'topos-host');
    await mkdir(host, { recursive: true });
    await writeFile(
      path.join(host, 'package.json'),
      JSON.stringify({ dependencies: { first: '1', second: '1' } }),
    );
    for (const name of ['first', 'second', 'shared']) {
      const dir = path.join(root, 'node_modules', name);
      await mkdir(dir, { recursive: true });
      await writeFile(
        path.join(dir, 'package.json'),
        JSON.stringify({
          name,
          version: '1',
          main: 'index.js',
          dependencies: name === 'shared' ? {} : { shared: '1' },
        }),
      );
      await writeFile(
        path.join(dir, 'index.js'),
        name === 'shared' ? 'module.exports = 42;' : 'module.exports = require("shared");',
      );
    }
    const output = path.join(root, 'output');
    const copied: string[] = [];
    await stageExternalRuntimeDependencies({
      repoRoot: root,
      packages: [{ dir: 'topos-host', name: '@topos/host' }],
      copy: async (source: string, target: string) => {
        copied.push(path.basename(source));
        await cp(source, path.join(output, target), {
          recursive: true,
          filter: (entry) => entry === source || path.basename(entry) !== 'node_modules',
        });
      },
    });
    await rename(path.join(root, 'node_modules'), path.join(root, 'source-offline'));
    const require_ = createRequire(path.join(output, 'entry.cjs'));
    expect([require_('first'), require_('second')]).toEqual([42, 42]);
    expect(copied.filter((name) => name === 'shared')).toHaveLength(1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('把 sharp 的平台可选原生链铺进 desktop catalog，并能从插件入口真实解码 WebP', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-sharp-catalog-'));
  try {
    const repoRoot = path.resolve(import.meta.dirname, '../../..');
    const runtimePackage = await catalogPackageWithRuntimeDependency(repoRoot, 'sharp');
    const catalogRoot = path.join(root, 'plugin-catalog');
    await stagePluginCatalog(catalogRoot);
    const catalog = JSON.parse(
      await readFile(path.join(catalogRoot, 'plugin-catalog.json'), 'utf8'),
    ) as StagedPluginCatalog;
    const entry = stagedCatalogEntry(catalog, runtimePackage.name);
    const packageRoot = path.join(catalogRoot, entry.packageRoot);
    const entryPath = path.join(packageRoot, entry.manifest.runtime.entry);
    const fixture = await firstPublishedWebp(packageRoot, runtimePackage.manifest);
    const script = `
      const { createRequire } = require('node:module');
      const requireFromEntry = createRequire(${JSON.stringify(entryPath)});
      const sharp = requireFromEntry('sharp');
      sharp(${JSON.stringify(fixture)}).raw().toBuffer({ resolveWithObject: true })
        .then(({ info }) => {
          process.stdout.write(JSON.stringify({ width: info.width, height: info.height }));
        })
        .catch((error) => { console.error(error); process.exit(1); });
    `;
    const result = await execFileAsync(process.execPath, ['-e', script], {
      cwd: catalogRoot,
      env: buildLikeEnv(),
    });
    const dimensions = JSON.parse(result.stdout) as { width: number; height: number };
    expect(dimensions.width).toBeGreaterThan(0);
    expect(dimensions.height).toBeGreaterThan(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);

it('递归可选原生依赖只铺目标平台，避免把其他架构装进 sidecar', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-target-dependency-'));
  try {
    const host = path.join(root, 'packages', 'topos-host');
    const parent = path.join(host, 'node_modules', 'parent');
    await mkdir(parent, { recursive: true });
    await writeFile(
      path.join(host, 'package.json'),
      JSON.stringify({ dependencies: { parent: '1' } }),
    );
    await writeFile(
      path.join(parent, 'package.json'),
      JSON.stringify({
        name: 'parent',
        main: 'index.js',
        optionalDependencies: { nativeArm: '1', nativeX64: '1', nativeWindows: '1' },
      }),
    );
    await writeFile(path.join(parent, 'index.js'), 'module.exports = 1;');
    for (const [name, os, cpu] of [
      ['nativeArm', 'darwin', 'arm64'],
      ['nativeX64', 'darwin', 'x64'],
      ['nativeWindows', 'win32', 'arm64'],
    ]) {
      const dependency = path.join(parent, 'node_modules', name);
      await mkdir(dependency, { recursive: true });
      await writeFile(
        path.join(dependency, 'package.json'),
        JSON.stringify({ name, main: 'index.js', os: [os], cpu: [cpu] }),
      );
      await writeFile(path.join(dependency, 'index.js'), 'module.exports = 1;');
    }
    const copied: string[] = [];
    await stageExternalRuntimeDependencies({
      repoRoot: root,
      packages: [{ dir: 'topos-host', name: '@topos/host' }],
      target: { os: 'darwin', cpu: 'arm64' },
      copy: async (_source: string, target: string) => copied.push(target),
    });
    expect(copied).toContain(path.join('node_modules', 'nativeArm'));
    expect(copied).not.toContain(path.join('node_modules', 'nativeX64'));
    expect(copied).not.toContain(path.join('node_modules', 'nativeWindows'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('工作区包缺少当前平台未安装的可选依赖时仍能装配 sidecar', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-optional-root-'));
  try {
    const core = path.join(root, 'packages', 'topos-core');
    await mkdir(core, { recursive: true });
    await writeFile(
      path.join(core, 'package.json'),
      JSON.stringify({ optionalDependencies: { 'windows-only': '1' } }),
    );
    await expect(
      stageExternalRuntimeDependencies({
        repoRoot: root,
        packages: [{ dir: 'topos-core', name: '@topos/core' }],
        target: { os: 'darwin', cpu: 'arm64' },
        copy: async () => undefined,
      }),
    ).resolves.toBeUndefined();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('插件声明后台依赖后，不要求安装仅由浏览器使用的依赖', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-node-dependency-'));
  try {
    const host = path.join(root, 'packages', 'topos-host');
    const server = path.join(host, 'node_modules', 'server');
    await mkdir(server, { recursive: true });
    await writeFile(
      path.join(host, 'package.json'),
      JSON.stringify({
        dependencies: { server: '1', browser: '1' },
        topos: { runtimeDependencies: ['server'] },
      }),
    );
    await writeFile(
      path.join(server, 'package.json'),
      JSON.stringify({ name: 'server', main: 'index.js' }),
    );
    await writeFile(path.join(server, 'index.js'), 'module.exports = 1;');
    const copied: string[] = [];
    await stageExternalRuntimeDependencies({
      repoRoot: root,
      packages: [{ dir: 'topos-host', name: '@topos/host' }],
      copy: async (source: string) => {
        copied.push(path.basename(source));
      },
    });
    expect(copied).toEqual(['server']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('传递依赖自己的后台选择同样生效，不把它的浏览器依赖拖进目录', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-transitive-node-dependency-'));
  try {
    const host = path.join(root, 'packages', 'topos-host');
    const middle = path.join(host, 'node_modules', 'middle');
    const server = path.join(middle, 'node_modules', 'server');
    await mkdir(server, { recursive: true });
    await writeFile(
      path.join(host, 'package.json'),
      JSON.stringify({ dependencies: { middle: '1' } }),
    );
    await writeFile(
      path.join(middle, 'package.json'),
      JSON.stringify({
        name: 'middle',
        dependencies: { server: '1', browser: '1' },
        topos: { runtimeDependencies: ['server'] },
      }),
    );
    await writeFile(path.join(middle, 'index.js'), 'module.exports = require("server");');
    await writeFile(
      path.join(server, 'package.json'),
      JSON.stringify({ name: 'server', main: 'index.js' }),
    );
    await writeFile(path.join(server, 'index.js'), 'module.exports = 1;');
    const copied: string[] = [];
    await stageExternalRuntimeDependencies({
      repoRoot: root,
      packages: [{ dir: 'topos-host', name: '@topos/host' }],
      copy: async (source: string) => copied.push(path.basename(source)),
    });
    expect(copied.sort()).toEqual(['middle', 'server']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('宿主与插件依赖同名不同版本时，隔离产物仍各自解析正确版本', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-versioned-dependency-'));
  try {
    const packages = [
      { dir: 'topos-host', name: '@topos/host' },
      { dir: 'plugin', name: '@topos/plugin' },
    ];
    for (const [index, one] of packages.entries()) {
      const consumer = path.join(root, 'packages', one.dir);
      const dependency = path.join(consumer, 'node_modules', 'shared');
      await mkdir(dependency, { recursive: true });
      await writeFile(
        path.join(consumer, 'package.json'),
        JSON.stringify({ dependencies: { shared: String(index + 1) } }),
      );
      await writeFile(
        path.join(dependency, 'package.json'),
        JSON.stringify({ name: 'shared', version: String(index + 1), main: 'index.js' }),
      );
      await writeFile(path.join(dependency, 'index.js'), `module.exports = ${index + 1};`);
    }
    const output = path.join(root, 'output');
    await stageExternalRuntimeDependencies({
      repoRoot: root,
      packages,
      copy: async (source: string, target: string) => {
        await cp(source, path.join(output, target), {
          recursive: true,
          filter: (entry) => entry === source || path.basename(entry) !== 'node_modules',
        });
      },
    });
    expect(createRequire(path.join(output, 'entry.cjs'))('shared')).toBe(1);
    expect(createRequire(path.join(output, 'node_modules/@topos/plugin/entry.cjs'))('shared')).toBe(
      2,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('循环依赖与局部版本共存时，复制完成后仍能按 Node 规则加载', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-cycle-dependency-'));
  try {
    const host = path.join(root, 'packages', 'topos-host');
    await mkdir(host, { recursive: true });
    await writeFile(
      path.join(host, 'package.json'),
      JSON.stringify({ dependencies: { first: '1', shared: '1' } }),
    );
    for (const [name, version, dependencies, source] of [
      [
        'first',
        '1',
        { second: '1', shared: '2' },
        'exports.value = 1; exports.other = require("second").value; exports.version = require("shared");',
      ],
      ['second', '1', { first: '1' }, 'exports.value = require("first").value + 1;'],
      ['shared', '1', {}, 'module.exports = 1;'],
      ['first/node_modules/shared', '2', {}, 'module.exports = 2;'],
    ] as const) {
      const dir = path.join(root, 'node_modules', name);
      await mkdir(dir, { recursive: true });
      await writeFile(
        path.join(dir, 'package.json'),
        JSON.stringify({ name: path.basename(name), version, dependencies, main: 'index.js' }),
      );
      await writeFile(path.join(dir, 'index.js'), source);
    }
    const output = path.join(root, 'output');
    await stageExternalRuntimeDependencies({
      repoRoot: root,
      packages: [{ dir: 'topos-host', name: '@topos/host' }],
      copy: async (source: string, target: string) => {
        await cp(source, path.join(output, target), {
          recursive: true,
          filter: (entry) => entry === source || path.basename(entry) !== 'node_modules',
        });
      },
    });
    await rename(path.join(root, 'node_modules'), path.join(root, 'source-offline'));
    const require_ = createRequire(path.join(output, 'entry.cjs'));
    expect(require_('shared')).toBe(1);
    expect(require_('first')).toEqual({ value: 1, other: 2, version: 2 });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('调用方显式排除的根依赖不铺进产物，其余依赖照常铺设', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-excluded-dependency-'));
  try {
    const host = path.join(root, 'packages', 'topos-host');
    await mkdir(host, { recursive: true });
    await writeFile(
      path.join(host, 'package.json'),
      JSON.stringify({
        dependencies: { kept: '1' },
        optionalDependencies: { 'windows-only': '1' },
      }),
    );
    for (const name of ['kept', 'windows-only']) {
      const dir = path.join(root, 'node_modules', name);
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0' }));
      await writeFile(path.join(dir, 'index.js'), 'module.exports = 1;');
    }
    const staged: string[] = [];
    const options = {
      repoRoot: root,
      packages: [{ dir: 'topos-host', name: '@topos/host' }],
      copy: async (_source: string, target: string) => {
        staged.push(target);
      },
    };
    await stageExternalRuntimeDependencies({ ...options, exclude: ['windows-only'] });
    expect(staged).toEqual([path.join('node_modules', 'kept')]);
    staged.length = 0;
    await stageExternalRuntimeDependencies(options);
    expect(staged.sort()).toEqual(
      [path.join('node_modules', 'kept'), path.join('node_modules', 'windows-only')].sort(),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
