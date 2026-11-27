import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { selectNativeDependencies } from '../scripts/stage-native-dependencies.mjs';

it.each(['darwin-arm64', 'win32-x64'])('铺包仅保留目标 %s 的原生运行文件', async (target) => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-native-selection-'));
  const dependency = path.join(root, 'node_modules', 'node-pty');
  try {
    for (const folder of [
      'prebuilds/darwin-arm64',
      'prebuilds/win32-x64',
      'deps/winpty',
      'build/Release',
    ]) {
      await mkdir(path.join(dependency, folder), { recursive: true });
      await writeFile(path.join(dependency, folder, 'native.node'), folder);
    }
    await mkdir(path.join(dependency, 'lib'), { recursive: true });
    await writeFile(path.join(dependency, 'lib', 'index.js'), 'exports.ready = true;');
    await selectNativeDependencies(root, target);
    expect(await readdir(path.join(dependency, 'prebuilds'))).toEqual([target]);
    expect(await readFile(path.join(dependency, 'prebuilds', target, 'native.node'), 'utf8')).toBe(
      `prebuilds/${target}`,
    );
    expect(await readFile(path.join(dependency, 'lib', 'index.js'), 'utf8')).toBe(
      'exports.ready = true;',
    );
    await expect(readdir(path.join(dependency, 'deps'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readdir(path.join(dependency, 'build'))).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('缺目标原生文件时拒绝铺包，保留原文件供诊断', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-native-missing-'));
  try {
    await mkdir(path.join(root, 'node_modules', 'node-pty', 'prebuilds', 'win32-x64'), {
      recursive: true,
    });
    await expect(selectNativeDependencies(root, 'darwin-arm64')).rejects.toThrow();
    expect(await readdir(path.join(root, 'node_modules', 'node-pty', 'prebuilds'))).toEqual([
      'win32-x64',
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
