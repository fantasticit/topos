import { cliInstallDirectories } from './cli-paths.js';
import { access, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';

function variable(env: Readonly<Record<string, string>>, key: string): string | undefined {
  return Object.entries(env).find(([name]) => name.toLowerCase() === key.toLowerCase())?.[1];
}
/** 裸命令从部署方 PATH 与已知 CLI 用户安装目录解析，不搜索任务目录。 */
export async function resolveProgram(
  command: string,
  env: Readonly<Record<string, string>>,
): Promise<string> {
  if (path.isAbsolute(command)) {
    await access(command, constants.X_OK);
    if (!(await stat(command)).isFile()) {
      throw new Error('程序路径不是文件。');
    }
    return command;
  }
  if (command.includes('/') || command.includes('\\')) {
    throw new Error('程序路径请使用绝对路径，或填写 PATH 中的命令名称。');
  }
  const searchPath = variable(env, 'PATH') ?? process.env.PATH ?? '';
  const extensions =
    process.platform === 'win32' && path.extname(command) === ''
      ? (variable(env, 'PATHEXT') ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
      : [''];
  for (const load of [
    async () => searchPath.split(path.delimiter),
    () => cliInstallDirectories(command, env),
  ]) {
    const found = await findProgram(command, extensions, await load());
    if (found) {
      return found;
    }
  }
  throw Object.assign(new Error(`未找到程序：${command}。请安装程序或指定其绝对路径。`), {
    code: 'ENOENT',
  });
}

export function programEnvironment(
  input: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  if (process.platform !== 'win32') {
    return input;
  }
  const root = process.env.SystemRoot ?? process.env.windir;
  if (root === undefined || !path.isAbsolute(root)) {
    throw new Error('无法确定 Windows 系统目录。');
  }
  const env = Object.fromEntries(
    Object.entries(input).filter(([key]) => !['comspec', 'systemroot'].includes(key.toLowerCase())),
  );
  return { ...env, SystemRoot: root, ComSpec: path.join(root, 'System32', 'cmd.exe') };
}

async function findProgram(
  command: string,
  extensions: readonly string[],
  directories: readonly string[],
): Promise<string | undefined> {
  for (const rawDirectory of directories) {
    const directory = rawDirectory.trim().replace(/^"(.*)"$/u, '$1');
    if (
      process.platform === 'win32' &&
      /\/microsoft\/windowsapps(?:\/|$)/iu.test(directory.replaceAll('\\', '/'))
    ) {
      continue;
    }
    if (!path.isAbsolute(directory)) {
      continue;
    }
    for (const extension of extensions) {
      const file = path.join(directory, command + extension.toLowerCase());
      try {
        await access(file, constants.X_OK);
        if ((await stat(file)).isFile()) {
          return file;
        }
      } catch {
        /* 继续检查 PATH。 */
      }
    }
  }
  return undefined;
}
