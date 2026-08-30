/**
 * 心跳的**写方**：后台服务每隔一拍把自己的近况落在盘上。
 *
 * ## 一条铁律：拍心跳的定时器与调度主循环没有任何关系
 *
 * 心跳回答"这个进程还转不转得动"，`markScheduled()` 回答"定时任务还推不推得进"。
 * 两者**必须分开**，因为要认的那个形态恰好是它们分叉的时候：模型请求挂着、退避里、
 * 一次运行永远不返回——进程活蹦乱跳，pid 探得到，端口连得上，而没有一条任务在跑。
 * 这就是 `parent-watchdog.ts` 说的"看起来一切正常"换了主语的样子。
 *
 * 把心跳挂到主循环上（"每跑完一轮顺手写一次"）省一条定时器，代价是这两个问题并成
 * 一个：主循环卡住时心跳跟着停，读方只能说"这个进程有问题"，说不出"进程好着呢，是
 * 调度停了"。而这两句话的下一步不一样。
 *
 * 于是：**只有心跳定时器写文件**。`markScheduled()` 只在内存里推进一个时刻，等下一拍
 * 顺带落盘。代价是最多差一拍——一拍的精度对"连着三轮没推进"这条判据毫无影响。
 *
 * ## 正常收场留下一份终局记录，**不删文件**
 *
 * 从前是删掉：留着的话下一次读判成 `exited`（"没收场就没的"），那是一句假话。删掉之后
 * `absent` 与 `exited` 靠"文件在不在"分得开——**代价是那个文件带走的不止一档判定**。
 *
 * 后台服务改成跟着应用生死之后，"关掉应用"就是正常收场的默认路径。于是每关一次窗，
 * 「应用未运行期间错过了几次」那一格的起点（`beatEpochMs`，`@topos/plugin-automation` 的
 * `lastAliveIn()` 取它）就被删一次：下次打开读不到起点，那一格整个缺席，一次都报不出来，
 * 且沿途不报错。一个已经落地的功能在最主要的场景上是死的。
 *
 * 所以收场改成**写最后一份**：`lifecycle: 'closed'`，`beatEpochMs` 记收场那一刻。
 * 两件事同时成立——起点还在，两档仍然分得开，而且判据从"文件在不在"变成了记录自己
 * 写着的那句话（`exited` 从推断变成事实）。形状的取舍与否掉的备选写在
 * `@topos/core` 的 `health/record.ts` 的 `HeartbeatLifecycle` 上。
 *
 * **它不会盖掉下一次运行的心跳**：下一次启动"起来就先写一拍"，那一拍把终局记录换成
 * 新的运行记录。反过来说，"上一次运行到哪"必须在起心跳**之前**读走——`main.ts` 里
 * `captureAutomationDowntime` 排在 `startHeartbeat` 前面那一行，就是这条时序。
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import {
  serializeHeartbeat,
  type HeartbeatLifecycle,
  type HeartbeatRecord,
  type SupervisionKind,
} from '@topos/core/health';

/**
 * 定时器接缝：按 `intervalMs` 反复调 `fn`，返回停表函数。
 *
 * 注入的理由是用例——固定墙钟 sleep 在本仓不算等待，而心跳的全部语义都在"第几拍写了
 * 什么"上，与真实时间无关。缺省实现是 `setInterval` + `unref`：心跳自己不该成为
 * "进程为什么不退出"的理由（与 `parent-watchdog.ts` 同一条规矩）。
 */
export type HeartbeatTimerSeam = (fn: () => void, intervalMs: number) => () => void;

/** 缺省一拍五秒：不是热路径，密到毫秒纯属烧电；稀到分钟又会让故障多藏几分钟。 */
export const DEFAULT_BEAT_INTERVAL_MS = 5_000;

