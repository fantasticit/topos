import { resolve } from 'node:path';

import { readBootstrap, type BootstrapDeps } from '@topos/core';
import { readDesktopConfig } from './desktop-config.js';

import { ToposHost } from './host.js';
import { sidecarHello, startListening, type ListeningHost } from './listen.js';
import { parentPidOf, watchParent } from './parent-watchdog.js';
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
   * **数据根与用户名都跟着引导文件走。**
   *
   * 工作区一直是"共享"的——它们都在 `<home>/users/<userId>/workspaces/` 底下。
   * 共享失效只因为这两个坐标里的**任何一个**分叉，而此前分叉的正是 `userId`：
   * 命令行读 `cli/config.json`，桌面端读 `desktop/config.json`，两边各设各的，
   * 于是同一台机器上出现两个用户目录，命令行里建的工作区在桌面端一个都看不见，
   * 且界面上没有任何东西说得出这件事。
   *
   * **这与"桌面端的配置和命令行解耦"不矛盾**：解耦的是**当前选中哪个工作区**
   * （那个仍记在 `desktop/config.json` 里，各记各的），不是"我是谁"。同一个人
   * 在两个客户端里当然是同一个人。
   *
   * 桌面端自己的配置仍垫在引导文件之下：老版本在那里写过 `user` 的机器，
   * 升级之后不该突然换一个用户目录、把工作区全弄丢。
   */
  const bootstrap = readBootstrap(deps);
  const home =
    flag(argv, '--home') ??
    nonBlank(env.TOPOS_HOME) ??
    nonBlank(bootstrap.home) ??
    resolve(homedir, '.topos');
  return {
    home,
    userId:
      flag(argv, '--user') ??
      nonBlank(env.TOPOS_USER) ??
      nonBlank(bootstrap.user) ??
      readDesktopConfig(home).user ??
      DEFAULT_USER_ID,
  };
}

/**
 * 收场：**停止收连接 → 还锁 → 拆运行时**，顺序不能换。
 *
 * 先关监听再还锁：反过来的话，一个刚进来的 `session.submit` 会在还锁之后
 * 重新取一把，而进程随即退出——那把锁就留在了盘上，冒充"上次崩了"。
 *
 * 还锁这一步是**信噪比**的事，不是正确性：死持有者已经能被接管（`session-lock.ts`
 * 的存活性判定），所以不还锁也不会把会话锁死。但接管会往 stderr 留一行痕，
 * 而那是桌面端 sidecar 崩掉之后唯一剩下的线索——正常重启也留下同一行，
 * 它就每天出现几十次，真正的崩溃淹在里面。**留在盘上的锁，才说明上次不是正常退出。**
 *
 * 抽成转出的函数是为了让"这条线真的接上了"测得出来：`startFromArgv` 会真的去开端口。
 */
export async function shutdownHost(parts: {
  readonly host: Pick<ToposHost, 'releaseSessionLocks' | 'dispose'>;
  readonly listening: Pick<ListeningHost, 'close'>;
}): Promise<void> {
  await parts.listening.close();
  await parts.host.releaseSessionLocks();
  parts.host.dispose();
}

export async function startFromArgv(argv: readonly string[]): Promise<void> {
  const target = resolveStartup(argv, process.env);
  const host = new ToposHost({ home: target.home, userId: target.userId });
  const token = mintToken();
  const listening = await startListening({ host, token });
  process.stdout.write(sidecarHello(listening));
  /*
   * **壳没了就自己收场。** 壳正常退出会 `kill_sidecar`，但它被 `SIGKILL`、被系统
   * 杀掉、或自己崩了的时候那条路一步都走不到——本进程会变成孤儿：没人管，却仍然
   * 听着端口、握着会话锁。而那些锁的 pid 是**活的**，下一个实例的存活性判定救不了
   * 它（那条判定防的是死持有者），用户看到的是「会话 X 不存在」。
   *
   * 只在壳显式传了 `--parent-pid` 时装：手工从终端起的那份不该跟着 shell 一起死。
   */
  const parentPid = parentPidOf(argv);
  if (parentPid !== undefined) {
    watchParent({
      pid: parentPid,
      onGone: () => {
        process.stderr.write('[topos-host] 壳进程没了，本进程收场。\n');
        void shutdownHost({ host, listening }).then(() => {
          process.exit(0);
        });
      },
    });
  }
  /*
   * **两个信号都接**。此前只接 `SIGTERM`，而开发期最常见的收场方式是 Ctrl-C，
   * 走的是 `SIGINT`——于是每一次 `app dev` 重启都留下一把没还的锁。
   */
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      void shutdownHost({ host, listening }).then(() => {
        process.exit(0);
      });
    });
  }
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
