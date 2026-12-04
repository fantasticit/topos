/**
 * **用户自己安装的命令行程序到哪里找。**
 *
 * 图形界面启动的应用拿到的 `PATH` 往往只有系统目录，用户经包管理器、版本管理器或独立安装器
 * 装的程序都不在上面。这里先按 `PATH` 原有次序找，找不到再查一组通用的用户安装落点；
 * 宿主的授权预览与插件执行共用这一份口径，免得「预览找得到、执行找不到」。
 *
 * 只列通用的包管理器与版本管理器目录。某个程序专有的安装位置由调用方经 `extraDirectories`
 * 追加，排在通用落点之后。命中返回的是**命中的那个路径本身**：符号链接不解开，版本管理器
 * 换指向之后同一个入口仍然成立。
 */
import { constants } from 'node:fs';
import { access, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

type Environment = Readonly<Record<string, string | undefined>>;

export interface UserCommandLookupOptions {
  /** 调用方专有的安装目录，排在通用落点之后。 */
  readonly extraDirectories?: readonly string[] | undefined;
  /**
   * 不随用户与环境变量变化的系统级落点（非 Windows），缺省为 Homebrew 的两个目录。
   * 只为用例换成临时目录，免得结论取决于开发机装了什么。
   */
  readonly systemDirectories?: readonly string[] | undefined;
}

const SYSTEM_DIRECTORIES: readonly string[] = ['/opt/homebrew/bin', '/usr/local/bin'];

const isWindows = () => process.platform === 'win32';
const paths = () => (isWindows() ? path.win32 : path.posix);

/** 环境变量按名取值；Windows 的变量名不分大小写。 */
function variable(env: Environment, name: string): string | undefined {
  const key = Object.keys(env).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : env[key];
}

/** 带版本号的子目录，版本号从高到低。 */
async function versionDirectories(
  root: string | undefined,
  subdir: string,
  ...suffix: string[]
): Promise<string[]> {
  if (root === undefined || !paths().isAbsolute(root)) {
    return [];
  }
  const base = paths().join(root, subdir);
  try {
    const entries = await readdir(base, { withFileTypes: true });
    return entries
      .filter(
        (entry) => entry.isDirectory() && /^v?\d+(?:\.\d+){1,2}(?:-[\w.-]+)?$/u.test(entry.name),
      )
      .sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true }))
      .map((entry) => paths().join(base, entry.name, ...suffix));
  } catch {
    return [];
  }
}

async function windowsDirectories(
  env: Environment,
  add: (root?: string, ...parts: string[]) => void,
) {
  const roaming = variable(env, 'APPDATA');
  const local = variable(env, 'LOCALAPPDATA');
  add(roaming, 'npm');
  add(local, 'pnpm');
  add(local, 'Volta', 'bin');
  add(local, 'Microsoft', 'WinGet', 'Links');
  add(variable(env, 'ProgramFiles'), 'WinGet', 'Links');
  add(variable(env, 'ProgramFiles(x86)'), 'WinGet', 'Links');
  const found: string[] = [];
  for (const root of [
    variable(env, 'FNM_DIR'),
    roaming && paths().join(roaming, 'fnm'),
    local && paths().join(local, 'fnm'),
  ]) {
    found.push(...(await versionDirectories(root, 'node-versions', 'installation')));
  }
  for (const root of [
    variable(env, 'NVM_HOME'),
    roaming && paths().join(roaming, 'nvm'),
    local && paths().join(local, 'nvm'),
  ]) {
    found.push(...(await versionDirectories(root, '')));
  }
  return found;
}

async function posixDirectories(env: Environment, osHome: string | undefined): Promise<string[]> {
  if (osHome === undefined || !path.posix.isAbsolute(osHome)) {
    return [];
  }
  return [
    ...(await versionDirectories(path.posix.join(osHome, '.nvm', 'versions', 'node'), '', 'bin')),
    ...(await versionDirectories(
      variable(env, 'FNM_DIR') ?? path.posix.join(osHome, '.local', 'share', 'fnm'),
      'node-versions',
      'installation',
      'bin',
    )),
  ];
}