export interface HeartbeatOptions {
  readonly path: string;
  readonly pid: number;
  /** **写方不写 `unknown`**：它是读方在读不出心跳时的那一档。 */
  readonly supervision: Exclude<SupervisionKind, 'unknown'>;
  /** 墙钟。注入，本模块不自己取当前时间。 */
  readonly now: () => number;
  readonly beatIntervalMs?: number | undefined;
  /** 调度主循环的推进间隔，原样写进记录供读方判陈旧（理由见 `record.ts`）。 */
  readonly scheduleIntervalMs: number;
  readonly schedule?: HeartbeatTimerSeam | undefined;
  readonly write?: ((path: string, text: string) => void) | undefined;
  /**
   * 收场时清扫**旧构建**留下的那个固定名中间文件（`<心跳文件>.tmp`）。
   *
   * 心跳记录本身不再删（文件头第二节），但这一份残留仍然得有人带走：它只有旧构建
   * 写得出来，而 `stale-temp.ts` 的清扫按 `<目标>.<uuid>.tmp` 精确匹配（它必须精确，
   * 否则用户自己的 `notes.tmp` 会被顺手删掉），认不出它。收场是这台机器上那一份残留
   * 唯一会被清掉的时机。
   *
   * 参数收的是**心跳文件的路径**，`.tmp` 由实现自己接——调用点因此读得出"扫的是它的
   * 残留"，而不是一个已经拼好、看不出出处的字符串。
   */
  readonly sweepLegacyStaging?: ((path: string) => void) | undefined;
  /**
   * 落盘出岔子时的出口。
   *
   * **不抛给调用方**：调用方是一条定时器回调，抛出去就是一个无人处理的异常，
   * 而 Node 22 对它的反应是把整个进程干掉——为了记一次心跳失败而杀死服务，
   * 恰好是这套东西存在的反面。
   */
  readonly onError?: ((error: unknown) => void) | undefined;
}

export interface HeartbeatController {
  /** 拍一拍并落盘。由定时器调用。**不推进「最后一次成功调度」。** */
  beat(): void;
  /** 调度主循环成功跑完一轮。只推进内存里的时刻，落盘交给下一拍。 */
  markScheduled(): void;
  /** 此刻会写出去的那一份。 */
  snapshot(): HeartbeatRecord;
  /**
   * 停表，并把最后一份记录写成**终局记录**（`lifecycle: 'closed'`）。可以重复调用。
   *
   * **不删心跳文件**——删掉的话，「应用未运行期间错过了几次」那一格就没有起点了
   * （理由见文件头第二节）。
   */
  stop(): void;
}

const defaultSchedule: HeartbeatTimerSeam = (fn, intervalMs) => {
  const timer = setInterval(fn, intervalMs);
  timer.unref?.();
  return () => {
    clearInterval(timer);
  };
};

/**
 * 这一拍的中间文件名。**每次都不一样，不是固定的 `<目标>.tmp`。**
 *
 * ## 固定名换来过一串实测的 ENOENT
 *
 * 用户机器的 `~/.topos/logs/daemon.log` 里连着十三行
 * `心跳落盘失败：ENOENT: rename '.../daemon-health.json.tmp' -> '.../daemon-health.json'`，
 * 紧挨在两行端口相邻的 `{"ready":…}` 后面——**两个后台服务同时在拍心跳**，而它们
 * 用的是同一个固定名：A 写完、B 写完、A rename 走了那个文件，B 的 rename 落在一个
 * 已经不存在的路径上。名字带 uuid 之后这条撞车结构性地没了，两个写者各写各的。
 *
 * **单实例互斥并不能替代这一条。** 那把锁挡的是"参与它的进程"，一个跑着旧构建、
 * 压根不认识那把锁的后台服务照样拍它的心跳（那正是日志里那一幕的成因）。
 *
 * ## 顺带买到的第二样：残留扫得掉了
 *
 * 写到一半被 `SIGKILL` 会留下中间文件。固定名那一份**永远留在盘上**——
 * `stale-temp.ts` 的清扫按 `<目标>.<uuid>.tmp` 精确匹配（它必须精确，否则用户自己的
 * `notes.tmp` 会被顺手删掉），认不出 `daemon-health.json.tmp`。换成同一个形状之后，
 * 下一次启动那一遍清扫就把它带走了。
 *
 * （固定名**不会**挡住下一次写：`writeFileSync` 直接截断覆盖。所以这条改的是撞车与
 * 残留，不是"写不进去"——别把它记成后者。）
 */
