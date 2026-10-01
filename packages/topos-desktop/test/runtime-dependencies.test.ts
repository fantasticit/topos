import { mkdtemp, mkdir, writeFile, rm, readFile, cp, rename } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { stageExternalRuntimeDependencies } from '../scripts/stage-runtime-dependencies.mjs';

const execFileAsync = promisify(execFile);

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

it('把 sharp 的平台可选原生链铺进隔离 sidecar，并能真实解码 WebP', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-sharp-sidecar-'));
  try {
    const repoRoot = path.resolve(import.meta.dirname, '../../..');
    const output = path.join(root, 'output');
    await stageExternalRuntimeDependencies({
      repoRoot,
      packages: [{ dir: 'topos-plugin-desktop-pet', name: '@topos/plugin-desktop-pet' }],
      copy: async (source: string, target: string) => {
        await cp(source, path.join(output, target), {
          recursive: true,
          filter: (entry) => entry === source || path.basename(entry) !== 'node_modules',
        });
      },
    });
    const fixture = path.join(
      repoRoot,
      'packages/topos-plugin-desktop-pet/assets/pets/mai-senpai.webp',
    );
    const script = `
      const { createRequire } = require('node:module');
      const requireFromOutput = createRequire(process.cwd() + '/entry.cjs');
      const sharp = requireFromOutput('sharp');
      sharp(${JSON.stringify(fixture)}).raw().toBuffer({ resolveWithObject: true })
        .then(({ info }) => {
          if (info.width !== 1536 || info.height !== 2288) process.exit(2);
        })
        .catch((error) => { console.error(error); process.exit(1); });
    `;
    await execFileAsync(process.execPath, ['-e', script], { cwd: output });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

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
