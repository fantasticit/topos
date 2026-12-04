import { locateUserCommand, type UserCommandLookupOptions } from '@topos/plugin-node-api/node';
import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import path from 'node:path';

import { grantCommandsOf } from '../codex-program.js';
import { cliInstallDirectories } from './cli-paths.js';

/**
 * 裸命令按平台统一的用户安装落点解析（PATH 优先），再追加本插件 CLI 专有的安装目录；
 * 不搜索任务目录。命中的是入口本身，符号链接不解开。
 */
export async function resolveProgram(
  command: string,
  env: Readonly<Record<string, string>>,
  options: Pick<UserCommandLookupOptions, 'systemDirectories'> = {},
): Promise<string> {
  if (path.isAbsolute(command)) {
    await assertExecutable(command);
    return command;
  }
  if (command.includes('/') || command.includes('\\')) {
    throw new Error('程序路径请使用绝对路径，或填写 PATH 中的命令名称。');
  }
  const found = await locateUserCommand(command, env, {
    ...options,
    extraDirectories: cliInstallDirectories(command, env),
  });
  if (found !== undefined) {
    return found;
  }
  throw notFound(command);
}

/** 按授权预览的口径找程序时用的输入：宿主完整环境，系统级固定目录可换（只为用例）。 */
export interface GrantLookup {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly systemDirectories?: readonly string[] | undefined;
}

/**
 * 「授权运行」能找到的那一份程序：与宿主授权预览同一组输入（宿主完整环境、平台统一落点、
 * 不加本插件专有目录），再按界面申请授权时的退路（`grantCommandsOf`）逐个试。
 * 检查发现授权失效时据此判断：找得到即可重新授权，找不到即未安装，两边结论一致。
 */
export async function locateGrantableProgram(
  provider: string,
  command: string,
  lookup: GrantLookup,
): Promise<string> {
  for (const candidate of grantCommandsOf(provider, command)) {
    if (path.isAbsolute(candidate)) {
      try {
        await assertExecutable(candidate);
        return candidate;
      } catch {
        continue;
      }
    }
    const found = await locateUserCommand(candidate, lookup.environment, {
      systemDirectories: lookup.systemDirectories,
    });
    if (found !== undefined) {
      return found;
    }
  }
  throw notFound(command);
}

async function assertExecutable(file: string): Promise<void> {
  await access(file, constants.X_OK);
  if (!(await stat(file)).isFile()) {
    throw new Error('程序路径不是文件。');
  }
}

function notFound(command: string): Error {
  return Object.assign(new Error(`未找到程序：${command}。请安装程序或指定其绝对路径。`), {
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
