import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { resolveProgram } from '@/node/program.js';

it('PATH 未更新时发现 Antigravity 官方安装位置', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-agy-path-'));
  try {
    const bin =
      process.platform === 'win32'
        ? path.join(root, 'agy', 'bin')
        : path.join(root, '.local', 'bin');
    await mkdir(bin, { recursive: true });
    const executable = path.join(bin, process.platform === 'win32' ? 'agy.exe' : 'agy');
    await writeFile(executable, 'CLI', { mode: 0o755 });
    expect(
      await resolveProgram('agy', { PATH: '', HOME: root, USERPROFILE: root, LOCALAPPDATA: root }),
    ).toBe(executable);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('PATH 尚未更新时仍发现当前用户的 Claude 原生安装，不搜索工作目录', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-discovery-'));
  try {
    const directory = path.join(root, '.local', 'bin');
    await mkdir(directory, { recursive: true });
    const executable = path.join(directory, process.platform === 'win32' ? 'claude.exe' : 'claude');
    await writeFile(executable, 'native-cli', { mode: 0o755 });
    expect(await resolveProgram('claude', { PATH: '', USERPROFILE: root, HOME: root })).toBe(
      executable,
    );
    const preferred = path.join(root, 'preferred');
    await mkdir(preferred);
    const preferredFile = path.join(preferred, path.basename(executable));
    await writeFile(preferredFile, 'preferred-cli', { mode: 0o755 });
    expect(await resolveProgram('claude', { PATH: preferred, USERPROFILE: root, HOME: root })).toBe(
      preferredFile,
    );
    await expect(
      resolveProgram('unrelated-cli', { PATH: '', USERPROFILE: root, HOME: root }),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it.runIf(process.platform === 'win32')(
  'Windows 优先使用 npm 的 cmd 入口，不把 Unix 同名脚本当程序',
  async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-npm-entry-'));
    try {
      await writeFile(path.join(root, 'codex'), '#!/bin/sh\n');
      await writeFile(path.join(root, 'codex.cmd'), '@echo off\r\n');
      expect(await resolveProgram('codex', { PATH: root })).toBe(path.join(root, 'codex.cmd'));
      expect(await resolveProgram('codex.cmd', { PATH: root })).toBe(path.join(root, 'codex.cmd'));
      await expect(resolveProgram('package.json', { PATH: '.' })).rejects.toMatchObject({
        code: 'ENOENT',
      });
      const npm = path.join(root, 'npm');
      await mkdir(npm);
      await writeFile(path.join(npm, 'codex.cmd'), '@echo off\r\n');
      expect(await resolveProgram('codex', { PATH: '', APPDATA: root })).toBe(
        path.join(npm, 'codex.cmd'),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

it.skipIf(process.platform !== 'win32')(
  'PATH优先，缺失时发现fnm稳定安装目录并跳过WindowsApps别名',
  async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-gemini-path-'));
    try {
      const appData = path.join(root, 'Roaming');
      const bin = path.join(appData, 'fnm/node-versions/v22.17.0/installation');
      const alias = path.join(root, 'Microsoft/WindowsApps');
      const chosen = path.join(root, 'chosen');
      await mkdir(bin, { recursive: true });
      await mkdir(alias, { recursive: true });
      await mkdir(chosen, { recursive: true });
      await writeFile(path.join(bin, 'gemini.cmd'), 'CLI');
      await writeFile(path.join(alias, 'gemini.exe'), 'ALIAS');
      await writeFile(path.join(chosen, 'gemini.cmd'), 'CHOSEN');
      expect(
        await resolveProgram('gemini', { PATH: alias, APPDATA: appData, USERPROFILE: root }),
      ).toBe(path.join(bin, 'gemini.cmd'));
      expect(
        await resolveProgram('gemini', {
          PATH: `"${chosen}"`,
          APPDATA: appData,
          USERPROFILE: root,
        }),
      ).toBe(path.join(chosen, 'gemini.cmd'));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

it('显式路径不存在时保留ENOENT，不改用另一个已安装版本', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-explicit-cli-'));
  try {
    await expect(
      resolveProgram(path.join(root, 'missing-cli.exe'), { PATH: '' }),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
