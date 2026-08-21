/**
 * 压缩的锁：以**日志记录**表达的互斥与中断检测。
 *
 * 为什么不是进程内的一把 mutex：进程内的锁随进程消失，而压缩恰恰是那种「做到一半
 * 死掉会留下半成品」的操作——日志里躺着一条摘要，却没人知道它有没有生效、要不要
 * 重来。锁写进日志之后，"未闭合的开始标记"本身就是那次中断的证据，重启后照样读得到。
 *
 * 两条不对称的规矩，都源自"锁属于谁"：
 *
 *  - **当前生命周期的未闭合锁** = 压缩正在进行（或刚在本进程内写失败）。它拦住新的
 *    压缩，但**不许被回收**：那把锁可能仍握在一个正在跑的调用手里，替它宣布结束会
 *    让两次压缩同时写摘要。
 *  - **别的生命周期的未闭合锁** = 孤儿。持锁的进程已经不在，没人会来闭合它，因此它
 *    必须能被显式回收——但回收动作**自己也要留痕**（补一条 `abandoned` 的结束标记），
 *    悄悄清掉锁等于抹掉事故现场。
 *
 * 本模块只读日志、只追加记账事件，**不产生任何模型可见内容**。
 */
import type { SessionEvent, SessionLog, StoredRecord } from '@topos/core';

/**
 * 开始标记那一支。**从 `SessionEvent` 里按字面量收窄取出来**，而不是让 core 的主入口
 * 多转出一个类型名——`CompactionStartedEvent` 是冻结词汇表的一部分，本来就在那个联合里，
 * 为了少写一行 `Extract` 去撑大 core 的公开导出面，与本次改造的判据正好相反。
 */
type CompactionStartedEvent = Extract<SessionEvent, { readonly type: 'compaction.started' }>;

/** 一把还没闭合的锁。 */
export interface OpenCompaction {
  readonly compactionId: string;
  readonly lifecycleId: string;
  /** 开始标记所在的序号。 */
  readonly startedSeq: number;
  /** 那次压缩打算遮蔽到哪。 */
  readonly throughSeq: number;
  /**
   * 摘要是否已经落盘。它区分两种中断：
   * 崩在写摘要之前（什么都没变），崩在写摘要之后（遮蔽其实已经生效了）。
   */
  readonly summaryWritten: boolean;
  /** 持锁者不属于当前生命周期——它永远不会自己闭合。 */
  readonly orphan: boolean;
}

interface Pending {
  readonly event: CompactionStartedEvent;
  readonly startedSeq: number;
  summaryWritten: boolean;
}

/**
 * 扫出全部未闭合的锁，按开始序号升序。
 *
 * 纯函数，只吃已落盘的记录——与投影同一条规矩：进程重启后重新读盘，结论逐条相同。
 */
export function scanCompactionLocks(
  records: readonly StoredRecord<SessionEvent>[],
  lifecycleId: string,
): readonly OpenCompaction[] {
  const pending = new Map<string, Pending>();
  for (const record of records) {
    const event = record.value;
    if (event.type === 'compaction.started') {
      pending.set(event.compactionId, { event, startedSeq: record.seq, summaryWritten: false });
    } else if (event.type === 'compaction.finished') {
      pending.delete(event.compactionId);
    } else if (event.type === 'compaction.summary') {
      // 摘要事件不带压缩标识（它是**模型可见**事件，多一个只有记账才用得上的字段
      // 就等于让模型历史替记账背书）。同一时刻至多一把锁，因此按"开始标记之后出现的
      // 摘要"归属即可。
      for (const item of pending.values()) {
        if (record.seq > item.startedSeq) {
          item.summaryWritten = true;
        }
      }
    }
  }

  return [...pending.values()].map((item) => ({
    compactionId: item.event.compactionId,
    lifecycleId: item.event.lifecycleId,
    startedSeq: item.startedSeq,
    throughSeq: item.event.throughSeq,
    summaryWritten: item.summaryWritten,
    orphan: item.event.lifecycleId !== lifecycleId,
  }));
}

export interface ReapOrphansInput {
  readonly log: SessionLog;
  /** 当前生命周期标识。只有**不属于**它的锁才会被回收。 */
  readonly lifecycleId: string;
  /** 写进结束标记的处置原因。 */
  readonly reason?: string;
}

export const DEFAULT_REAP_REASON = '持锁的运行时生命周期已结束，该次压缩被判定为未完成并放弃';

/**
 * 回收孤儿锁：给每把孤儿锁补一条 `abandoned` 的结束标记，返回被回收的锁。
 *
 * **不做任何补救性的重压缩**：那次压缩当时发生了什么本模块无从得知（摘要可能已经
 * 落盘并生效），把判断交给调用方；这里只负责把"这把锁没有主了"这件事落成事实。
 */
export async function reapOrphanCompactions(
  input: ReapOrphansInput,
): Promise<readonly OpenCompaction[]> {
  const orphans = scanCompactionLocks(await input.log.records(), input.lifecycleId).filter(
    (lock) => lock.orphan,
  );
  if (orphans.length === 0) {
    return [];
  }
  const reason = input.reason ?? DEFAULT_REAP_REASON;
  await input.log.append(
    orphans.map((lock) => ({
      type: 'compaction.finished' as const,
      compactionId: lock.compactionId,
      outcome: 'abandoned' as const,
      reason,
    })),
  );
  return orphans;
}
