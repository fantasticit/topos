/**
 * **本插件启动的 Codex 用一份私有的 `CODEX_HOME`。**
 *
 * 用户全局的 `~/.codex` 里有他给终端配的 MCP、插件、全局指令与技能；本插件里的 Codex 只该
 * 借用他的登录。私有目录在本插件自己的用户层数据目录下，只放三样：
 *
 *  - `auth.json`：指向全局登录文件的**符号链接**。Codex 0.171.0 写回登录时会沿符号链接找到
 *    目标、在目标所在目录写临时文件再原子替换（`login/src/auth/storage_file.rs`），因此刷新
 *    令牌写回的是全局那一份，终端不掉线；硬链接会被它直接拒绝，所以不能用硬链接。
 *  - `auth.lock`：同样指向全局目录的写锁。Codex 以「打开或创建」的方式加锁（会跟随链接），
 *    两边共用同一把锁，同时刷新令牌时不会互相作废。
 *  - `config.toml`：只在不存在时写一行，强制用文件保存登录，私有目录才接得上链接。
 *
 * 全局目录里没有登录文件（用钥匙串保存登录的用户）时照样隔离、只是不建登录链接，结论是「尚未
 * 登录」；设置页与输入框的「登录」代跑 `codex login` 并强制文件保存，登录文件写进全局目录后
 * 链接随下一次启动补上（裁决 D3：登录按钮上线后去掉不隔离的回退）。Windows 建符号链接要额外
 * 权限，不隔离。
 */
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readlink, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { isCodexCommand } from '../codex-program.js';
import type { ProcessSupervisor } from '../ports.js';

const MINIMAL_CONFIG = 'cli_auth_credentials_store = "file"\n';

function globalCodexHome(env: Readonly<Record<string, string | undefined>>): string | undefined {
  const explicit = env.CODEX_HOME;
  if (explicit !== undefined && path.isAbsolute(explicit)) {
    return explicit;
  }
  // 操作系统的用户主目录（不是平台数据根）：Codex 默认的全局配置目录在它下面。
  const osHome = env.HOME;
  return osHome !== undefined && path.isAbsolute(osHome) ? path.join(osHome, '.codex') : undefined;
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

/** 链接不存在或指错了就（原子地）换成指向 `target` 的链接；已是普通文件则不动。 */
async function linkTo(link: string, target: string): Promise<void> {
  try {
    const current = await lstat(link);
    if (!current.isSymbolicLink() || (await readlink(link)) === target) {
      return;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
  }
  const staging = `${link}.${randomUUID()}.tmp`;
  try {
    await symlink(target, staging);
    await rename(staging, link);
  } finally {
    await rm(staging, { force: true });
  }
}

async function writeMinimalConfig(file: string): Promise<void> {
  try {
    await writeFile(file, MINIMAL_CONFIG, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      throw error;
    }
  }
}

/** 准备好私有目录并交回它；不隔离时交回 `undefined`。幂等，每次启动 Codex 前调用。 */
export async function prepareCodexHome(
  privateHome: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<string | undefined> {
  if (process.platform === 'win32') {
    return undefined;
  }
  const global = globalCodexHome(env);
  if (global === undefined || path.resolve(global) === path.resolve(privateHome)) {
    return undefined;
  }
  await mkdir(privateHome, { recursive: true, mode: 0o700 });
  // 全局目录还没有登录文件（从未登录或用钥匙串保存）时不建链接：此时判「尚未登录」，用户点
  // 「登录」后登录文件写进全局目录，下一次启动前这里补上链接。
  if (await exists(path.join(global, 'auth.json'))) {
    await linkTo(path.join(privateHome, 'auth.json'), path.join(global, 'auth.json'));
  }
  await linkTo(path.join(privateHome, 'auth.lock'), path.join(global, 'auth.lock'));
  await writeMinimalConfig(path.join(privateHome, 'config.toml'));
  return privateHome;
}

/**
 * 给经这个监督口启动的每个 Codex 进程带上同一个私有 `CODEX_HOME`（宿主环境里原有的被覆盖）。
 * 其他程序原样放行。
 */
export function withCodexHome(
  supervisor: ProcessSupervisor,
  codexHome: () => Promise<string | undefined>,
): ProcessSupervisor {
  return {
    async launch(options) {
      if (!isCodexCommand(options.command)) {
        return supervisor.launch(options);
      }
      const home = await codexHome();
      return supervisor.launch(
        home === undefined ? options : { ...options, env: { ...options.env, CODEX_HOME: home } },
      );
    },
    dispose: () => supervisor.dispose(),
  };
}
