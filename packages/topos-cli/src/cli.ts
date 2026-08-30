/**
 * 进程入口。
 *
 * 它只做三件事：解析 argv、分派、把退出码交回去。**不 `process.exit`**——
 * 返回码而不是退出，这样它在测试里跑得动；真正的退出发生在 `bin/topos.mjs`。
 *
 * 解析与分派刻意分成两步：`parseArgs` 是纯函数，"这串参数意味着什么"因此可以
 * 被完整单测；分派才碰环境、文件与网络。参数错误在第一步就落定，
 * 于是「码 2 表示未发起任何模型调用」这句话是**结构性**成立的，不靠自觉。
 */
import { dispatch, type DispatchDeps } from './commands/dispatch.js';
import { parseArgs } from './commands/args.js';
import { EXIT_CODES } from './exit-codes.js';
import { builtinPluginCliContributions } from './commands/plugin-cli.js';

export interface CliIo {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

export interface CliDeps extends Omit<DispatchDeps, 'io' | 'env'> {
  readonly env?: Readonly<Record<string, string | undefined>>;
}

/** 跑一次命令行。**返回退出码而不是调用 process.exit**，这样它是可测的。 */
export async function runCli(
  argv: readonly string[],
  io: CliIo,
  deps: CliDeps = {},
): Promise<number> {
  const { env, ...rest } = deps;
  try {
    const contributions =
      rest.pluginCliCommands === undefined
        ? await builtinPluginCliContributions(
            undefined,
            ({ pluginId, error }) =>
              io.err(
                `插件 ${pluginId} 未能加载：${error instanceof Error ? error.message : String(error)}`,
              ),
            env ?? process.env,
          )
        : { commands: rest.pluginCliCommands, capabilities: rest.pluginCliCapabilities ?? [] };
    const pluginCliCommands = contributions.commands;
    return await dispatch(parseArgs(argv, pluginCliCommands), {
      io,
      env: env ?? process.env,
      pluginCliCommands,
      pluginCliCapabilities: contributions.capabilities,
      ...rest,
    });
  } catch (error: unknown) {
    // 谁都没接住的异常：如实报一次运行错误，**绝不报 0**。
    io.err(error instanceof Error ? error.message : String(error));
    return EXIT_CODES.ERROR;
  }
}
