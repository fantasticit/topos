/**
 * 后台服务落在盘上那两份记录的**客户端读法**。
 *
 * ## 这个文件为什么存在，以及它为什么这么窄
 *
 * 一台机器上只有一个后台服务，就是 `@topos/host` 那个（`bin/topos-host.mjs` →
 * `startDaemon()`）。它起来时写 `<home>/daemon.json`（连哪儿、谁写的），每隔一拍写
 * `<home>/daemon-health.json`（还转不转得动）。正常收场带走前一份，后一份留下一条
 * `lifecycle: 'closed'` 的终局记录（见 {@link readLastHeartbeatAt}）。
 * `topos daemon status / stop` 是**它的客户端**，这两份记录是它们唯一的信息来源。
 *
 * ## 心跳那一半：判定的主人在 `@topos/core`，本文件**装一次探针**，不另写一份
 *
 * 「后台服务此刻跑没跑、健不健康」这个判定住在 `@topos/core/health`：记录格式
 * （`daemonHeartbeatPath` / `parseHeartbeat`）、三档判定（`evaluateHealth`）与读方
 * （`readHealth`）。桌面宿主装一次，命令行在 {@link readDaemonHealth} 装一次——
 * **两个组合根共用同一份判据，各自只接自己那条 pid 探测**。
 *
 * 这一步兑现的是本文件从前记在这里的那条欠账（"真正的出路是把这份记录的格式挪到
 * `@topos/core`——三边都看得见的那一层"）。不走这条的话，命令行只有两条路：说一句
 * 与实际无关的话，或者长出第二份判定——`topos-automation` design §2.5 点名的招牌病
 * （"两套互不知情、契约只有一侧"）。论证见 `topos-plugin-automation` design §4。
 *
 * ## 连接记录那一半仍然刻意**窄**，而且必须保持窄
 *
 * `daemon-endpoint.ts` 那份判定之所以严（版本号只认 2、地址必须是回环、凭据必须是
 * 本运行时铸得出的形状），是因为它的下一步是**把引导凭据发出去**——照着一份被人动过
 * 的记录连过去，凭据当场落到陌生进程手里。**本文件一个凭据都不读、也不发**
 * （{@link readDaemonProcess} 的返回结构里就没有那个字段），它问的是一个小得多、
 * 也安全得多的问题："有没有一个进程号可以让我发一次终止信号、以及一个端口号可以
 * 摆给用户看"。
 *
 * 为了严的那一份把 `@topos/host` 加进本包的 `dependencies` 同样不成立：那张运行时
 * 白名单是**逐个点名**的，加上去就等于宣布"命令行这个部署里装着桌面宿主"，
 * 而本包的存在意义恰恰是"领域无关、可独立发布"。
 */
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import { daemonHeartbeatPath, readHealth, type HealthVerdict } from '@topos/core/health';

/**
 * 连接记录的文件名。**与 `@topos/host` 的 `DAEMON_ENDPOINT_FILENAME` 是同一个字面量。**
 *
 * **心跳那一份不再有对应的常量**：路径由 `@topos/core/health` 的 `daemonHeartbeatPath`
 * 算出来，写方读方同一个函数。这个字面量还在，是因为端点记录的格式尚未下沉——
 * 它在本仓有三个读者（本文件、`@topos/host/src/daemon-endpoint.ts`、
 * `packages/topos-desktop/src-tauri/src/daemon.rs`），逐条记在 {@link readDaemonProcess} 上。
 */
export const DAEMON_ENDPOINT_FILENAME = 'daemon.json';

/** 端口号的合法区间（0 不算——那是"随便给一个"的意思，落到盘上就是没意义的记录）。 */
const PORT_RANGE = { max: 65_535, min: 1 } as const;

export interface DaemonRecordPaths {
  /** `<home>/daemon.json` */
  readonly endpointFile: string;
  /** `<home>/daemon-health.json`——落点由 `@topos/core/health` 给，不在这里拼。 */
  readonly heartbeatFile: string;
}