export function heartbeatStagingPath(target: string): string {
  return `${target}.${randomUUID()}.tmp`;
}

/**
 * 缺省落盘：临时文件 + rename。
 *
 * 直接覆写的话，读方有机会读到半截 JSON——那会被判成 `unreadable`，也就是把一次正常
 * 的心跳变成一条"状态未知"的告警。rename 在同一个文件系统上是原子的，这里要的正是
 * 这一条（**不是**互斥；互斥那件事 `DocStore` 做不到，见 design §2.1）。
 */
function writeAtomically(target: string, text: string): void {
  mkdirSync(path.dirname(target), { recursive: true });
  const staging = heartbeatStagingPath(target);
  try {
    writeFileSync(staging, text, { encoding: 'utf8', mode: 0o600 });
    renameSync(staging, target);
  } catch (error: unknown) {
    // 这个名字只有本次这一拍认得，收干净它不会碰到任何别人正在写的东西。
    rmSync(staging, { force: true });
    throw error;
  }
}

/*
 * **这不是死代码**：固定名那种中间文件只有旧构建才写得出来，而 `stale-temp.ts` 的
 * 清扫按 uuid 形态精确匹配，认不出它。收场时顺手带走，是这台机器上那一份残留唯一
 * 会被清掉的时机。
 *
 * **它不碰 `target` 本身**——那一份现在是终局记录，删掉就等于把"上一次活着"删掉。
 */
function sweepLegacyStagingQuietly(target: string): void {
  rmSync(`${target}.tmp`, { force: true });
}

export function startHeartbeat(options: HeartbeatOptions): HeartbeatController {
  const beatIntervalMs = options.beatIntervalMs ?? DEFAULT_BEAT_INTERVAL_MS;
  const write = options.write ?? writeAtomically;
  const sweepLegacyStaging = options.sweepLegacyStaging ?? sweepLegacyStagingQuietly;
  const startedEpochMs = options.now();
  const state = { lastScheduledEpochMs: null as number | null, stopped: false };

  const recordAt = (lifecycle: HeartbeatLifecycle): HeartbeatRecord => ({
    version: 1,
    pid: options.pid,
    startedEpochMs,
    beatEpochMs: options.now(),
    lastScheduledEpochMs: state.lastScheduledEpochMs,
    supervision: options.supervision,
    beatIntervalMs,
    scheduleIntervalMs: options.scheduleIntervalMs,
    lifecycle,
  });

  const snapshot = (): HeartbeatRecord => recordAt('running');

  const put = (record: HeartbeatRecord): void => {
    try {
      write(options.path, serializeHeartbeat(record));
    } catch (error: unknown) {
      options.onError?.(error);
    }
  };

  const beat = (): void => {
    if (state.stopped) {
      return;
    }
    put(snapshot());
  };

  // **起来就先写一拍**：不写的话，第一个间隔之内读方看到的是"没有心跳文件"，
  // 也就是"没在跑"——而它明明刚起来。开机自启那一刻正好落在这个窗口里。
  beat();
  const stopTimer =
    options.schedule === undefined
      ? defaultSchedule(beat, beatIntervalMs)
      : options.schedule(beat, beatIntervalMs);

  return {
    beat,
    markScheduled: () => {
      state.lastScheduledEpochMs = options.now();
    },
    snapshot,
    stop: () => {
      if (state.stopped) {
        return;
      }
      /*
       * **先停表再写终局记录。** 反过来的话，停表之前挤进来的一拍会把刚写下的
       * `closed` 覆盖成 `running`——盘上留下的就是一份"它是没收场就没的"的假证词，
       * 而下一次读会照着它报异常退出。
       *
       * `state.stopped` 也在这之前置上：它同时挡住定时器之外的调用者（`beat()` 是
       * 公开方法）。
       */
      state.stopped = true;
      stopTimer();
      put(recordAt('closed'));
      try {
        sweepLegacyStaging(options.path);
      } catch (error: unknown) {
        options.onError?.(error);
      }
    },
  };
}
