import { resolve } from 'node:path';

import { readBootstrapHomeOnly, type BootstrapDeps } from './bootstrap-home.js';
import { readDesktopConfig } from './desktop-config.js';

import { ToposHost } from './host.js';
import { sidecarHello, startListening } from './listen.js';
import { mintToken } from './token.js';
import { DEFAULT_USER_ID } from './types.js';

export interface StartupTarget {
  /** 数据根。 */
  readonly home: string;
  /** 用户目录名。 */
  readonly userId: string;
}

/**
 * 这次启动落在**哪个数据根、哪个用户目录**。
 *
 * ## 为什么要读引导文件
 *
 * 桌面壳起 sidecar 时**一个参数都不传**（`src-tauri/src/lib.rs` 的 `spawn_host`），
 * 于是此前 host 只会落到 `~/.topos`、用户名硬用 `local`。而用户在向导里把数据根
 * 设成了别处、用户名设成了自己的名字——**两端连目录都不是同一个**，桌面端打开
 * 是空的资料库、空的会话列表，尽管字节全在盘上。他看到的是"数据没了"。
 *
 * 引导文件（`<homedir>/.topos/home.json`）正是为这句话准备的，且它在
 * `@topos/core` 里，两个宿主读的是同一份实现。
 *
 * ## 优先级
 *
 * 命令行 > 环境变量 > 引导文件 > 内置默认，与命令行那边**逐条同义**：
 * 同一台机器上两个宿主对同一句话的理解必须一致，否则用户会遇到
 * 「命令行里看得见，桌面上看不见」。
 *
 * 抽成纯函数是为了让这套优先级测得出来——`startFromArgv` 会真的去开端口。
 */
export function resolveStartup(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  deps?: BootstrapDeps,
): StartupTarget {
  const homedir = deps?.homedir ?? env.HOME ?? '.';
  /*
   * **数据根共用，用户目录各管各的。**
   *
   * 数据根跟着引导文件走没有争议：同一台机器一份数据。但"这个客户端以谁的
   * 身份打开"是它自己的事——跟着命令行向导写的那个字段走，等于 app 的行为
   * 被另一个宿主的配置决定，而它们是两个独立的工作台。
   *
   * 因此用户名只认三处：命令行参数、环境变量、**桌面端自己的配置文档**。
   */
  const home =
    flag(argv, '--home') ??
    nonBlank(env.TOPOS_HOME) ??
    readBootstrapHomeOnly(deps) ??
    resolve(homedir, '.topos');
  return {
    home,
    userId:
      flag(argv, '--user') ??
      nonBlank(env.TOPOS_USER) ??
      readDesktopConfig(home).user ??
      DEFAULT_USER_ID,
  };
}

export async function startFromArgv(argv: readonly string[]): Promise<void> {
  const target = resolveStartup(argv, process.env);
  const host = new ToposHost({ home: target.home, userId: target.userId });
  const token = mintToken();
  const listening = await startListening({ host, token });
  process.stdout.write(sidecarHello(listening));
  process.on('SIGTERM', () => {
    void listening.close().then(() => {
      host.dispose();
      process.exit(0);
    });
  });
}

function nonBlank(value: string | undefined): string | undefined {
  return value === undefined || value.trim() === '' ? undefined : value.trim();
}

function flag(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  if (index === -1) {
    return undefined;
  }
  return nonBlank(argv[index + 1]);
}