/**
 * 这个数据根下那两份记录的绝对路径。
 *
 * **两份都在数据根的根上**，与 `home.json` / `config.json` 并列，不在子目录里。
 * 这不是随手挑的：`@topos/core` 那份受保护清单的文件分支只在路径恰好一段时才查，
 * 挪深一层，挡写与挡读两份保护里就只剩一份表达得出来。
 */
export function daemonRecordPathsOf(home: string): DaemonRecordPaths {
  return {
    endpointFile: path.join(home, DAEMON_ENDPOINT_FILENAME),
    heartbeatFile: daemonHeartbeatPath(home),
  };
}

export interface DaemonProcessFacts {
  /** 写下这份记录的那个进程。`stop` 把终止信号发给它。 */
  readonly pid: number;
  /** 控制面绑的端口。**只摆给用户看**——本包不往那儿发任何请求。 */
  readonly port: number;
}

/**
 * 读连接记录里的进程号与端口。**只取这两个字段**，其余一概不看。
 *
 * 读不到、读不动、不是 JSON、那两个字段不成形——**一律返回 `null`**，因为调用方
 * 对这四种情形的处置完全一样：这份记录用不了，当作没有。分开来只会多几条谁都不会
 * 走的分支，而每一条都是一次与另外两份判定漂移的机会。
 *
 * **它不判"这份记录还作不作数"**：写它的进程还在不在由 {@link processAlive} 单独
 * 回答，因为那件事在 `start`（要不要拉第二个）与 `status`（在不在跑）里的下一步不同。
 *
 * **已知欠账，如实记**：`daemon.json` 的字段名因此在本仓有第三个读者
 * （另两个是 `@topos/host/src/daemon-endpoint.ts` 与
 * `packages/topos-desktop/src-tauri/src/daemon.rs`）。三份一起漂移的那天没有一处会
 * 报错。出路与心跳那一份走过的是同一条——把这份记录的格式挪到 `@topos/core`，
 * 三边都看得见的那一层；心跳那一半已经走完（见文件头），端点这一半还没有，
 * 因为它牵着引导凭据的兑换语义与壳里那份 Rust 读法。
 */
export async function readDaemonProcess(
  paths: DaemonRecordPaths,
): Promise<DaemonProcessFacts | null> {
  const parsed = await readJsonOrNull(paths.endpointFile);
  if (parsed === null) {
    return null;
  }
  const { pid, port } = parsed;
  const wellFormed =
    Number.isInteger(pid) &&
    (pid as number) > 0 &&
    Number.isInteger(port) &&
    (port as number) >= PORT_RANGE.min &&
    (port as number) <= PORT_RANGE.max;
  // 引导凭据**不进这个结构**，也不在这里读——理由见文件头。
  return wellFormed ? { pid: pid as number, port: port as number } : null;
}

/**
 * 最近一次心跳的墙钟。
 *
 * **判据取心跳文件的修改时间，不解析它的字段。** 写方每一拍都把整份记录原子替换
 * 一次（`health/heartbeat.ts` 的 `writeFileSync` + `renameSync`），于是"最近一次
 * 心跳"这个事实就在 mtime 上，一个字段名都不必知道——而字段名一旦抄过来，本包就
 * 跟着那份格式一起漂移，且漂移的那天没有一处会报错。
 *
 * 文件不在就是 `null`。**从前"不在"等于"它没在跑"，现在不是了**：正常收场不再删
 * 那份文件，而是留下一份 `lifecycle: 'closed'` 的终局记录（`health/heartbeat.ts`），
 * 于是"不在"只剩"第一次运行"与"数据根被清过"两种。
 *
 * **这一行的语义因此更准了，而它一个字都不用改**：mtime 仍然是"最近一次写"，只不过
 * 正常收场之后那一次写就是收场本身。`status` 从此在关掉应用之后答得出"最近一次心跳"
 * 而不是"未知"——**是否在运行那一行不受影响**，它来自 `daemon.json` 与进程探测，
 * 与本函数无关。
 */
export async function readLastHeartbeatAt(paths: DaemonRecordPaths): Promise<number | null> {
  try {
    return (await stat(paths.heartbeatFile)).mtimeMs;
  } catch {
    return null;
  }
}

