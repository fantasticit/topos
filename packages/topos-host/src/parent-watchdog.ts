/**
 * **换主语：从"父进程没了就自杀"换成"我自己就是根"。**
 *
 * ## 这个文件从前是什么
 *
 * 壳正常退出时会 `kill_sidecar`；但壳被 `SIGKILL`、被系统杀掉、或自己崩了的时候，
 * 那条路一步都走不到——sidecar 就成了**孤儿**：没有窗口、没人管，却仍然听着端口、
 * 握着会话锁。实测（打包后的 `.app`）：`pkill` 掉壳之后 sidecar 活得好好的，
 * 下一次启动机器上就有两个。
 *
 * 孤儿比"根本没启动"更难查，因为它**看起来一切正常**：它握着的会话锁 pid 是活的，
 * 存活性判定判不出来（那条判定防的是死持有者），于是新实例接不回那些会话——
 * 用户看到的是「会话 X 不存在」，而那把锁的主人是一个他早就关掉的窗口。
 *
 * 于是当时这里盯着父进程，父进程一没就收场。
 *
 * ## 为什么现在必须反过来
 *
 * daemon 化之后（`topos-automation` §2.1）壳不再 spawn 它。后台服务要在关掉应用之后
 * 继续把定时任务跑完，**壳退出时它必须活下来**。那条老规矩此刻的效果恰好是
 * 「用户一关窗口，今晚的定时任务一条都不执行」，而且没有任何一处会说。
 *
 * **上面那个孤儿形态没有消失，只是换了认领人**：它现在由 `src/health/` 的心跳判据
 * 认领（pid 活着在那里一个字的分量都没有，判据落在心跳与"最后一次成功调度"两个时刻上）。
 * 这一条必须由别人真的接走，否则本次改动就是纯粹的减法。
 *
 * ## 文件名为什么留着
 *
 * 上面那段实测是整条改动链的起点，`git log --follow` 只有在文件名不变时才把它和
 * 取代它的代码连在一起。换个名字，下一个人读到的就只有结论，读不到那次实测。
 *
 * ## "活下来"要挡住的是两条真实的死法，不是一句口号
 *
 *  1. **SIGHUP**——起它的那个 shell / 会话首进程一没，本进程收到 SIGHUP，而 Node 对
 *     它的默认处置是**终止**。按需拉起（`on-demand`，§6.3）那条路上必然踩到。
 *  2. **stdout / stderr 上的 EPIPE**——壳死了，管道读端跟着关；下一次往里写就是一个
 *     **没有监听者**的 `'error'`，Node 22 对此的反应是把进程干掉。而这条路上写 stderr
 *     的地方一个都没少：强制接管留痕（`session-lock.ts`）、交还锁失败（`held-locks.ts`）、
 *     监听出错（`listen.ts`）。形态与 `listen.ts` 里那条 socket `'error'` 注释描述的
 *     一模一样，只是换了个流。
 *
 * **本文件不管重启。** 退避与"活够久才算成功"由平台自启机制表达（launchd `KeepAlive` /
 * systemd `Restart=`，§6.2）；再写一个重启循环只会得到两个互相打架的重启器，
 * 那正是壳侧 `supervise` 被退役的理由。
 */

import { fstatSync } from 'node:fs';

/** 会 emit `'error'` 的输出流。只要这两个方法——用例给假的，进程给真的 stdio。 */
export interface ErrorProneStream {
  on(event: 'error', listener: (error: unknown) => void): unknown;
  off(event: 'error', listener: (error: unknown) => void): unknown;
}

export interface OutliveParentOptions {
  /**
   * 要接住错误的输出流。缺省是 `process.stdout` 与 `process.stderr`——
   * 这两条正是壳死掉之后会断的那两根管子。
   */
  readonly streams?: readonly ErrorProneStream[] | undefined;
  /**
   * 留痕出口。缺省写 stderr（`main.ts` 已把 stderr 抄进轮转日志，§6.4）。
   *
   * **不抛给调用方**：这里跑的是信号处理器与流的错误处理器，抛出去就是一个无人处理的
   * 异常——为了记一行日志把服务打死，恰好是这套东西存在的反面。
   */
  readonly onNotice?: ((line: string) => void) | undefined;
}

/**
 * 从命令行读父进程号。
 *
 * **这一位已经从"自杀开关"降格成"谁起的我"。** 它不再触发任何行为，只进日志：
 * 一台机器上出现两个后台服务时，"各自是谁起的"事后只能从这一行回答。
 *
 * 读不出一个正整数就当没给——**不许猜**。非正数在 POSIX 里另有含义（进程组／一切）。
 *
 * 参数保留在 `outliveParent` 的签名上是**刻意的**：把老行为的入口留在这个文件里，
 * "谁要是把看门狗加回来"就是一次本文件内的局部改动，而 `test/daemon-outlives-shell.test.ts`
 * 那条真起进程的用例会当场红。摘掉这个参数，那次回退就没有任何一处拦得住。
 */