/** `PATH` 之外的通用用户安装落点，按查找次序。 */
async function userCommandDirectories(
  env: Environment,
  systemDirectories: readonly string[],
): Promise<string[]> {
  // 操作系统的用户主目录（HOME / USERPROFILE），用来定位用户自己装的程序，不是平台数据根。
  const osHome = variable(env, isWindows() ? 'USERPROFILE' : 'HOME');
  const dirs: string[] = [];
  const add = (root?: string, ...parts: string[]) => {
    if (root !== undefined && root !== '' && paths().isAbsolute(root)) {
      dirs.push(paths().join(root, ...parts));
    }
  };
  add(osHome, '.local', 'bin');
  add(variable(env, 'npm_config_prefix'), ...(isWindows() ? [] : ['bin']));
  add(variable(env, 'PNPM_HOME'));
  add(variable(env, 'NVM_SYMLINK'));
  add(variable(env, 'VOLTA_HOME'), 'bin');
  add(variable(env, 'BUN_INSTALL'), 'bin');
  add(osHome, '.volta', 'bin');
  add(osHome, '.bun', 'bin');
  if (isWindows()) {
    dirs.push(...(await windowsDirectories(env, add)));
  } else {
    dirs.push(...(await posixDirectories(env, osHome)));
    add(variable(env, 'HOMEBREW_PREFIX'), 'bin');
    dirs.push(...systemDirectories);
  }
  return [...new Set(dirs)];
}

async function isExecutableFile(file: string): Promise<boolean> {
  try {
    await access(file, constants.X_OK);
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

async function firstIn(
  command: string,
  extensions: readonly string[],
  directories: readonly string[],
): Promise<string | undefined> {
  for (const raw of directories) {
    const directory = raw.trim().replace(/^"(.*)"$/u, '$1');
    // Windows 应用商店的占位别名不是真程序，执行时会弹商店。
    if (
      !path.isAbsolute(directory) ||
      (isWindows() && /\/microsoft\/windowsapps(?:\/|$)/iu.test(directory.replaceAll('\\', '/')))
    ) {
      continue;
    }
    for (const extension of extensions) {
      const file = path.join(directory, command + extension.toLowerCase());
      if (await isExecutableFile(file)) {
        return file;
      }
    }
  }
  return undefined;
}

/**
 * 按命令名找程序：先 `PATH`，再通用落点，最后调用方追加的目录。找不到交回 `undefined`。
 * 只接受裸命令名；带路径分隔符的输入不在这里解释。
 */
export async function locateUserCommand(
  command: string,
  env: Environment,
  options: UserCommandLookupOptions = {},
): Promise<string | undefined> {
  if (command === '' || command.includes('/') || command.includes('\\')) {
    return undefined;
  }
  const extensions =
    isWindows() && path.extname(command) === ''
      ? (variable(env, 'PATHEXT') ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
      : [''];
  const searchPath = (variable(env, 'PATH') ?? '').split(path.delimiter);
  for (const load of [
    async () => searchPath,
    () => userCommandDirectories(env, options.systemDirectories ?? SYSTEM_DIRECTORIES),
    async () => options.extraDirectories ?? [],
  ]) {
    const found = await firstIn(command, extensions, await load());
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/**
 * 子进程的环境：启动入口所在目录不在 `PATH` 上时排到最前。脚本入口（`#!/usr/bin/env node`
 * 一类）要靠同目录的解释器才跑得起来，而那个目录正是从固定落点找到、`PATH` 上没有的。
 */
export function launcherEnvironment(
  entryPath: string,
  env: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  const key = Object.keys(env).find((name) => name.toLowerCase() === 'path') ?? 'PATH';
  const directory = path.dirname(entryPath);
  const current = env[key] ?? '';
  const entries = current.split(path.delimiter).filter(Boolean);
  if (entries.includes(directory)) {
    return env;
  }
  return { ...env, [key]: [directory, ...entries].join(path.delimiter) };
}
