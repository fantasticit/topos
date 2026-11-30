import { spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { expect, test } from 'vitest';
import {
  expectedArchiveEntries,
  rebuildRelease,
  validateArchive,
} from '@/scripts/package-portable.mjs';
import { portablePaths, preparePortableStaging } from '@/scripts/portable-package.mjs';
import { BINARY_CONFIG, PRODUCT_NAME, WINDOWS_EXECUTABLE } from '@/scripts/product-name.mjs';

function peFile(subsystem: number, dll = false): Buffer {
  const binary = Buffer.alloc(512);
  binary.write('MZ');
  binary.writeUInt32LE(0x40, 0x3c);
  binary.write('PE\0\0', 0x40);
  binary.writeUInt16LE(0x8664, 0x44);
  binary.writeUInt16LE(dll ? 0x2000 : 2, 0x56);
  binary.writeUInt16LE(0x20b, 0x58);
  binary.writeUInt16LE(subsystem, 0x58 + 68);
  return binary;
}

test('中文主程序从构建配置贯穿 ZIP 名称、解包校验与内容比对', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-archive-'));
  const originalPath = process.env.PATH;
  try {
    const config = JSON.parse(
      await readFile(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'),
    );
    expect(JSON.parse(BINARY_CONFIG).mainBinaryName).toBe(config.productName);
    expect(WINDOWS_EXECUTABLE).toBe(`${config.productName}.exe`);
    const paths = portablePaths(root, '1.2.3');
    expect(path.basename(paths.mainExecutable)).toBe(WINDOWS_EXECUTABLE);
    expect(paths.folderName).toBe(`${config.productName}-1.2.3-windows-x64-portable`);
    await mkdir(paths.outputRoot, { recursive: true });
    const koffi = 'node_modules/@koromix/koffi-win32-x64/win32_x64/koffi.node';
    const files = new Map([
      [paths.mainExecutable, peFile(2)],
      [paths.hostExecutable, peFile(3)],
      [path.join(paths.sidecar, koffi), peFile(3, true)],
      [path.join(paths.sidecar, 'bin/topos-host.mjs'), Buffer.from('entry')],
      [
        path.join(paths.sidecar, 'sidecar.json'),
        Buffer.from(JSON.stringify({ triple: 'x86_64-pc-windows-msvc' })),
      ],
      [path.join(paths.pluginCatalog, 'plugin-catalog.json'), Buffer.from('{}')],
    ]);
    for (const [file, bytes] of files) {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, bytes);
    }
    const staged = await preparePortableStaging({
      ...paths,
      version: '1.2.3',
      stagingRoot: path.join(root, 'stage'),
    });
    const zip = spawnSync(
      process.platform === 'win32' ? 'python' : 'python3',
      [
        '-c',
        'import os,sys,zipfile\nwith zipfile.ZipFile(sys.argv[2],"w",zipfile.ZIP_DEFLATED) as z:\n for r,ds,fs in os.walk(sys.argv[1],followlinks=True):\n  for f in fs: z.write(os.path.join(r,f),os.path.relpath(os.path.join(r,f),os.path.dirname(sys.argv[1])))\nwith zipfile.ZipFile(sys.argv[2]) as z:\n assert z.testzip() is None\n assert all(i.flag_bits & 0x800 for i in z.infolist() if any(ord(c)>127 for c in i.filename))',
        staged,
        paths.archive,
      ],
      { encoding: 'utf8' },
    );
    expect(zip.status, zip.stderr).toBe(0);
    if (process.platform !== 'win32') {
      const tar = path.join(root, 'tar.exe');
      if (process.platform === 'darwin') {
        await symlink('/usr/bin/tar', tar);
      } else {
        await writeFile(
          tar,
          '#!/usr/bin/env python3\nimport sys,zipfile\na=sys.argv\nwith zipfile.ZipFile(a[2]) as z:\n if a[1]=="-tf": print("\\n".join(z.namelist()))\n elif a[1]=="-xOf": assert z.testzip() is None\n else: z.extractall(a[4],a[5:])\n',
        );
        await chmod(tar, 0o755);
      }
      process.env.PATH = `${root}${path.delimiter}${originalPath}`;
      const format = spawnSync('file', ['-b', path.join(staged, WINDOWS_EXECUTABLE)], {
        encoding: 'utf8',
      });
      expect(format.stdout).toMatch(/PE32\+.*GUI.*x86-64/u);
    }
    await validateArchive(paths.archive, paths, staged, await expectedArchiveEntries(paths));
    await rename(path.join(staged, WINDOWS_EXECUTABLE), path.join(staged, 'legacy.exe'));
    await expect(
      validateArchive(paths.archive, paths, staged, await expectedArchiveEntries(paths)),
    ).rejects.toThrow();
    expect(PRODUCT_NAME).toBe(config.productName);
  } finally {
    process.env.PATH = originalPath;
    await rm(root, { recursive: true, force: true });
  }
});

test('重建收集器读取构建器生成的产品名主程序', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-rebuild-'));
  try {
    const paths = portablePaths(root, '1.2.3');
    const cargoTarget = path.join(root, 'cargo');
    const output = path.join(cargoTarget, 'x86_64-pc-windows-msvc/release', WINDOWS_EXECUTABLE);
    await mkdir(path.dirname(output), { recursive: true });
    await writeFile(output, 'built');
    const rebuilt = await rebuildRelease(paths, cargoTarget, () => '');
    expect(await readFile(rebuilt.mainExecutable, 'utf8')).toBe('built');
    expect(
      JSON.parse(await readFile(path.join(root, '.build-stamps/product-name.conf.json'), 'utf8'))
        .mainBinaryName,
    ).toBe(PRODUCT_NAME);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
