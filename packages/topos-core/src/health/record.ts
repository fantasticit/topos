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
 * - `on-demand`——没接自启，由桌面壳按需拉起。**后果是关掉应用之后这个服务就没了**，
 *   而那句后果必须能被上层说出来（说给用户的那一句由消费方翻，core 只交这一格
 *   事实）；静默停摆是无人值守最坏的失败。
 * - `unknown`——**只属于读方**：心跳读不出来时，监管方式同样无从谈起。写方永远不写它。
 */
export type SupervisionKind = 'platform' | 'on-demand' | 'unknown';

/**
 * 写下这份记录的那一刻，进程处在哪一头。
 *
 * - `running`——还在跑。每一拍写的都是它。
 * - `closed`——**已经正常收场**。这一份是收场那一刻写下的终局记录，之后不会再有人写。
 *
 * ## 为什么要有这一格：删文件把一个功能删没了
 *
 * 从前正常收场把心跳文件删掉，靠"文件在不在"区分"没在跑"与"异常退出"。而后台服务
 * 改成跟着应用生死之后，**关窗就是正常收场**——于是「应用未运行期间错过了几次」那一格
 * 的起点（`beatEpochMs`，由 `@topos/plugin-automation` 的 `node/wiring.ts` 里
 * `lastAliveIn()` 取）在最主要的场景上一次都取不到：文件没了，那一格整个缺席，
 * 且沿途一声不响。
 *
 * 留下记录、把区分挪到这一格上，两件事同时成立，且第二件反而更硬：`exited` 从前是
 * **推断**（"文件还在，那大概是没收场"），现在是**事实**（这个进程最后写下的话是
 * "我在运行"，而它已经不在了）。
 *
 * ## 否掉的两个形状
 *
 * - **`closedEpochMs?: number`（可选，有值即已收场）**——它把"最后一次活着"劈成两格：
 *   收场时刻在新格子里，`beatEpochMs` 停在更早的那一拍。而读方只有一个
 *   （`lastAliveIn()` 取 `beatEpochMs`），**且它住在另一个包里**——改它要跨包，
 *   而这一格的写方在这里。两格并存的结局是两个读者各取一格、各说一个时刻。
 *   这里改成：收场那一份把 `beatEpochMs` 写成收场那一刻，一格到底。
 * - **删文件、把终局记录另存一份**——同理，`lastAliveIn()` 读的是这个路径，另存一份
 *   它一个字也看不见。
 *
 * 命名上不叫 `state`：`verdict.ts` 的 `HealthState` 也有一个 `running`，两者不同义
 * （那边的 `running` 是"在跑且健康"，这边只是"还没收场"），同名会让人以为读得出对方。
 */
export type HeartbeatLifecycle = 'running' | 'closed';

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
  /**
   * 这一份是"还在跑"还是"已收场"。**判 `absent` 与 `exited` 的唯一依据。**
   *
   * 必填（旧格式的读法见 {@link parseHeartbeat}）：可选的话，写方漏写一次的后果是一份
   * 正常收场的记录被读成异常退出——正是这一格要根治的那个 bug 换个方式复发，而且照样
   * 一声不响。
   */
  readonly lifecycle: HeartbeatLifecycle;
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
 * 读终局标记。**没有这一格的旧记录读成 `running`——这不是补全，是旧写方的契约。**
 *
 * 旧版正常收场会把心跳文件删掉。所以一份不带这一格的记录还躺在盘上，只可能是它
 * **没收场就没了**——"在运行"正是它最后的状态，与它当初写下来的完全一致。这也是
 * 本文件"记录版本对不上就整份作废、不做兼容猜测"那条规矩不必在这里抬版本号的理由：
 * 这一格不是格式变了，是旧格式把同一件事写在文件的**存在**上，而这份读法把它翻译过来。
 *
 * **没抬版本号的第二个理由：抬了会让降级的用户更糟。** 版本抬到 2 之后，旧壳读新记录
 * 得到 `unreadable`（"状态无法确认"，落在 `unhealthy`）；不抬则得到 `exited`
 * （"已停止运行"，落在 `stopped`）。后者虽然措辞偏了一档，仍然比"不知道"更接近真相，
 * 也不会把一台好好关掉应用的机器报成需要排障。
 *
 * **认得出的取值之外一律作废**（照抄 `readSupervision` 的路子）：一个写着
 * `lifecycle: "suspended"` 的记录是一份本读法看不懂的记录，把它当"在运行"就是猜。
 */
function readLifecycle(value: unknown): HeartbeatLifecycle | undefined {
  if (value === undefined) {
    return 'running';
  }
  return value === 'running' || value === 'closed' ? value : undefined;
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
  const lifecycle = readLifecycle(candidate['lifecycle']);
  const scheduled = candidate['lastScheduledEpochMs'];
  if (
    candidate['version'] !== HEARTBEAT_VERSION ||
    !isFiniteNumber(candidate['pid']) ||
    !isFiniteNumber(candidate['startedEpochMs']) ||
    !isFiniteNumber(candidate['beatEpochMs']) ||
    !isFiniteNumber(candidate['beatIntervalMs']) ||
    !isFiniteNumber(candidate['scheduleIntervalMs']) ||
    supervision === undefined ||
    lifecycle === undefined ||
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
    lifecycle,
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
