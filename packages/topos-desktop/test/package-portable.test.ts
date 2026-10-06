import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, test } from 'vitest';

import {
  publishReleaseCache,
  sharedPortableCachePaths,
  withDirectoryLock,
} from '../scripts/portable-cache.mjs';
import {
  assertPeX64,
  assertPeX64File,
  buildRecipeFingerprint,
  outputFingerprint,
  portablePaths,
  preparePortableStaging,
  relativeFilePaths,
  reusableBuild,
  sourceFingerprint,
  validatePortableTree,
  WINDOWS_RELEASE_BUILD_RECIPE,
} from '../scripts/portable-package.mjs';
import { LEGACY_OWNERSHIP_RELEASE_FILES } from '../scripts/stage-legacy-ownership-release.mjs';

const temporaryDirectories: string[] = [];

function repositoryLocalGitEnvironment(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
  );
}

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'topos-portable-'));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true })),
  );
});

function peBinary({
  machine = 0x8664,
  optionalMagic = 0x020b,
  subsystem = 2,
  dll = false,
}: {
  machine?: number;
  optionalMagic?: number;
  subsystem?: number;
  dll?: boolean;
} = {}): Buffer {
  const peOffset = 0x40;
  const optionalOffset = peOffset + 24;
  const binary = Buffer.alloc(256);
  binary.write('MZ', 0, 'ascii');
  binary.writeUInt32LE(peOffset, 0x3c);
  binary.write('PE\0\0', peOffset, 'binary');
  binary.writeUInt16LE(machine, peOffset + 4);
  binary.writeUInt16LE(dll ? 0x2000 : 0x0002, peOffset + 22);
  binary.writeUInt16LE(optionalMagic, optionalOffset);
  binary.writeUInt16LE(subsystem, optionalOffset + 68);
  return binary;
}

describe('免安装包的固定落点', () => {
  test('版本变化只改变目录名与文件名，不改变输出根目录', () => {
    const desktopRoot = path.join('workspace', 'packages', 'topos-desktop');
    const actual = portablePaths(desktopRoot, '1.2.3');

    expect(actual.outputRoot).toBe(path.resolve(desktopRoot, 'src-tauri', 'target', 'portable'));
    expect(actual.folderName).toBe('小搭-1.2.3-windows-x64-portable');
    expect(actual.archive).toBe(path.join(actual.outputRoot, `${actual.folderName}.zip`));
  });

  test('桌面包公开唯一打包入口', async () => {
    const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const desktopManifest = JSON.parse(
      await readFile(path.join(desktopRoot, 'package.json'), 'utf8'),
    );

    expect(desktopManifest.scripts['package:portable']).toBe('node ./scripts/package-portable.mjs');
  });
});