function parentPidOf(argv: readonly string[]): number | undefined {
  const at = argv.indexOf('--parent-pid');
  if (at === -1) {
    return undefined;
  }
  const raw = argv[at + 1];
  if (raw === undefined) {
    return undefined;
  }
  const pid = Number.parseInt(raw, 10);
  return Number.isInteger(pid) && pid > 0 ? pid : undefined;
}

const DEFAULT_STREAMS = (): readonly ErrorProneStream[] => [process.stdout, process.stderr];

/**
 * 让本进程**不随起它的那个进程一起死**，返回撤销句柄。
 *
 * 撤销必须干净——撤不干净等于把信号与那两条流永久劫持，而下一个装上来的人会串成一条链。
 */
export function outliveParent(
  argv: readonly string[] = [],
  options: OutliveParentOptions = {},
): () => void {
  const notice =
    options.onNotice ??
    ((line: string) => {
      process.stderr.write(`${line}\n`);
    });
  const streams = options.streams ?? DEFAULT_STREAMS();

  const parentPid = parentPidOf(argv);
  if (parentPid !== undefined) {
    notice(`[topos-host] 由 pid=${String(parentPid)} 启动；本进程是后台服务，不随它退出。`);
  }

  const onHangUp = (): void => {
    notice('[topos-host] 收到 SIGHUP：起它的那个会话没了，本进程继续运行。');
  };
  process.on('SIGHUP', onHangUp);

  /*
   * **EPIPE 之外的错误一样接住。**
   *
   * 分类处置在这里买不到任何东西：一条写不出去的输出流，无论原因是对端断了（EPIPE）
   * 还是盘满了（ENOSPC），正确的处置都是"这一次输出丢了，服务照常"。而"只接 EPIPE、
   * 别的重新抛出去"意味着一次 ENOSPC 把后台服务打死——为了写日志而丢掉服务。
   *
   * 丢掉的东西有兜底：排障日志走的是自己的文件描述符（`health/log.ts`），
   * 与这两条管子无关。
   */
  /*
   * **每条流只留一次痕，这一条不是节流，是防死循环。**
   *
   * 缺省的留痕出口就写在 stderr 上，而 stderr 恰好是被保护的那两条流之一。壳死掉之后
   * 往它写一次 → 一个 `'error'` → 处理器再写一次 → 又一个 `'error'`……管道对端已经没了，
   * 这个循环不会自己停。
   *
   * 而且第二次、第三次本来也没有新信息：一条流坏了就是坏了。排障要的那一行有别的
   * 出口——`health/log.ts` 走的是自己的文件描述符，与这两条管子无关。
   */
  const reported = new WeakSet<ErrorProneStream>();
  const onErrorOf =
    (stream: ErrorProneStream) =>
    (error: unknown): void => {
      if (reported.has(stream)) {
        return;
      }
      reported.add(stream);
      notice(`[topos-host] 输出流写不出去（${String(error)}），此后本条流上的输出丢弃，服务继续。`);
    };
  const attached = streams.map((stream) => {
    const handler = onErrorOf(stream);
    stream.on('error', handler);
    return { stream, handler };
  });

  return () => {
    process.off('SIGHUP', onHangUp);
    for (const one of attached) {
      one.stream.off('error', one.handler);
    }
  };
}

/** stdin 的文件描述符。 */
const STDIN_FD = 0;

/**
 * **这个描述符的另一头是不是握在某个进程手里。**
 *
 * 判据落在 `fstat` 上，认两种：管道（`S_IFIFO`）与套接字（`S_IFSOCK`）。它们的共同点
 * 正是这一支要的那件事——**对端是一个进程，他一走内核就送来 EOF**。而
 * `topos daemon start` 那一路上 stdin 的两种真实形态（终端的 TTY、开机自启那一路的
 * `/dev/null`）都是字符设备，重定向进来的文件是普通文件：这三种读到 EOF 只说明
 * "没有更多内容了"，不说明任何人走了。
 *
 * ## 为什么不能只认管道
 *
 * **实测**（本轮踩到的坑，两边都真跑过）：
 *
 * | 谁拉起的                      | fd 0 的类型  |
 * | ----------------------------- | ------------ |
 * | Rust `Stdio::piped()`（产线）  | `S_IFIFO`    |
 * | Node `stdio: 'pipe'`（用例）   | `S_IFSOCK`   |
 * | Rust `Stdio::null()`          | `S_IFCHR`    |
 *
 * Node 在 POSIX 上给子进程开的"管子"是 `socketpair(2)`，不是 `pipe(2)`。只认 `isFIFO`
 * 的话，产线是对的而所有 Node 起进程的用例都判成"不是"——**一条只有真机才走得到的
 * 分叉**，最坏的那种。
 *
 * ## 为什么不问"父进程还在不在"
 *
 * 那是推断，而且要依赖 `isProcessAlive` 自陈的那条局限（pid 会被系统回收），它恰好
 * 在机器重启之后最不准。`fstat` 与 EOF 都是内核给的事实。
 *
 * **问不出来就当不是。** 猜错的那一侧是"当场自杀"——一个后台服务在起来的那一刻
 * 自己没了，且没有任何一处说得出为什么。
 */
