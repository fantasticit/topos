/**
 * Codex 私有配置目录：只借用用户的登录（符号链接到 `~/.codex/auth.json` 与写锁），全局配置、
 * 指令与技能都不带进来。没有登录文件（钥匙串保存登录）时照样隔离，等登录后补链接。
 */
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  stat,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { prepareCodexHome } from '@/node/codex-home.js';

async function fixture(withAuth = true) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-codex-home-'));
  const global = path.join(root, '.codex');
  await mkdir(global, { recursive: true });
  await writeFile(path.join(global, 'config.toml'), '[mcp_servers.fixture]\n');
  await writeFile(path.join(global, 'AGENTS.md'), 'global\n');
  if (withAuth) {
    await writeFile(path.join(global, 'auth.json'), '{}\n');
  }
  const privateHome = path.join(root, 'data', 'local-engines', 'codex-home');
  return { root, global, privateHome, env: { HOME: root } };
}

describe.skipIf(process.platform === 'win32')('Codex 私有配置目录', () => {
  it('首次准备：登录与写锁是指向全局目录的符号链接，配置是最小的一份，其余一概不带', async () => {
    const { global, privateHome, env } = await fixture();

    await expect(prepareCodexHome(privateHome, env)).resolves.toBe(privateHome);

    expect((await lstat(path.join(privateHome, 'auth.json'))).isSymbolicLink()).toBe(true);
    expect(await readlink(path.join(privateHome, 'auth.json'))).toBe(
      path.join(global, 'auth.json'),
    );
    expect(await readlink(path.join(privateHome, 'auth.lock'))).toBe(
      path.join(global, 'auth.lock'),
    );
    expect(await readFile(path.join(privateHome, 'config.toml'), 'utf8')).toMatch(
      /^cli_auth_credentials_store = "file"$/mu,
    );
    expect((await readdir(privateHome)).sort()).toEqual(['auth.json', 'auth.lock', 'config.toml']);
    expect((await stat(privateHome)).mode & 0o777).toBe(0o700);
  });

  it('重复准备幂等；链接指错了会改回来，已有的配置不覆盖', async () => {
    const { global, privateHome, env } = await fixture();
    await prepareCodexHome(privateHome, env);
    await writeFile(path.join(privateHome, 'config.toml'), 'model = "kept"\n');
    const other = await mkdtemp(path.join(os.tmpdir(), 'topos-codex-other-'));
    await writeFile(path.join(other, 'auth.json'), '{}\n');
    await prepareCodexHome(privateHome, { ...env, CODEX_HOME: other });

    expect(await readlink(path.join(privateHome, 'auth.json'))).toBe(path.join(other, 'auth.json'));
    await prepareCodexHome(privateHome, env);

    expect(await readlink(path.join(privateHome, 'auth.json'))).toBe(
      path.join(global, 'auth.json'),
    );
    expect(await readFile(path.join(privateHome, 'config.toml'), 'utf8')).toBe('model = "kept"\n');
  });

  it('私有目录里已是普通的登录文件（在这里登录过）时不覆盖', async () => {
    const { privateHome, env } = await fixture();
    await mkdir(privateHome, { recursive: true });
    await writeFile(path.join(privateHome, 'auth.json'), '{"own":true}\n');

    await expect(prepareCodexHome(privateHome, env)).resolves.toBe(privateHome);

    expect((await lstat(path.join(privateHome, 'auth.json'))).isFile()).toBe(true);
  });

  it('全局目录没有登录文件：照样隔离、不建登录链接；登录文件出现后下一次准备补上链接', async () => {
    const { privateHome, global, env } = await fixture(false);

    await expect(prepareCodexHome(privateHome, env)).resolves.toBe(privateHome);
    await expect(lstat(path.join(privateHome, 'auth.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    });

    await writeFile(path.join(global, 'auth.json'), '{}');
    await prepareCodexHome(privateHome, env);
    expect((await lstat(path.join(privateHome, 'auth.json'))).isSymbolicLink()).toBe(true);
  });
});
