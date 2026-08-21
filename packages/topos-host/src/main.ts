import { resolve } from 'node:path';

import { readBootstrap, type BootstrapDeps } from '@topos/core';
import { readDesktopConfig } from './desktop-config.js';

import { ToposHost } from './host.js';
import { confirmKernelPlugin } from './kernel-trust.js';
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
/**
 * 已经在收场（或收完）的那些。**幂等靠它**。
 *
 * 三条路会同时触发收场：壳没了、`SIGTERM`、`SIGINT`。没有这道闸时第二次
 * `server.close()` 会带 `ERR_SERVER_NOT_RUNNING` 回来，而调用点是
 * `void shutdownHost(...).then(...)`——一个无人处理的 rejection，Node 22 对此的
 * 反应是打堆栈加非零退出。开发期 Ctrl-C 按两下就能撞到，而日志看起来像一次崩溃。
 */
const shuttingDown = new WeakMap<object, Promise<void>>();

export async function shutdownHost(parts: {
  readonly host: Pick<ToposHost, 'releaseSessionLocks' | 'dispose'>;
  readonly listening: Pick<ListeningHost, 'close'>;
}): Promise<void> {
  const started = shuttingDown.get(parts.host);
  if (started !== undefined) {
    return started;
  }
  const running = (async () => {
    await parts.listening.close();
    await parts.host.releaseSessionLocks();
    parts.host.dispose();
  })();
  shuttingDown.set(parts.host, running);
  return running;
}

/**
 * 壳真正用得上的那条**关停通道**：stdin 上的一行 `shutdown`。
 *
 * 信号那条路在打包应用里走不到——Rust 的 `Child::kill()` 在 Unix 上是 `SIGKILL`、
 * 在 Windows 上是 `TerminateProcess`，两者都不可捕获。于是用户每一次正常关窗
 * sidecar 都被硬杀，锁一把都不还，而下一次启动会把它们当成"上次崩了"。
 *
 * 用一行文本而不是信号，是因为它**两个平台一样**：Windows 上没有可捕获的
 * `SIGTERM`，而 stdin 是壳本来就握着的那根管子。
 */
export function watchShutdownLine(input: NodeJS.ReadableStream, onShutdown: () => void): void {
  let fired = false;
  let buffer = '';
  input.setEncoding?.('utf8');
  input.on('data', (chunk: string | Buffer) => {
    buffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    if (fired || !lines.some((line) => line.trim() === 'shutdown')) {
      return;
    }
    fired = true;
    onShutdown();
  });
}

/**
 * 桌面宿主的**组合根那一行**：这里是内核级插件的确认通道被接上的唯一位置。
 *
 * ## 为什么注入的不是"弹个窗等用户答"
 *
 * 这个进程起来的那一刻**一个客户端都还没连上**（壳刚 spawn 完它，webview 还没
 * 开始加载），此刻没有人可问；而阻塞着等第一个客户端会把启动挂在一个可能永远
 * 不发生的事件上——壳正在等下面那行 `sidecarHello` 拿端口。
 *
 * 于是这条通道是「**兑现一次已经点过的头**」：用户在插件页上按下批准之后，
 * `plugin.kernel.approve` 记下"哪个 id、哪一份摘要"并当场再装一轮，装配走到授信闸
 * 时这条通道把那次点头兑现掉。没有对应的一次批准就是 `false`——**拒绝是默认**。
 * 完整的三条时序裁决与理由写在 `kernel-trust.ts` 的文件头。
 *
 * **它刻意不是 agent 的 `ask`**：那条通道要等一次运行的应答通道建起来才存在，
 * 而插件加载必须在造 agent 之前；更根本的是这道闸防的正是"模型给自己装了个插件"。
 *
 * 抽成转出的函数是为了让"这条线真的接上了"测得出来——`startFromArgv` 会真的去开端口。
 */
export function createDesktopHost(target: StartupTarget): ToposHost {
  const host: ToposHost = new ToposHost({
    home: target.home,
    userId: target.userId,
    // 闭包里取 `host`：它在这个箭头被调用时早已赋值（装配是惰性的，见 `kernel-plugins.ts`）。
    pluginTrust: (request) => confirmKernelPlugin(host, request),
  });
  return host;
}

export async function startFromArgv(argv: readonly string[]): Promise<void> {
  const target = resolveStartup(argv, process.env);
  const host = createDesktopHost(target);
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
  /*
   * 收场只有一条实现：**幂等 + 一定接住异常**。
   *
   * 三条路会触发它（壳没了、信号、壳发来的关停行），而它们此前各自
   * `void shutdownHost(...).then(exit)`——第二次调用时 `server.close()` 带
   * `ERR_SERVER_NOT_RUNNING` 回来，变成一个无人处理的 rejection，进程以非零码死掉，
   * 日志看起来像一次崩溃。
   */
  const stop = (why: string): void => {
    process.stderr.write(`[topos-host] ${why}，本进程收场。\n`);
    void shutdownHost({ host, listening })
      .catch((error: unknown) => {
        process.stderr.write(`[topos-host] 收场时出错：${String(error)}\n`);
      })
      .then(() => {
        process.exit(0);
      });
  };
  /*
   * **壳的关停走 stdin 那条**：`Child::kill()` 在两个平台上都不可捕获，
   * 于是信号处理器在打包应用里是死代码——每一次正常关窗都变成"上次崩了"。
   */
  watchShutdownLine(process.stdin, () => {
    stop('壳要求关停');
  });
  const parentPid = parentPidOf(argv);
  if (parentPid !== undefined) {
    watchParent({
      pid: parentPid,
      onGone: () => {
        stop('壳进程没了');
      },
    });
  }
  /*
   * **两个信号都接**。此前只接 `SIGTERM`，而开发期最常见的收场方式是 Ctrl-C，
   * 走的是 `SIGINT`——于是每一次 `app dev` 重启都留下一把没还的锁。
   */
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      stop(`收到 ${signal}`);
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
