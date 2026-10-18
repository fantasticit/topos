import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { CHATGPT_CODEX_DIRECTORY } from '../codex-program.js';
const value = (env: Readonly<Record<string, string>>, name: string) =>
  Object.entries(env).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];
const platformPath = () => (process.platform === 'win32' ? path.win32 : path.posix);

/** 参考 cc-switch：仅在 PATH 没有命中时使用常见用户安装目录，不执行登录 shell。 */
export async function cliInstallDirectories(
  command: string,
  env: Readonly<Record<string, string>>,
): Promise<string[]> {
  const paths = platformPath();
  if (!['codex', 'claude', 'gemini', 'agy'].includes(paths.parse(command).name.toLowerCase())) {
    return [];
  }
  // osHome 读的是操作系统的 HOME / USERPROFILE 环境变量，用来定位外部 CLI 在用户目录下的安装与配置位置，
  // 不是平台的家目录（拓扑数据根）。命名为 osHome 正是为避免与平台 home 混淆；平台布局判据只看 home 根的拼接，不命中它。
  const osHome = value(env, process.platform === 'win32' ? 'USERPROFILE' : 'HOME');
  const roaming = value(env, 'APPDATA');
  const local = value(env, 'LOCALAPPDATA');
  const commandName = paths.parse(command).name.toLowerCase();
  const dirs: string[] = [];
  const add = (root: string | undefined, ...parts: string[]) => {
    if (root && paths.isAbsolute(root)) {
      dirs.push(paths.join(root, ...parts));
    }
  };
  if (commandName === 'codex') {
    add(value(env, 'CODEX_INSTALL_DIR'));
  }
  add(osHome, '.local', 'bin');
  add(value(env, 'npm_config_prefix'), ...(process.platform === 'win32' ? [] : ['bin']));
  add(value(env, 'PNPM_HOME'));
  add(value(env, 'NVM_SYMLINK'));
  add(value(env, 'VOLTA_HOME'), 'bin');
  add(value(env, 'BUN_INSTALL'), 'bin');
  add(osHome, '.volta', 'bin');
  add(osHome, '.bun', 'bin');
  if (process.platform === 'win32') {
    if (commandName === 'codex') {
      add(local, 'Programs', 'OpenAI', 'Codex', 'bin');
    }
    if (commandName === 'agy') {
      add(local, 'agy', 'bin');
    }
    add(roaming, 'npm');
    add(local, 'pnpm');
    add(local, 'Volta', 'bin');
    add(local, 'Microsoft', 'WinGet', 'Links');
    add(value(env, 'ProgramFiles'), 'WinGet', 'Links');
    add(value(env, 'ProgramFiles(x86)'), 'WinGet', 'Links');
    for (const root of [
      value(env, 'FNM_DIR'),
      roaming && paths.join(roaming, 'fnm'),
      local && paths.join(local, 'fnm'),
    ]) {
      dirs.push(...(await versionBins(root, 'node-versions', 'installation')));
    }
    for (const root of [
      value(env, 'NVM_HOME'),
      roaming && paths.join(roaming, 'nvm'),
      local && paths.join(local, 'nvm'),
    ]) {
      dirs.push(...(await versionBins(root)));
    }
  } else {
    if (osHome) {
      dirs.push(...(await versionBins(paths.join(osHome, '.nvm', 'versions', 'node'), '', 'bin')));
      dirs.push(
        ...(await versionBins(
          value(env, 'FNM_DIR') ?? paths.join(osHome, '.local', 'share', 'fnm'),
          'node-versions',
          'installation',
          'bin',
        )),
      );
    }
    add(value(env, 'HOMEBREW_PREFIX'), 'bin');
    dirs.push('/usr/local/bin', '/opt/homebrew/bin');
    if (process.platform === 'darwin') {
      if (commandName === 'gemini') {
        dirs.push('/opt/local/bin');
      }
      if (commandName === 'codex') {
        // ChatGPT 桌面版随包分发 Codex；GUI 启动的宿主 PATH 通常看不到应用包内目录。
        dirs.push('/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin');
        dirs.push('/Applications/ChatGPT.app/Contents/Resources');
        dirs.push(CHATGPT_CODEX_DIRECTORY);
      }
    }
  }
  return [...new Set(dirs)];
}
async function versionBins(
  root: string | undefined,
  subdir = '',
  ...suffix: string[]
): Promise<string[]> {
  const paths = platformPath();
  if (!root || !paths.isAbsolute(root)) {
    return [];
  }
  const base = paths.join(root, subdir);
  try {
    const entries = await readdir(base, { withFileTypes: true });
    return entries
      .filter(
        (entry) => entry.isDirectory() && /^v?\d+(?:\.\d+){1,2}(?:-[\w.-]+)?$/u.test(entry.name),
      )
      .sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true }))
      .map((entry) => paths.join(base, entry.name, ...suffix));
  } catch {
    return [];
  }
}
