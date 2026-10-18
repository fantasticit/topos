import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cliInstallDirectories } from '@/node/cli-paths.js';

const platform = process.platform;
afterEach(() => {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
});

function pretendWindows() {
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
}

function pretendMacos() {
  Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
}

async function versionTree(root: string, names: readonly string[], ...suffix: string[]) {
  for (const name of names) {
    await mkdir(path.join(root, name, ...suffix), { recursive: true });
  }
}

describe('外部 CLI 安装目录探测', () => {
  it('只为四家已知的 CLI 找安装目录，别的命令一个目录都不猜', async () => {
    expect(await cliInstallDirectories('rm', { HOME: '/home/topos' })).toEqual([]);
    expect(await cliInstallDirectories('/usr/bin/curl', { HOME: '/home/topos' })).toEqual([]);
    // 认的是命令名而不是完整路径，大小写与扩展名都不影响。
    expect(
      (await cliInstallDirectories('/opt/tools/Codex.exe', { HOME: '/home/topos' })).length,
    ).toBeGreaterThan(0);
  });

  it('按包管理器与 ChatGPT 当前随包位置铺开候选目录，且不重复', async () => {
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
      '/opt/npm/bin',
      '/opt/pnpm',
      '/opt/nvm-current',
      '/home/topos/.volta/bin',
      '/home/topos/.bun/bin',
      '/usr/local/bin',
      '/opt/homebrew/bin',
      ...(process.platform === 'darwin'
        ? [
            '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin',
            '/Applications/ChatGPT.app/Contents/Resources',
            '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS',
          ]
        : []),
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

  it('POSIX 上为四家 CLI 按 npm 与 Homebrew 的真实 bin 目录找命令', async () => {
    for (const command of ['codex', 'claude', 'gemini', 'agy']) {
      const dirs = await cliInstallDirectories(command, {
        HOME: '/home/topos',
        npm_config_prefix: '/mnt/tools/npm',
        HOMEBREW_PREFIX: '/mnt/tools/homebrew',
      });

      expect(dirs).toContain('/mnt/tools/npm/bin');
      expect(dirs).toContain('/mnt/tools/homebrew/bin');
      expect(dirs).not.toContain('/mnt/tools/npm');
    }
  });

  it('Gemini CLI 包含官方 MacPorts 安装目录', async () => {
    pretendMacos();

    expect(await cliInstallDirectories('gemini', { HOME: '/Users/operator' })).toContain(
      '/opt/local/bin',
    );
  });

  it('POSIX 上包含 Codex 官方安装器的自定义目录', async () => {
    expect(
      await cliInstallDirectories('codex', {
        HOME: '/home/topos',
        CODEX_INSTALL_DIR: '/mnt/agents/codex',
      }),
    ).toContain('/mnt/agents/codex');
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
        ...(process.platform === 'darwin' ? ['/opt/local/bin'] : []),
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

  it('Windows 候选目录跟随环境变量的盘符，不把安装位置锁在 C 盘', async () => {
    pretendWindows();

    const dirs = await cliInstallDirectories('codex.exe', {
      USERPROFILE: 'D:\\Users\\operator',
      HOME: 'C:\\should-not-be-used',
      APPDATA: 'D:\\Users\\operator\\AppData\\Roaming',
      LOCALAPPDATA: 'E:\\Profiles\\operator\\AppData\\Local',
      npm_config_prefix: 'F:\\Tools\\npm',
      PNPM_HOME: 'G:\\Tools\\pnpm',
      NVM_SYMLINK: 'H:\\Node\\current',
      VOLTA_HOME: 'D:\\Users\\operator\\.volta',
      BUN_INSTALL: 'E:\\Tools\\bun',
      CODEX_INSTALL_DIR: 'I:\\Agents\\Codex',
    });

    expect(dirs).toEqual([
      'I:\\Agents\\Codex',
      'D:\\Users\\operator\\.local\\bin',
      'F:\\Tools\\npm',
      'G:\\Tools\\pnpm',
      'H:\\Node\\current',
      'D:\\Users\\operator\\.volta\\bin',
      'E:\\Tools\\bun\\bin',
      'D:\\Users\\operator\\.bun\\bin',
      'E:\\Profiles\\operator\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin',
      'D:\\Users\\operator\\AppData\\Roaming\\npm',
      'E:\\Profiles\\operator\\AppData\\Local\\pnpm',
      'E:\\Profiles\\operator\\AppData\\Local\\Volta\\bin',
      'E:\\Profiles\\operator\\AppData\\Local\\Microsoft\\WinGet\\Links',
    ]);
  });

  it('Windows 能发现 Claude Code 的 WinGet 链接与 Antigravity 的原生安装目录', async () => {
    pretendWindows();
    const env = {
      USERPROFILE: 'D:\\Users\\operator',
      LOCALAPPDATA: 'E:\\Profiles\\operator\\AppData\\Local',
      ProgramFiles: 'F:\\Programs',
      'ProgramFiles(x86)': 'G:\\Programs32',
    };

    expect(await cliInstallDirectories('claude.exe', env)).toEqual(
      expect.arrayContaining([
        'E:\\Profiles\\operator\\AppData\\Local\\Microsoft\\WinGet\\Links',
        'F:\\Programs\\WinGet\\Links',
        'G:\\Programs32\\WinGet\\Links',
      ]),
    );
    expect(await cliInstallDirectories('agy.exe', env)).toContain(
      'E:\\Profiles\\operator\\AppData\\Local\\agy\\bin',
    );
  });
});
