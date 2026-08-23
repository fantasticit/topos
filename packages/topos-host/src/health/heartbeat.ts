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
 * ## 正常收场要把文件删掉
 *
 * 留着的话，下一次读判成 `exited`（"没收场就没了，而且没有任何东西把它拉起来"），
 * 那是一句假话，且它指向的下一步是排障。删掉之后 `absent` 与 `exited` 才真的分得开。
 */
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { serializeHeartbeat, type HeartbeatRecord, type SupervisionKind } from './record.js';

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
  readonly remove?: ((path: string) => void) | undefined;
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
  /** 停表并删掉心跳文件。可以重复调用。 */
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
 * 缺省落盘：临时文件 + rename。
 *
 * 直接覆写的话，读方有机会读到半截 JSON——那会被判成 `unreadable`，也就是把一次正常
 * 的心跳变成一条"状态未知"的告警。rename 在同一个文件系统上是原子的，这里要的正是
 * 这一条（**不是**互斥；互斥那件事 `DocStore` 做不到，见 design §2.1）。
 */
function writeAtomically(target: string, text: string): void {
  mkdirSync(path.dirname(target), { recursive: true });
  const staging = `${target}.tmp`;
  writeFileSync(staging, text, { encoding: 'utf8', mode: 0o600 });
  renameSync(staging, target);
}

function removeQuietly(target: string): void {
  rmSync(target, { force: true });
  rmSync(`${target}.tmp`, { force: true });
}

export function startHeartbeat(options: HeartbeatOptions): HeartbeatController {
  const beatIntervalMs = options.beatIntervalMs ?? DEFAULT_BEAT_INTERVAL_MS;
  const write = options.write ?? writeAtomically;
  const remove = options.remove ?? removeQuietly;
  const startedEpochMs = options.now();
  const state = { lastScheduledEpochMs: null as number | null, stopped: false };

  const snapshot = (): HeartbeatRecord => ({
    version: 1,
    pid: options.pid,
    startedEpochMs,
    beatEpochMs: options.now(),
    lastScheduledEpochMs: state.lastScheduledEpochMs,
    supervision: options.supervision,
    beatIntervalMs,
    scheduleIntervalMs: options.scheduleIntervalMs,
  });

  const beat = (): void => {
    if (state.stopped) {
      return;
    }
    try {
      write(options.path, serializeHeartbeat(snapshot()));
    } catch (error: unknown) {
      options.onError?.(error);
    }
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
      state.stopped = true;
      stopTimer();
      try {
        remove(options.path);
      } catch (error: unknown) {
        options.onError?.(error);
      }
    },
  };
}
