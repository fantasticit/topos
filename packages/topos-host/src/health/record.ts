import path from 'node:path';

/**
 * 心跳记录：**后台服务写在盘上的那一份自述**，以及它的编解码。
 *
 * 这份记录是 daemon 化之后唯一还答得出「它是不是好好的」的东西。壳不再 spawn 它、
 * 也就不再有"子进程退出"这个信号；`parent-watchdog.ts` 描述的孤儿形态换个主语就是
 * **一个卡死但活着的后台服务**——pid 探得到、端口占着、什么都不动。pid 活着这件事
 * 在这里一个字的分量都没有，判据落在这份记录的两个时刻上。
 *
 * ## 为什么两个间隔也写进记录
 *
 * 读这份文件的人（`topos daemon status`、桌面端的探针）与写它的人**可能不是同一个
 * 版本**：升级过程中新壳读旧 daemon 的心跳是常态。把"多久一拍""调度多久推进一次"
 * 写在记录里，读方就不必自己存一份常量——两份常量各自演进的结果是读方把一个健康的
 * 服务判成陈旧，或者反过来，而两种错都不会有任何一处报出来。
 *
 * ## 为什么 `lastScheduledEpochMs` 可以是 `null`
 *
 * 刚起来的进程还没跑完过一轮调度。它与"跑过、但很久没跑成了"是**两件事**，不能
 * 拿启动时刻冒充上一次成功——冒充之后，一个从来没成功过的服务在第一个窗口内看着
 * 完全健康。判定那一侧对这两种情形的处置写在 `verdict.ts`。
 */

/**
 * 谁负责在它退出之后把它拉起来。
 *
 * - `platform`——自启注册那条路（launchd `KeepAlive` / systemd `Restart=` /
 *   schtasks）。**退避与"活够久才算成功"由平台机制表达**，本进程不自己再写一个
 *   重启循环：那正是壳侧 `supervise` 被退役的理由，重写一份只会得到两个互相打架的
 *   重启器。
 * - `on-demand`——没接自启，由桌面壳按需拉起。**后果是关掉应用之后定时任务不再执行**，
 *   这句话必须能被界面说出来；静默不跑是无人值守最坏的失败。
 * - `unknown`——**只属于读方**：心跳读不出来时，监管方式同样无从谈起。写方永远不写它。
 */
export type SupervisionKind = 'platform' | 'on-demand' | 'unknown';

/** 心跳记录。字段全必填——半份心跳比没有心跳更坏（解析那一侧照这条办）。 */
export interface HeartbeatRecord {
  /** 记录版本。对不上就整份作废，不做兼容猜测。 */
  readonly version: 1;
  readonly pid: number;
  /** 进程起来的墙钟。`lastScheduledEpochMs` 为 `null` 时，它就是陈旧判定的基线。 */
  readonly startedEpochMs: number;
  /**
   * 这一拍的墙钟。
   *
   * **由一条独立定时器写，不经调度主循环**——它回答的是"这个进程还转不转得动"，
   * 一旦让它挂在主循环上，主循环卡住时它跟着停，两个问题就并成了一个，
   * "卡死但活着"这个形态当场不可见。
   */
  readonly beatEpochMs: number;
  /** 最后一次**成功调度**的墙钟；从未成功过为 `null`。 */
  readonly lastScheduledEpochMs: number | null;
  /** 写这份记录的进程认为谁负责重启自己。写方不写 `unknown`。 */
  readonly supervision: SupervisionKind;
  /** 心跳间隔（毫秒）。 */
  readonly beatIntervalMs: number;
  /** 调度主循环的推进间隔（毫秒）。 */
  readonly scheduleIntervalMs: number;
}

const HEARTBEAT_VERSION = 1;

/**
 * 从命令行读监管方式。
 *
 * **显式开关，不是嗅探**：写 launchd plist / systemd unit 的是壳（`HOME_ESCAPE_SEGMENTS`
 * 明文禁止任何 Node 路径去写那三个目录），而写那份文件的同一只手顺带写上这一位。
 * 于是"平台机制真的接上了"与"命令行上有这一位"由构造保证是同一件事，不必去猜
 * `XPC_SERVICE_NAME` / `INVOCATION_ID` 这类各平台各版本都不一样的环境变量——猜错的方向
 * 恰好是最贵的那个方向（以为有人管着，其实没有）。
 *
 * 形状照抄 `parent-watchdog.ts` 的 `parentPidOf`：认不出就当没给，**不猜**。
 */
export function supervisionFromArgv(argv: readonly string[]): SupervisionKind {
  return argv.includes('--supervised') ? 'platform' : 'on-demand';
}

export function serializeHeartbeat(record: HeartbeatRecord): string {
  return `${JSON.stringify(record)}\n`;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function readSupervision(value: unknown): SupervisionKind | undefined {
  return value === 'platform' || value === 'on-demand' ? value : undefined;
}

/**
 * 把一份心跳读回来。**读不回来一律 `undefined`**。
 *
 * 不做任何字段补全：缺一个字段就整份作废。补全出来的那一份会让判定基于一个从没被
 * 写下来的时刻，而那个时刻十有八九是"现在"——也就是把一个陈旧的心跳补成新鲜的。
 */
export function parseHeartbeat(text: string): HeartbeatRecord | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (raw === null || typeof raw !== 'object') {
    return undefined;
  }
  const candidate = raw as Record<string, unknown>;
  const supervision = readSupervision(candidate['supervision']);
  const scheduled = candidate['lastScheduledEpochMs'];
  if (
    candidate['version'] !== HEARTBEAT_VERSION ||
    !isFiniteNumber(candidate['pid']) ||
    !isFiniteNumber(candidate['startedEpochMs']) ||
    !isFiniteNumber(candidate['beatEpochMs']) ||
    !isFiniteNumber(candidate['beatIntervalMs']) ||
    !isFiniteNumber(candidate['scheduleIntervalMs']) ||
    supervision === undefined ||
    !(scheduled === null || isFiniteNumber(scheduled))
  ) {
    return undefined;
  }
  return {
    version: HEARTBEAT_VERSION,
    pid: candidate['pid'],
    startedEpochMs: candidate['startedEpochMs'],
    beatEpochMs: candidate['beatEpochMs'],
    lastScheduledEpochMs: scheduled,
    supervision,
    beatIntervalMs: candidate['beatIntervalMs'],
    scheduleIntervalMs: candidate['scheduleIntervalMs'],
  };
}

/**
 * 心跳文件的落点。与端点记录（`daemon.json`）并列在数据根的根上，因为**读它的人不是
 * 本进程**：`topos daemon status` 与桌面端的探针都得在只知道数据根的前提下找到它。
 *
 * **已知欠账**：它不在 `CRITICAL_DIRS` / `CRITICAL_FILES` 上，也就是说模型改得动它
 * （与 `capabilities/disabled.json`、`locks/sessions/*.json` 同一个既有口子）。
 * 改掉它换不到权限，但换得到一句假的状态——"后台服务运行正常"。堵它要动
 * `@topos/core` 的那两份清单，不在本块范围里。
 */
export function daemonHeartbeatPath(home: string): string {
  return path.join(home, 'daemon-health.json');
}