/**
 * 这个进程号现在有进程占着吗。
 *
 * `kill(pid, 0)` 不发信号，只问内核这个号在不在、以及我够不够格给它发信号。
 * **一个字都不抛才算活着**：`EPERM`（在，但是别人的进程）说明这个号已经归了别人，
 * 我们那个后台服务早就没了。
 *
 * **它与 `@topos/host` 的 `process-alive.ts` 在 `EPERM` 上方向相反，而这是有意的。**
 * 那一份问的是"这个 pid 上还有进程吗"（锁的持有者还在不在），因此 `EPERM` 算活着；
 * 本文件问的是"写下这份记录的还是它吗"，与宿主 `daemon-endpoint.ts` 同向——归了
 * 别的用户，恰恰说明我们那个后台服务早就不在了。两条判据各自都对，合并会让其中
 * 一处无声地反过来。{@link readDaemonHealth} 把本文件这一条明写着交给 core 的判定，
 * 正是因为 core 刻意不自带缺省：挑一条就是替调用方选边。
 *
 * 这个方向在健康判定里也是**安全的那一侧**：错的时候把一个陌生进程占着的号报成
 * "后台服务已停止运行"，而不是报成"运行正常"——后者在无人值守场景里是最贵的那种错。
 *
 * **它挡不住进程号复用**：进程死后号被系统绕回来分配给另一个进程时会误判为"活着"。
 * 挡得住的是主要形态（`SIGKILL`、掉电、崩溃之后残留的记录）。如实记在这里，
 * 不假装判定是完备的。
 */
export function processAlive(
  pid: number,
  // 包一层而不是直接把 `process.kill` 传进来：那是 `process` 上的方法，摘下来调用
  // 在别的 Node 版本上不保证还认得出自己的宿主对象。
  kill: (pid: number, signal: number) => void = (one, signal) => process.kill(one, signal),
): boolean {
  try {
    kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export interface DaemonHealthOptions {
  /** 当下的墙钟。注入，用例不该依赖真实时间。 */
  readonly nowEpochMs?: number | undefined;
  /** 进程存活探测。注入同上；缺省是 {@link processAlive}。 */
  readonly alive?: ((pid: number) => boolean) | undefined;
}

/**
 * **命令行这一侧的健康探针。**
 *
 * 读一次 `<home>/daemon-health.json`、探一次进程号，得出后台服务此刻的处境
 * （没在跑 / 在跑 / 在跑但不健康，外加一句可以直接摆给用户看的理由）。
 *
 * ## 为什么这一条必须存在
 *
 * 探针是**每个组合根各装一次**的东西——它不是一个可以从别处继承来的全局事实。
 * 桌面宿主在 `main.ts` 里装了一个，而命令行是另一个进程：不在这里装，
 * `topos daemon status` 就只答得出"有没有一个活着的进程号"，答不出"定时任务到点会不会
 * 真的执行"。而这两件事恰好会分叉——那正是要认的那个形态：进程活蹦乱跳、端口连得上，
 * 调度却早就不推进了（`@topos/core/health` 的 `schedule-stale`）。
 *
 * ## 判据一个字都不自己写
 *
 * 记录格式、三档判定、读盘那一层全在 `@topos/core/health`，与桌面宿主用的是同一份。
 * 这里只接两样本进程自己的东西：**墙钟**与**pid 探测**（后者两个组合根的选择不同，
 * 理由见 {@link processAlive}）。判据若在这里再写一遍，两个宿主迟早对同一台机器
 * 给出两个答案，而没有任何一处会报错。
 *
 * **同步的，不返回 Promise**：它读的是一个几百字节的小文件，而调用点
 * （`topos daemon status`）本来就在等着把结论打出来。异步化只会让"读盘那一刻"与
 * "判定那一刻"之间多出一段窗口，而这两个时刻正是判定的两个输入之一。
 */
export function readDaemonHealth(
  paths: DaemonRecordPaths,
  options: DaemonHealthOptions = {},
): HealthVerdict {
  return readHealth({
    path: paths.heartbeatFile,
    nowEpochMs: options.nowEpochMs ?? Date.now(),
    isProcessAlive: options.alive ?? processAlive,
  });
}

async function readJsonOrNull(file: string): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = JSON.parse(await readFile(file, 'utf8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
