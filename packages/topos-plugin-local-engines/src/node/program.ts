import { locateUserCommand } from '@topos/plugin-node-api/node';
import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import path from 'node:path';

import { cliInstallDirectories } from './cli-paths.js';

/**
 * 裸命令按平台统一的用户安装落点解析（PATH 优先），再追加本插件 CLI 专有的安装目录；
 * 不搜索任务目录。命中的是入口本身，符号链接不解开。
 */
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
  const found = await locateUserCommand(command, env, {
    extraDirectories: cliInstallDirectories(command, env),
  });
  if (found !== undefined) {
    return found;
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
