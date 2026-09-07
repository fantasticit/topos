import { access, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';

function variable(env: Readonly<Record<string, string>>, key: string): string | undefined {
  return Object.entries(env).find(([name]) => name.toLowerCase() === key.toLowerCase())?.[1];
}
/** 裸命令只从部署方 PATH 解析，任务目录里的同名文件不能替换系统程序。 */
export async function resolveProgram(
  command: string,
  env: Readonly<Record<string, string>>,
): Promise<string> {
  if (path.isAbsolute(command)) {
    return command;
  }
  if (command.includes('/') || command.includes('\\')) {
    throw new Error('程序路径请使用绝对路径，或填写 PATH 中的命令名称。');
  }
  const searchPath = variable(env, 'PATH') ?? process.env.PATH ?? '';
  const extensions =
    process.platform === 'win32'
      ? ['', ...(variable(env, 'PATHEXT') ?? '.COM;.EXE;.BAT;.CMD').split(';')]
      : [''];
  for (const directory of searchPath.split(path.delimiter)) {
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
