import { chmod, mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { launcherEnvironment, locateUserCommand } from '@/node/user-command-locations.js';

async function executable(file: string, mode = 0o755): Promise<string> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, '#!/bin/sh\nexit 0\n');
  await chmod(file, mode);
  return file;
}

async function home(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), 'topos-user-command-'));
}

describe('按用户安装的落点查找命令', () => {
  it('PATH 命中优先，返回命中的入口本身，不解开符号链接', async () => {
    const root = await home();
    const target = await executable(path.join(root, 'versions', '1.0.0', 'tool'));
    const entry = path.join(root, 'entry', 'tool');
    await mkdir(path.dirname(entry), { recursive: true });
    await symlink(target, entry);
    await executable(path.join(root, '.local', 'bin', 'tool'));

    const found = await locateUserCommand('tool', {
      HOME: root,
      PATH: path.dirname(entry),
    });

    expect(found).toBe(entry);
  });

  it('PATH 里没有时按固定落点找：版本管理器目录取版本号最高的那一份', async () => {
    const root = await home();
    await executable(path.join(root, '.nvm', 'versions', 'node', 'v9.0.0', 'bin', 'tool'));
    const newest = await executable(
      path.join(root, '.nvm', 'versions', 'node', 'v24.1.0', 'bin', 'tool'),
    );

    expect(await locateUserCommand('tool', { HOME: root, PATH: '/nonexistent' })).toBe(newest);
  });

  it('通用落点先于调用方追加的目录；都没有时交回缺席', async () => {
    const root = await home();
    const extra = await executable(path.join(root, 'vendor', 'tool'));
    const env = { HOME: root, PATH: '/nonexistent' };
    const options = { extraDirectories: [path.dirname(extra)] };

    expect(await locateUserCommand('tool', env, options)).toBe(extra);
    const local = await executable(path.join(root, '.local', 'bin', 'tool'));
    expect(await locateUserCommand('tool', env, options)).toBe(local);
    expect(await locateUserCommand('absent-tool', env, options)).toBeUndefined();
  });

  it('系统级固定目录可由调用方换掉：换掉后只查给定目录，排在用户落点之后', async () => {
    const root = await home();
    const system = await executable(path.join(root, 'system-bin', 'tool'));
    const env = { HOME: root, PATH: '/nonexistent' };
    const options = { systemDirectories: [path.dirname(system)] };

    expect(await locateUserCommand('tool', env, options)).toBe(system);
    expect(await locateUserCommand('tool', env)).not.toBe(system);
    const local = await executable(path.join(root, '.local', 'bin', 'tool'));
    expect(await locateUserCommand('tool', env, options)).toBe(local);
  });

  it('没有执行位的同名文件不算命中', async () => {
    const root = await home();
    await executable(path.join(root, '.local', 'bin', 'tool'), 0o644);

    expect(await locateUserCommand('tool', { HOME: root, PATH: '/nonexistent' })).toBeUndefined();
  });
});

describe('启动入口所在目录前置到子进程 PATH', () => {
  it('入口目录不在 PATH 上时排到最前，已在时原样不动', () => {
    const env = { PATH: '/usr/bin:/bin', HOME: '/home/user' };

    expect(launcherEnvironment('/opt/tools/bin/tool', env)).toEqual({
      PATH: '/opt/tools/bin:/usr/bin:/bin',
      HOME: '/home/user',
    });
    expect(launcherEnvironment('/usr/bin/tool', env)).toEqual(env);
  });
});
