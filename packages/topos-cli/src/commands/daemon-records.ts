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
 * ## 为什么不引 `@topos/host` 来复用它的读法
 *
 * 判定的主人确实在那边——`daemon-endpoint.ts` 的五档（missing / malformed / stale /
 * consumed / live）与 `health/verdict.ts` 的三档。但**那两个函数都不在 `@topos/host`
 * 的转出面上**（那个包的 `exports` 只开 `.` 与 `./package.json`，根入口转出的是
 * `startDaemon` / `daemonHeartbeatPath` 那一组），引不到。
 *
 * 而为了引它们把 `@topos/host` 加进本包的 `dependencies`，代价不成比例：那张
 * 运行时白名单是**逐个点名**的，加上去就等于宣布"命令行这个部署里装着桌面宿主"，
 * 而本包的存在意义恰恰是"领域无关、可独立发布"。命令行需要的东西只有三样：
 * **进程号、端口、最近一次心跳的时刻**。
 *
 * ## 于是这份读法刻意比那两份判定**窄**，而不是它们的第三份副本
 *
 * 那两份判定之所以严（版本号只认 2、地址必须是回环、凭据必须是本运行时铸得出的形状），
 * 是因为它们的下一步是**把引导凭据发出去**——照着一份被人动过的记录连过去，凭据当场
 * 落到陌生进程手里。**本文件一个凭据都不读、也不发**（{@link readDaemonProcess} 的
 * 返回结构里就没有那个字段），它问的是一个小得多、也安全得多的问题：
 * "有没有一个进程号可以让我发一次终止信号、以及一个端口号可以摆给用户看"。
 *
 * **已知欠账，如实记**：`daemon.json` 的字段名因此在本仓有第三个读者
 * （另两个是 `@topos/host/src/daemon-endpoint.ts` 与
 * `packages/topos-desktop/src-tauri/src/daemon.rs`）。三份一起漂移的那天没有一处会
 * 报错。真正的出路是把这份记录的格式挪到 `@topos/core`（三边都看得见的那一层），
 * 那是一次跨包改动，不在本次收编的范围里。
 */
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

/** 连接记录的文件名。**与 `@topos/host` 的 `DAEMON_ENDPOINT_FILENAME` 是同一个字面量。** */
export const DAEMON_ENDPOINT_FILENAME = 'daemon.json';

/** 心跳记录的文件名。**与 `@topos/host` 的 `daemonHeartbeatPath` 是同一个字面量。** */
export const DAEMON_HEARTBEAT_FILENAME = 'daemon-health.json';

/** 端口号的合法区间（0 不算——那是"随便给一个"的意思，落到盘上就是没意义的记录）。 */
const PORT_RANGE = { max: 65_535, min: 1 } as const;

export interface DaemonRecordPaths {
  /** `<home>/daemon.json` */
  readonly endpointFile: string;
  /** `<home>/daemon-health.json` */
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
    heartbeatFile: path.join(home, DAEMON_HEARTBEAT_FILENAME),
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
 * 我们那个后台服务早就没了。判据与 `@topos/host` 和壳那边同义——那是 Node 的 API
 * 用法，不是一份可以被抄错的算法。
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
