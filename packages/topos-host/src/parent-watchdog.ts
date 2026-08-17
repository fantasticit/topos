/**
 * 盯着父进程：它没了，sidecar 自己收场。
 *
 * 壳正常退出时会 `kill_sidecar`；但壳被 `SIGKILL`、被系统杀掉、或自己崩了的时候，
 * 那条路一步都走不到——sidecar 就成了**孤儿**：没有窗口、没人管，却仍然听着端口、
 * 握着会话锁。实测（打包后的 `.app`）：`pkill` 掉壳之后 sidecar 活得好好的，
 * 下一次启动机器上就有两个。
 *
 * 孤儿比"根本没启动"更难查，因为它**看起来一切正常**：它握着的会话锁 pid 是活的，
 * `isHolderAlive` 判不出来（那条判定防的是死持有者），于是新实例接不回那些会话——
 * 用户看到的是「会话 X 不存在」，而那把锁的主人是一个他早就关掉的窗口。
 */

/** 存活性探测。与 `session-lock.ts` 里那份同一条判据，理由也一字不差。 */
function alive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error: unknown) {
    // `EPERM` = 有这个进程，只是不归本用户管，**算活着**。
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * 从命令行读父进程号。
 *
 * **显式开关，不是默认行为**：这个二进制也可能被人从终端直接起来用
 * （`topos-host --home ...`），那时它的父进程就是那个 shell，shell 一退它就
 * 跟着死掉，是个惊喜而不是特性。壳会传这个参数，手工起的不传。
 *
 * 读不出一个正整数就当没给——**不许猜**。非正数在 POSIX 里另有含义
 * （进程组／一切），拿它去探测是危险的。
 */
export function parentPidOf(argv: readonly string[]): number | undefined {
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

export interface WatchParentOptions {
  readonly pid: number;
  /** 探测间隔。缺省两秒——这不是热路径，密探一遍纯属烧电。 */
  readonly intervalMs?: number | undefined;
  readonly onGone: () => void;
}

/**
 * 起一个看门狗，返回停表函数。
 *
 * **`onGone` 只调一次**：收场路径会还锁、会 `process.exit`，调两遍等于把这些
 * 都做两遍。定时器 `unref` 掉——看门狗自己不该成为"进程为什么不退出"的理由。
 */
export function watchParent(options: WatchParentOptions): () => void {
  let fired = false;
  const timer = setInterval(() => {
    if (fired || alive(options.pid)) {
      return;
    }
    fired = true;
    clearInterval(timer);
    options.onGone();
  }, options.intervalMs ?? 2_000);
  timer.unref?.();
  return () => {
    clearInterval(timer);
  };
}