export function fdHasPeer(fd: number): boolean {
  try {
    const stat = fstatSync(fd);
    return stat.isFIFO() || stat.isSocket();
  } catch {
    return false;
  }
}

/** 会 emit `'end'` 的输入流。只要这两个方法——用例给假的，进程给真的 stdin。 */
export interface EndingStream {
  on(event: string, listener: () => void): unknown;
  off(event: string, listener: () => void): unknown;
  resume?(): unknown;
}

export interface ParentPipeOptions {
  /** 盯哪根管子。缺省 `process.stdin`。 */
  readonly input?: EndingStream | undefined;
  /** 它的另一头是不是握在某个进程手里。缺省问 {@link fdHasPeer}。注入只为用例。 */
  readonly hasPeer?: (() => boolean) | undefined;
  /** 留痕出口。缺省写 stderr。 */
  readonly onNotice?: ((line: string) => void) | undefined;
}

/** 一根管子上"没人再写进来"的三种说法。任何一种都是同一件事。 */
const CLOSED_EVENTS = ['end', 'close', 'error'] as const;

/**
 * **起我的那个进程把 stdin 的写端关了，本进程收场。**
 *
 * ## 这一支挡的是哪条死法
 *
 * 壳被 `SIGKILL`（用户在活动监视器里强制退出、系统 OOM、崩溃）时，它那条"发一行
 * `shutdown` 再等你退"的关停路径一步都走不到。而写端随进程消失是内核保证的，
 * 于是 stdin 上的 EOF 就是"起我的那个人已经不在了"这句话本身。
 *
 * **它与 {@link outliveParent} 不冲突。** 那一位挡的是 stdout / stderr 上的 EPIPE
 * （写出去没人收），这里认的是 stdin 上的 EOF（没人再写进来）：两个方向、两根管子。
 *
 * ## 只在 stdin 的另一头有人时生效
 *
 * `topos daemon start` 那一路上 stdin 是终端或 `/dev/null`，**读到的是立即 EOF**
 * ——不加这个条件，那条路上的后台服务会在起来的那一刻当场自杀。判法与理由见
 * {@link fdHasPeer}。
 *
 * **残留的口子如实记**：`something | topos daemon start` 这种把管道接到命令行 stdin
 * 上的用法，上游一退本进程就跟着收场。这一条不合意，但它与"壳拉起来的那一路"在
 * `fstat` 眼里长得一模一样，本轮不区分。
 */
export function exitWhenParentPipeCloses(
  onClosed: () => void,
  options: ParentPipeOptions = {},
): () => void {
  const hasPeer = options.hasPeer ?? (() => fdHasPeer(STDIN_FD));
  if (!hasPeer()) {
    // 一个监听器都不装：不是这条路上的进程，这里就不该留下任何痕迹。
    return () => undefined;
  }
  const notice =
    options.onNotice ??
    ((line: string) => {
      process.stderr.write(`${line}\n`);
    });
  const input = options.input ?? (process.stdin as unknown as EndingStream);
  let fired = false;
  const onEnd = (): void => {
    if (fired) {
      return;
    }
    fired = true;
    notice('[topos-host] stdin 的写端已关闭：起本进程的那一个已经不在了。');
    onClosed();
  };
  for (const event of CLOSED_EVENTS) {
    input.on(event, onEnd);
  }
  /*
   * **要它流起来，`'end'` 才会来。** 一条没人读的可读流停在暂停态上，EOF 永远不 emit。
   * 产线上 `watchShutdownLine` 已经挂了 `'data'`（那本身就会让它流起来），但这一支
   * 不该把自己的正确性押在另一个函数的实现细节上。
   */
  input.resume?.();
  return () => {
    for (const event of CLOSED_EVENTS) {
      input.off(event, onEnd);
    }
  };
}
