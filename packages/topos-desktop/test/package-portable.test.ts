import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, test } from 'vitest';

import {
  assertPeX64,
  portablePaths,
  preparePortableStaging,
  reusableBuild,
  sourceFingerprint,
  validatePortableTree,
} from '../scripts/portable-package.mjs';

const temporaryDirectories: string[] = [];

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
    expect(actual.folderName).toBe('象外-1.2.3-windows-x64-portable');
    expect(actual.archive).toBe(path.join(actual.outputRoot, `${actual.folderName}.zip`));
  });

  test('仓库根命令接到桌面包的唯一入口', async () => {
    const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const repoRoot = path.resolve(desktopRoot, '..', '..');
    const rootManifest = JSON.parse(await readFile(path.join(repoRoot, 'package.json'), 'utf8'));
    const desktopManifest = JSON.parse(
      await readFile(path.join(desktopRoot, 'package.json'), 'utf8'),
    );

    expect(rootManifest.scripts['package:portable']).toBe(
      'pnpm --filter topos-desktop package:portable',
    );
    expect(rootManifest.scripts['package:portable:rebuild']).toBe(
      'pnpm --filter topos-desktop package:portable --rebuild',
    );
    expect(desktopManifest.scripts['package:portable']).toBe('node ./scripts/package-portable.mjs');
  });
});

describe('Release 构建复用', () => {
  test('源码与构建产物指纹都一致才允许复用', () => {
    expect(
      reusableBuild(
        { sourceFingerprint: 'source-a', outputFingerprint: 'output-a' },
        'source-a',
        'output-a',
      ),
    ).toBe(true);
    expect(
      reusableBuild(
        { sourceFingerprint: 'source-a', outputFingerprint: 'output-a' },
        'source-b',
        'output-a',
      ),
    ).toBe(false);
    expect(
      reusableBuild(
        { sourceFingerprint: 'source-a', outputFingerprint: 'output-a' },
        'source-a',
        'output-b',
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
      const done = spawnSync('git', args, { cwd: directory, encoding: 'utf8' });
      if (done.status !== 0) {
        throw new Error(done.stderr);
      }
    };
    git(['init', '--quiet']);
    git(['config', 'user.name', 'package-test']);
    git(['config', 'user.email', '***@***']);
    git(['add', '.']);
    git(['commit', '--quiet', '-m', 'initial']);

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
  }, 15_000);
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
});

describe('免安装目录组装', () => {
  test('用轻量 staging 形成运行时要求的完整布局', async () => {
    const directory = await temporaryDirectory();
    const source = path.join(directory, 'source');
    const stagingRoot = path.join(directory, 'staging');
    const folderName = '象外-1.2.3-windows-x64-portable';
    await mkdir(path.join(source, 'sidecar', 'bin'), { recursive: true });
    await mkdir(
      path.join(source, 'sidecar', 'node_modules', '@koromix', 'koffi-win32-x64', 'win32_x64'),
      { recursive: true },
    );
    await writeFile(path.join(source, 'main.exe'), 'main');
    await writeFile(path.join(source, 'host.exe'), 'host');
    await writeFile(path.join(source, 'sidecar', 'bin', 'topos-host.mjs'), 'entry');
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
      sidecar: path.join(source, 'sidecar'),
      version: '1.2.3',
    });

    await validatePortableTree(staged);
    expect(await readFile(path.join(staged, '象外.exe'), 'utf8')).toBe('main');
    expect(await readFile(path.join(staged, 'topos-host.exe'), 'utf8')).toBe('host');
    expect(await readFile(path.join(staged, 'sidecar', 'bin', 'topos-host.mjs'), 'utf8')).toBe(
      'entry',
    );
    expect((await stat(path.join(source, 'sidecar'))).isDirectory()).toBe(true);
  });

  test('sidecar 不是 Windows x64 时拒绝出包', async () => {
    const directory = await temporaryDirectory();
    await mkdir(path.join(directory, 'sidecar', 'bin'), { recursive: true });
    await mkdir(
      path.join(directory, 'sidecar', 'node_modules', '@koromix', 'koffi-win32-x64', 'win32_x64'),
      { recursive: true },
    );
    await writeFile(path.join(directory, '象外.exe'), 'main');
    await writeFile(path.join(directory, 'topos-host.exe'), 'host');
    await writeFile(path.join(directory, '使用说明.txt'), 'readme');
    await writeFile(path.join(directory, 'sidecar', 'bin', 'topos-host.mjs'), 'entry');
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
});