describe('Release 构建复用', () => {
  test('源码与构建产物指纹都一致才允许复用', () => {
    expect(
      reusableBuild(
        {
          cacheVersion: 3,
          sourceFingerprint: 'source-a',
          outputFingerprint: 'output-a',
          recipeFingerprint: 'recipe-a',
        },
        'source-a',
        'output-a',
        'recipe-a',
      ),
    ).toBe(true);
    expect(
      reusableBuild(
        {
          cacheVersion: 3,
          sourceFingerprint: 'source-a',
          outputFingerprint: 'output-a',
          recipeFingerprint: 'recipe-a',
        },
        'source-b',
        'output-a',
        'recipe-a',
      ),
    ).toBe(false);
    expect(
      reusableBuild(
        {
          cacheVersion: 3,
          sourceFingerprint: 'source-a',
          outputFingerprint: 'output-a',
          recipeFingerprint: 'recipe-a',
        },
        'source-a',
        'output-b',
        'recipe-a',
      ),
    ).toBe(false);
    expect(
      reusableBuild(
        {
          cacheVersion: 3,
          sourceFingerprint: 'source-a',
          outputFingerprint: 'output-a',
          recipeFingerprint: 'recipe-a',
        },
        'source-a',
        'output-a',
        'recipe-b',
      ),
    ).toBe(false);
    expect(
      reusableBuild(
        {
          sourceFingerprint: 'source-a',
          outputFingerprint: 'output-a',
          recipeFingerprint: 'recipe-a',
        },
        'source-a',
        'output-a',
        'recipe-a',
      ),
    ).toBe(false);
  });

  test('测试文件变化不让 Release 失效，产线源码变化会', async () => {
    const directory = await temporaryDirectory();
    await mkdir(path.join(directory, 'packages', 'app', 'src'), { recursive: true });
    await mkdir(path.join(directory, 'packages', 'app', 'test'), { recursive: true });
    await writeFile(path.join(directory, 'package.json'), '{"private":true}\n');
    await writeFile(path.join(directory, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
    await writeFile(path.join(directory, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
    await writeFile(
      path.join(directory, 'packages', 'app', 'package.json'),
      `${JSON.stringify({
        name: 'app',
        scripts: { build: 'build-v1', 'package:portable': 'portable-v1' },
      })}\n`,
    );
    await writeFile(
      path.join(directory, 'packages', 'app', 'src', 'main.ts'),
      'export const v = 1;\n',
    );
    await writeFile(path.join(directory, 'packages', 'app', 'test', 'main.test.ts'), 'test-v1\n');
    const git = (args: string[]) => {
      const done = spawnSync('git', args, {
        cwd: directory,
        encoding: 'utf8',
        env: repositoryLocalGitEnvironment(),
      });
      if (done.status !== 0) {
        throw new Error(done.stderr);
      }
    };
    git(['init', '--quiet']);
    git(['config', 'user.name', 'package-test']);
    git(['config', 'user.email', '***@***']);
    git(['add', '.']);
    git(['commit', '--quiet', '-m', 'initial']);

    const inheritedGitDirectory = process.env.GIT_DIR;
    const inheritedGitWorkTree = process.env.GIT_WORK_TREE;
    process.env.GIT_DIR = path.join(directory, 'inherited-hook.git');
    process.env.GIT_WORK_TREE = directory;
    try {
      const initial = await sourceFingerprint(directory);
      await writeFile(path.join(directory, 'packages', 'app', 'test', 'main.test.ts'), 'test-v2\n');
      expect(await sourceFingerprint(directory)).toBe(initial);

      await writeFile(
        path.join(directory, 'packages', 'app', 'package.json'),
        `${JSON.stringify({
          name: 'app',
          scripts: { build: 'build-v1', 'package:portable': 'portable-v2' },
        })}\n`,
      );
      expect(await sourceFingerprint(directory)).toBe(initial);

      await writeFile(
        path.join(directory, 'packages', 'app', 'src', 'main.ts'),
        'export const v = 2;\n',
      );
      expect(await sourceFingerprint(directory)).not.toBe(initial);
    } finally {
      if (inheritedGitDirectory === undefined) {
        delete process.env.GIT_DIR;
      } else {
        process.env.GIT_DIR = inheritedGitDirectory;
      }
      if (inheritedGitWorkTree === undefined) {
        delete process.env.GIT_WORK_TREE;
      } else {
        process.env.GIT_WORK_TREE = inheritedGitWorkTree;
      }
    }
  }, 15_000);

  test('打包配方、工具链或实际 Node 二进制变化都会让缓存失效', async () => {
    const directory = await temporaryDirectory();
    const nodeExecutable = path.join(directory, 'node.exe');
    await writeFile(nodeExecutable, 'node-v1\n');
    const input = {
      buildEnvironment: { RUSTFLAGS: '-C target-cpu=x86-64-v2' },
      nodeExecutable,
      recipe: WINDOWS_RELEASE_BUILD_RECIPE,
      toolIdentities: { cargo: 'cargo-v1', rustc: 'rustc-v1', tauri: 'tauri-v1' },
    };
    const initial = await buildRecipeFingerprint(input);

    await writeFile(nodeExecutable, 'node-v2\n');
    expect(await buildRecipeFingerprint(input)).not.toBe(initial);
    await writeFile(nodeExecutable, 'node-v1\n');
    expect(
      await buildRecipeFingerprint({
        ...input,
        recipe: {
          ...WINDOWS_RELEASE_BUILD_RECIPE,
          args: [...WINDOWS_RELEASE_BUILD_RECIPE.args, '--features', 'v2'],
        },
      }),
    ).not.toBe(initial);
    expect(
      await buildRecipeFingerprint({
        ...input,
        toolIdentities: { ...input.toolIdentities, rustc: 'rustc-v2' },
      }),
    ).not.toBe(initial);
    expect(
      await buildRecipeFingerprint({
        ...input,
        buildEnvironment: { RUSTFLAGS: '-C target-cpu=x86-64-v3' },
      }),
    ).not.toBe(initial);
  });

  test('产物指纹覆盖完整 sidecar，而不是只看少数入口文件', async () => {
    const directory = await temporaryDirectory();
    const desktopRoot = path.join(directory, 'packages', 'topos-desktop');
    const paths = portablePaths(desktopRoot, '1.2.3');
    const arbitraryRuntimeFile = path.join(
      paths.sidecar,
      'node_modules',
      '@topos',
      'core',
      'dist',
      'index.js',
    );
    await mkdir(path.dirname(paths.mainExecutable), { recursive: true });
    await mkdir(path.dirname(paths.hostExecutable), { recursive: true });
    await mkdir(path.dirname(arbitraryRuntimeFile), { recursive: true });
    await mkdir(paths.pluginCatalog, { recursive: true });
    await writeFile(paths.mainExecutable, 'main');
    await writeFile(paths.hostExecutable, 'host');
    await writeFile(arbitraryRuntimeFile, 'runtime-v1');
    await writeFile(path.join(paths.pluginCatalog, 'plugin-catalog.json'), '{}\n');
    const initial = await outputFingerprint(paths);

    await writeFile(arbitraryRuntimeFile, 'runtime-v2');
    expect(await outputFingerprint(paths)).not.toBe(initial);
  });
});

describe('跨 worktree 共享缓存', () => {
  test('同一 Git common directory 共享 Cargo 与 Release，指纹变化会隔离 Release', async () => {
    const directory = await temporaryDirectory();
    const commonGitDirectory = path.join(directory, '.git');
    const first = sharedPortableCachePaths(commonGitDirectory, 'source-a', 'recipe-a');
    const same = sharedPortableCachePaths(commonGitDirectory, 'source-a', 'recipe-a');
    const changed = sharedPortableCachePaths(commonGitDirectory, 'source-b', 'recipe-a');

    expect(same).toEqual(first);
    expect(changed.cargoTarget).toBe(first.cargoTarget);
    expect(changed.lock).toBe(first.lock);
    expect(changed.releaseRoot).not.toBe(first.releaseRoot);
    expect(first.root.startsWith(commonGitDirectory)).toBe(true);
  });

  test('发布到共享缓存后保持可复用的目录布局与内容指纹', async () => {
    const directory = await temporaryDirectory();
    const source = portablePaths(
      path.join(directory, 'worktree', 'packages', 'topos-desktop'),
      '1',
    );
    await Promise.all([
      mkdir(path.dirname(source.mainExecutable), { recursive: true }),
      mkdir(path.dirname(source.hostExecutable), { recursive: true }),
      mkdir(source.pluginCatalog, { recursive: true }),
      mkdir(path.join(source.sidecar, 'bin'), { recursive: true }),
    ]);
    await Promise.all([
      writeFile(source.mainExecutable, 'main'),
      writeFile(source.hostExecutable, 'host'),
      writeFile(path.join(source.pluginCatalog, 'plugin-catalog.json'), '{}\n'),
      writeFile(path.join(source.sidecar, 'bin', 'topos-host.mjs'), 'entry'),
      writeFile(path.join(source.sidecar, 'sidecar.json'), '{"triple":"x86_64-pc-windows-msvc"}'),
    ]);
    const cache = sharedPortableCachePaths(path.join(directory, '.git'), 'source-a', 'recipe-a');
    const published = await publishReleaseCache(source, cache.releaseRoot, {
      recipeFingerprint: 'recipe-a',
      sourceFingerprint: 'source-a',
    });

    expect(await outputFingerprint(published)).toBe(await outputFingerprint(source));
    const stamp = JSON.parse(await readFile(published.buildStamp, 'utf8'));
    expect(reusableBuild(stamp, 'source-a', await outputFingerprint(published), 'recipe-a')).toBe(
      true,
    );
  });

  test('发布前源码复核失败时不会写入共享 Release', async () => {
    const directory = await temporaryDirectory();
    const source = portablePaths(
      path.join(directory, 'worktree', 'packages', 'topos-desktop'),
      '1',
    );
    await Promise.all([
      mkdir(path.dirname(source.mainExecutable), { recursive: true }),
      mkdir(path.dirname(source.hostExecutable), { recursive: true }),
      mkdir(source.pluginCatalog, { recursive: true }),
      mkdir(path.join(source.sidecar, 'bin'), { recursive: true }),
    ]);
    await Promise.all([
      writeFile(source.mainExecutable, 'main'),
      writeFile(source.hostExecutable, 'host'),
      writeFile(path.join(source.pluginCatalog, 'plugin-catalog.json'), '{}\n'),
      writeFile(path.join(source.sidecar, 'bin', 'topos-host.mjs'), 'entry'),
      writeFile(path.join(source.sidecar, 'sidecar.json'), '{"triple":"x86_64-pc-windows-msvc"}'),
    ]);
    const cache = sharedPortableCachePaths(path.join(directory, '.git'), 'source-a', 'recipe-a');

    await expect(
      publishReleaseCache(
        source,
        cache.releaseRoot,
        { recipeFingerprint: 'recipe-a', sourceFingerprint: 'source-a' },
        async () => {
          throw new Error('打包期间源码发生变化');
        },
      ),
    ).rejects.toThrow('打包期间源码发生变化');
    await expect(stat(cache.releaseRoot)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('共享锁让两个 worktree 串行打包并在结束后释放', async () => {
    const directory = await temporaryDirectory();
    const lock = path.join(directory, 'package.lock');
    const order: string[] = [];
    let releaseFirst: (() => void) | undefined;
    let markFirstEntered: (() => void) | undefined;
    const firstEntered = new Promise<void>((resolve) => {
      markFirstEntered = resolve;
    });
    const holdFirst = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const first = withDirectoryLock(lock, async () => {
      order.push('first-enter');
      markFirstEntered?.();
      await holdFirst;
      order.push('first-leave');
    });
    await firstEntered;
    const second = withDirectoryLock(
      lock,
      async () => {
        order.push('second-enter');
      },
      { pollIntervalMs: 1 },
    );
    releaseFirst?.();
    await Promise.all([first, second]);

    expect(order).toEqual(['first-enter', 'first-leave', 'second-enter']);
    await expect(stat(lock)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('异常退出遗留的死进程锁会被下一次打包回收', async () => {
    const directory = await temporaryDirectory();
    const lock = path.join(directory, 'package.lock');
    await mkdir(lock, { recursive: true });
    await writeFile(
      path.join(lock, 'owner.json'),
      `${JSON.stringify({ createdAt: new Date(0).toISOString(), pid: 2_147_483_647 })}\n`,
    );
    let entered = false;

    await withDirectoryLock(
      lock,
      async () => {
        entered = true;
      },
      { pollIntervalMs: 1, staleGraceMs: 0 },
    );

    expect(entered).toBe(true);
    await expect(stat(lock)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('打包任务失败时仍会释放共享锁', async () => {
    const directory = await temporaryDirectory();
    const lock = path.join(directory, 'package.lock');

    await expect(
      withDirectoryLock(lock, async () => {
        throw new Error('模拟打包失败');
      }),
    ).rejects.toThrow('模拟打包失败');

    await expect(stat(lock)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('Windows x64 二进制门禁', () => {
  test('分别约束主程序、Node 宿主与 koffi 原生模块的类型', () => {
    expect(assertPeX64(peBinary({ subsystem: 2 }), { subsystem: 'gui' })).toEqual({
      dll: false,
      subsystem: 'gui',
    });
    expect(assertPeX64(peBinary({ subsystem: 3 }), { subsystem: 'console' })).toEqual({
      dll: false,
      subsystem: 'console',
    });
    expect(assertPeX64(peBinary({ subsystem: 3, dll: true }), { dll: true })).toEqual({
      dll: true,
      subsystem: 'console',
    });
  });

  test('拒绝伪装成 exe 的 ARM64 文件', () => {
    expect(() => assertPeX64(peBinary({ machine: 0xaa64 }), { subsystem: 'gui' })).toThrow(
      /x86-64/u,
    );
  });

  test('PE 文件错误会指出角色、路径与重建命令', async () => {
    const directory = await temporaryDirectory();
    const file = path.join(directory, 'wrong.exe');
    await writeFile(file, peBinary({ machine: 0xaa64 }));

    await expect(assertPeX64File(file, { subsystem: 'gui' }, '桌面主程序')).rejects.toThrow(
      new RegExp(`桌面主程序校验失败：.*wrong\\.exe.*x86-64.*package:portable.*--rebuild`, 'u'),
    );
  });
});

describe('免安装目录组装', () => {
  test('用轻量 staging 形成运行时要求的完整布局', async () => {
    const directory = await temporaryDirectory();
    const source = path.join(directory, 'source');
    const stagingRoot = path.join(directory, 'staging');
    const folderName = '小搭-1.2.3-windows-x64-portable';
    await mkdir(path.join(source, 'sidecar', 'bin'), { recursive: true });
    await mkdir(path.join(source, 'plugin-catalog', 'compat'), { recursive: true });
    await mkdir(
      path.join(source, 'sidecar', 'node_modules', '@koromix', 'koffi-win32-x64', 'win32_x64'),
      { recursive: true },
    );
    await writeFile(path.join(source, 'main.exe'), 'main');
    await writeFile(path.join(source, 'host.exe'), 'host');
    await writeFile(path.join(source, 'sidecar', 'bin', 'topos-host.mjs'), 'entry');
    await writeFile(
      path.join(source, 'plugin-catalog', 'plugin-catalog.json'),
      `${JSON.stringify({ entries: [{ manifest: { compat: {} } }] })}\n`,
    );
    await Promise.all(
      LEGACY_OWNERSHIP_RELEASE_FILES.map((name) =>
        writeFile(path.join(source, 'plugin-catalog', 'compat', name), `${name}\n`),
      ),
    );
    await writeFile(
      path.join(
        source,
        'sidecar',
        'node_modules',
        '@koromix',
        'koffi-win32-x64',
        'win32_x64',
        'koffi.node',
      ),
      'native',
    );
    await writeFile(
      path.join(source, 'sidecar', 'sidecar.json'),
      `${JSON.stringify({ triple: 'x86_64-pc-windows-msvc' })}\n`,
    );

    const staged = await preparePortableStaging({
      stagingRoot,
      folderName,
      mainExecutable: path.join(source, 'main.exe'),
      hostExecutable: path.join(source, 'host.exe'),
      pluginCatalog: path.join(source, 'plugin-catalog'),
      sidecar: path.join(source, 'sidecar'),
      version: '1.2.3',
    });

    await validatePortableTree(staged);
    expect(await readFile(path.join(staged, '小搭.exe'), 'utf8')).toBe('main');
    expect(await readFile(path.join(staged, 'topos-host.exe'), 'utf8')).toBe('host');
    expect(
      JSON.parse(
        await readFile(path.join(staged, 'plugin-catalog', 'plugin-catalog.json'), 'utf8'),
      ),
    ).toMatchObject({ entries: [{ manifest: { compat: {} } }] });
    expect(await readFile(path.join(staged, 'sidecar', 'bin', 'topos-host.mjs'), 'utf8')).toBe(
      'entry',
    );
    expect((await stat(path.join(source, 'sidecar'))).isDirectory()).toBe(true);

    await rm(path.join(source, 'plugin-catalog', 'compat', LEGACY_OWNERSHIP_RELEASE_FILES[2]!));
    await expect(validatePortableTree(staged)).rejects.toThrow(/历史所有权发行资产/u);
  });

  test('sidecar 不是 Windows x64 时拒绝出包', async () => {
    const directory = await temporaryDirectory();
    await mkdir(path.join(directory, 'sidecar', 'bin'), { recursive: true });
    await mkdir(path.join(directory, 'plugin-catalog'), { recursive: true });
    await mkdir(
      path.join(directory, 'sidecar', 'node_modules', '@koromix', 'koffi-win32-x64', 'win32_x64'),
      { recursive: true },
    );
    await writeFile(path.join(directory, '小搭.exe'), 'main');
    await writeFile(path.join(directory, 'topos-host.exe'), 'host');
    await writeFile(path.join(directory, '使用说明.txt'), 'readme');
    await writeFile(path.join(directory, 'sidecar', 'bin', 'topos-host.mjs'), 'entry');
    await writeFile(path.join(directory, 'plugin-catalog', 'plugin-catalog.json'), '{}\n');
    await writeFile(
      path.join(
        directory,
        'sidecar',
        'node_modules',
        '@koromix',
        'koffi-win32-x64',
        'win32_x64',
        'koffi.node',
      ),
      'native',
    );
    await writeFile(
      path.join(directory, 'sidecar', 'sidecar.json'),
      `${JSON.stringify({ triple: 'aarch64-apple-darwin' })}\n`,
    );

    await expect(validatePortableTree(directory)).rejects.toThrow(/x86_64-pc-windows-msvc/u);
  });

  test('sidecar 内部的目录联接会在 tar.exe 跟随它之前被拒绝', async () => {
    const directory = await temporaryDirectory();
    const sidecar = path.join(directory, 'sidecar');
    const outside = path.join(directory, 'outside');
    await mkdir(sidecar, { recursive: true });
    await mkdir(outside, { recursive: true });
    await writeFile(path.join(outside, 'secret.txt'), 'outside');
    await symlink(
      outside,
      path.join(sidecar, 'linked'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );

    await expect(relativeFilePaths(sidecar)).rejects.toThrow(/符号链接或目录联接/u);
  });
});
