import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cliInstallDirectories } from '@/node/cli-paths.js';

const platform = process.platform;
afterEach(() => {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
});

/**
 * **只换掉平台判断这一格，不伪造一台 Windows。**
 *
 * 这个模块除了 `process.platform` 之外只做两件事：拼路径、`readdir`。因此把那一格换成
 * `win32` 之后跑到的是**真实的分支逻辑**，读的也是真实建出来的目录。
 *
 * 如实记：`path.join` / `path.isAbsolute` 在本机仍按 POSIX 语义工作，所以这里用的是
 * POSIX 绝对路径。真实 Windows 上「`C:\…` 算不算绝对路径」这一问只有在 Windows 上才
 * 答得出，本份守不到。
 */
function pretendWindows() {
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
}

async function versionTree(root: string, names: readonly string[], ...suffix: string[]) {
  for (const name of names) {
    await mkdir(path.join(root, name, ...suffix), { recursive: true });
  }
}

describe('外部 CLI 安装目录探测', () => {
  it('只为三家已知的 CLI 找安装目录，别的命令一个目录都不猜', async () => {
    expect(await cliInstallDirectories('rm', { HOME: '/home/topos' })).toEqual([]);
    expect(await cliInstallDirectories('/usr/bin/curl', { HOME: '/home/topos' })).toEqual([]);
    // 认的是命令名而不是完整路径，大小写与扩展名都不影响。
    expect(
      (await cliInstallDirectories('/opt/tools/Codex.exe', { HOME: '/home/topos' })).length,
    ).toBeGreaterThan(0);
  });

  it('按各家包管理器的安装位置铺开候选目录，且不重复', async () => {
    const dirs = await cliInstallDirectories('codex', {
      home: '/home/topos',
      npm_config_prefix: '/opt/npm',
      PNPM_HOME: '/opt/pnpm',
      NVM_SYMLINK: '/opt/nvm-current',
      VOLTA_HOME: '/home/topos/.volta',
      BUN_INSTALL: '/home/topos/.bun',
    });

    expect(dirs).toEqual([
      '/home/topos/.local/bin',
      '/opt/npm',
      '/opt/pnpm',
      '/opt/nvm-current',
      '/home/topos/.volta/bin',
      '/home/topos/.bun/bin',
      '/usr/local/bin',
      '/opt/homebrew/bin',
      ...(process.platform === 'darwin' ? ['/Applications/ChatGPT.app/Contents/Resources'] : []),
    ]);
  });

  it('相对路径与空值一律丢掉，不把一个相对目录拼进搜索表', async () => {
    const dirs = await cliInstallDirectories('claude', {
      HOME: '',
      PNPM_HOME: './pnpm',
      VOLTA_HOME: '../volta',
      BUN_INSTALL: '/opt/bun',
    });

    expect(dirs).toEqual(['/opt/bun/bin', '/usr/local/bin', '/opt/homebrew/bin']);
  });

  it('nvm 与 fnm 的版本目录按版本从新到旧排，非版本目录不进表', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-home-'));
    try {
      const nvm = path.join(home, '.nvm', 'versions', 'node');
      await versionTree(nvm, ['v9.0.0', 'v10.2.1', 'v22.11.0', 'system'], 'bin');
      await writeFile(path.join(nvm, 'v18.0.0'), '不是目录');
      const fnm = path.join(home, '.local', 'share', 'fnm', 'node-versions');
      await versionTree(fnm, ['v20.1.0', 'v21.0.0'], 'installation', 'bin');

      const dirs = await cliInstallDirectories('gemini', { HOME: home });

      expect(dirs).toEqual([
        path.join(home, '.local', 'bin'),
        path.join(home, '.volta', 'bin'),
        path.join(home, '.bun', 'bin'),
        // 10 与 22 必须排在 9 前面：按字典序会把 v9 当成最新的那一个。
        path.join(nvm, 'v22.11.0', 'bin'),
        path.join(nvm, 'v10.2.1', 'bin'),
        path.join(nvm, 'v9.0.0', 'bin'),
        path.join(fnm, 'v21.0.0', 'installation', 'bin'),
        path.join(fnm, 'v20.1.0', 'installation', 'bin'),
        '/usr/local/bin',
        '/opt/homebrew/bin',
      ]);
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });

  it('FNM_DIR 指到别处时按它找，目录不存在也不抛', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-fnm-'));
    try {
      await versionTree(path.join(root, 'node-versions'), ['v20.1.0'], 'installation', 'bin');

      const dirs = await cliInstallDirectories('codex', {
        HOME: path.join(root, 'no-such-home'),
        FNM_DIR: root,
      });

      expect(dirs).toContain(path.join(root, 'node-versions', 'v20.1.0', 'installation', 'bin'));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('Windows 上认 USERPROFILE，并补上 npm、pnpm、Volta 三家的安装位置', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-win-'));
    try {
      pretendWindows();
      const roaming = path.join(root, 'AppData', 'Roaming');
      const local = path.join(root, 'AppData', 'Local');
      await versionTree(path.join(roaming, 'fnm', 'node-versions'), ['v20.1.0'], 'installation');
      await versionTree(path.join(local, 'nvm'), ['v18.3.0', 'v22.0.0']);

      const dirs = await cliInstallDirectories('codex.exe', {
        USERPROFILE: root,
        // POSIX 上的 HOME 在这一档不该被读到。
        HOME: '/should-not-be-used',
        APPDATA: roaming,
        LOCALAPPDATA: local,
      });

      expect(dirs).toEqual([
        path.join(root, '.local', 'bin'),
        path.join(root, '.volta', 'bin'),
        path.join(root, '.bun', 'bin'),
        path.join(roaming, 'npm'),
        path.join(local, 'pnpm'),
        path.join(local, 'Volta', 'bin'),
        path.join(roaming, 'fnm', 'node-versions', 'v20.1.0', 'installation'),
        path.join(local, 'nvm', 'v22.0.0'),
        path.join(local, 'nvm', 'v18.3.0'),
      ]);
      // POSIX 专有的那两个固定目录在这一档不该出现。
      expect(dirs).not.toContain('/opt/homebrew/bin');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
