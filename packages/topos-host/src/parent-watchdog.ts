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
