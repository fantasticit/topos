import { readdir } from 'node:fs/promises';
import path from 'node:path';
const value = (env: Readonly<Record<string, string>>, name: string) =>
  Object.entries(env).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];

/** 参考 cc-switch：仅在 PATH 没有命中时使用常见用户安装目录，不执行登录 shell。 */
export async function cliInstallDirectories(
  command: string,
  env: Readonly<Record<string, string>>,
): Promise<string[]> {
  if (!['codex', 'claude', 'gemini', 'agy'].includes(path.parse(command).name.toLowerCase())) {
    return [];
  }
  const home = value(env, process.platform === 'win32' ? 'USERPROFILE' : 'HOME');
  const roaming = value(env, 'APPDATA');
  const local = value(env, 'LOCALAPPDATA');
  const dirs: string[] = [];
  const add = (root: string | undefined, ...parts: string[]) => {
    if (root && path.isAbsolute(root)) {
      dirs.push(path.join(root, ...parts));
    }
  };
  add(home, '.local', 'bin');
  add(value(env, 'npm_config_prefix'));
  add(value(env, 'PNPM_HOME'));
  add(value(env, 'NVM_SYMLINK'));
  add(value(env, 'VOLTA_HOME'), 'bin');
  add(value(env, 'BUN_INSTALL'), 'bin');
  add(home, '.volta', 'bin');
  add(home, '.bun', 'bin');
  if (process.platform === 'win32') {
    if (path.parse(command).name.toLowerCase() === 'agy') {
      add(local, 'agy', 'bin');
    }
    add(roaming, 'npm');
    add(local, 'pnpm');
    add(local, 'Volta', 'bin');
    for (const root of [
      value(env, 'FNM_DIR'),
      roaming && path.join(roaming, 'fnm'),
      local && path.join(local, 'fnm'),
    ]) {
      dirs.push(...(await versionBins(root, 'node-versions', 'installation')));
    }
    for (const root of [
      value(env, 'NVM_HOME'),
      roaming && path.join(roaming, 'nvm'),
      local && path.join(local, 'nvm'),
    ]) {
      dirs.push(...(await versionBins(root)));
    }
  } else {
    if (home) {
      dirs.push(...(await versionBins(path.join(home, '.nvm', 'versions', 'node'), '', 'bin')));
      dirs.push(
        ...(await versionBins(
          value(env, 'FNM_DIR') ?? path.join(home, '.local', 'share', 'fnm'),
          'node-versions',
          'installation',
          'bin',
        )),
      );
    }
    dirs.push('/usr/local/bin', '/opt/homebrew/bin');
    if (process.platform === 'darwin' && path.parse(command).name.toLowerCase() === 'codex') {
      // ChatGPT 桌面版随包分发 Codex；GUI 启动的宿主 PATH 通常看不到这一目录。
      dirs.push('/Applications/ChatGPT.app/Contents/Resources');
    }
  }
  return [...new Set(dirs)];
}
async function versionBins(
  root: string | undefined,
  subdir = '',
  ...suffix: string[]
): Promise<string[]> {
  if (!root || !path.isAbsolute(root)) {
    return [];
  }
  const base = path.join(root, subdir);
  try {
    const entries = await readdir(base, { withFileTypes: true });
    return entries
      .filter(
        (entry) => entry.isDirectory() && /^v?\d+(?:\.\d+){1,2}(?:-[\w.-]+)?$/u.test(entry.name),
      )
      .sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true }))
      .map((entry) => path.join(base, entry.name, ...suffix));
  } catch {
    return [];
  }
}
