/**
 * **「这个 pid 还有进程占着吗」——全包唯一的一份判定。**
 *
 * ## 为什么要收编
 *
 * 这十行此前抄了三份：`session-lock.ts`（判锁的持有者还在不在）、`parent-watchdog.ts`
 * （判父进程还在不在）、`health/probe.ts`（判心跳记录里那个 pid 还在不在），前两处
 * 连转出都没有。三份逐字相同的判定是**典型的会漂**，而最容易漂掉的恰好是 `EPERM`
 * 那一支：把它当成"不在"，一把归别的用户所有的**活**锁会被判成死锁并被静默接管，
 * 而那正是这把锁存在的全部理由——两个活着的写者同时写一份只追加日志。
 *
 * daemon 化把这件事的分量又抬了一级：会话锁从"信噪比"变成**跨进程互斥唯一的凭据**
 * （design §3.4），而这条判定是那把锁唯一的判据。
 *
 * ## 判据
 *
 * `signal 0` 只做存在性探测，不投递信号：
 *
 *  - 抛 `ESRCH` —— 没有这个进程；
 *  - 抛 `EPERM` —— **有**这个进程，只是不归本用户管，**算活着**；
 *  - 不抛 —— 活着。
 *
 * **非正数一律当死的**：POSIX 里 `kill(0, …)` 打的是整个进程组、`kill(-1, …)` 打的是
 * 一切，把它们交给 `process.kill` 是危险的；而一份写着 `pid: 0` 的记录本来也只能是
 * 坏数据，让它永久锁死一个会话没有任何道理。
 *
 * ## 一处如实的局限
 *
 * pid 会被系统回收。机器重启之后某个无关进程正好顶着旧号，这里就会误判成"还活着"。
 * 真要根治得记下进程启动时刻，而 Node 拿不到可移植的那个值。相比"持有者死了就永久
 * 锁死"，这个残留风险小得多，且方向是安全的一侧（宁可多挡，不可放两个写者进来）。
 *
 * ## 与 `daemon-endpoint.ts` 里那份**不是**同一条判据，别顺手合并
 *
 * 那一份把 `EPERM` 判成**陈旧**，理由是它问的是另一个问题：「写下这份端点记录的那个
 * 后台服务还是它吗」——pid 归了别的用户，恰恰说明我们那个进程早就不在了。
 * 两条判据方向相反，各自都对；合并会让其中一处无声地反过来。
 */

/** 探一次内核。抽成参数只为一件事：`EPERM` 那一支在用例里造不出来（那要 root）。 */
export type KillProbe = (pid: number) => void;

const nativeProbe: KillProbe = (pid) => {
  process.kill(pid, 0);
};

export function isProcessAlive(pid: number, probe: KillProbe = nativeProbe): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    probe(pid);
    return true;
  } catch (error: unknown) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
