/**
 * 压缩的锁（tasks 4.1 / 4.2 / 4.3 / 4.5）。
 *
 * 这里守的是一件事：**日志里绝不能出现一个谎称压缩已完成的结束标记**。
 * 因此故障注入打在两个不同的物理位置上，两条用例合起来把写入顺序钉死：
 *
 *  - 掐在结束标记那一次写入 → 摘要在、结束标记不在（顺序写反的实现里摘要不在，红）；
 *  - 掐在摘要那一次写入     → 结束标记一个也不能有（顺序写反的实现里它已经写下了，红）。
 */
import { afterEach, describe, expect, it } from 'vitest';

import {
  COMPACTION_FINISHED_EVENT,
  COMPACTION_STARTED_EVENT,
  COMPACTION_SUMMARY_EVENT,
  compactionFinishedEvent,
  compactionStartedEvent,
  compactionSummaryEvent,
} from '@/events';
import { compactSession } from '@/compact';
import { reapOrphanCompactions, scanCompactionLocks } from '@/lock';
import type { SessionEvent } from '@core/session/types';
import type { StoredRecord } from '@core/store/types';

import {
  contains,
  createFakeModelClient,
  eventTypes,
  failingOn,
  openTempSession,
  recordsOf,
  seedHistory,
  type TempSession,
} from './compaction-support.js';

const LIFECYCLE = 'proc-current';

let session: TempSession | undefined;

afterEach(async () => {
  await session?.cleanup();
  session = undefined;
});

function recorded(events: readonly SessionEvent[]): readonly StoredRecord<SessionEvent>[] {
  return events.map((value, offset) => ({ seq: offset + 1, value }));
}

function baseOptions(current: TempSession) {
  return {
    log: current.log,
    llm: createFakeModelClient(),
    model: 'test-model',
    lifecycleId: LIFECYCLE,
    candidateSeq: 6,
  };
}

describe('压缩锁：写入顺序与可检测的中断', () => {
  it('崩溃在结束标记之前：摘要已落盘，日志里留下未闭合的开始标记', async () => {
    session = await openTempSession('sess-1', failingOn(contains(COMPACTION_FINISHED_EVENT)));
    await seedHistory(session.log);

    await expect(compactSession(baseOptions(session))).rejects.toThrow('模拟写入故障');

    const types = await eventTypes(session.log);
    expect(types.slice(-2)).toEqual([COMPACTION_STARTED_EVENT, COMPACTION_SUMMARY_EVENT]);
    expect(types).not.toContain(COMPACTION_FINISHED_EVENT);

    const open = scanCompactionLocks(await recordsOf(session.log), LIFECYCLE);
    expect(open).toHaveLength(1);
    expect(open[0]?.summaryWritten).toBe(true);
    expect(open[0]?.orphan).toBe(false);
  });

  it('崩溃在写摘要那一刻：日志里一个结束标记也没有——绝不会有谎称完成的标记', async () => {
    session = await openTempSession('sess-1', failingOn(contains(COMPACTION_SUMMARY_EVENT)));
    await seedHistory(session.log);

    await expect(compactSession(baseOptions(session))).rejects.toThrow('模拟写入故障');

    const types = await eventTypes(session.log);
    // 结束标记若在摘要之前写，这一行当场变红——这正是"结束标记最后写入"的判据。
    expect(types).not.toContain(COMPACTION_FINISHED_EVENT);
    expect(types).not.toContain(COMPACTION_SUMMARY_EVENT);
    expect(types.at(-1)).toBe(COMPACTION_STARTED_EVENT);

    const open = scanCompactionLocks(await recordsOf(session.log), LIFECYCLE);
    expect(open).toHaveLength(1);
    expect(open[0]?.summaryWritten).toBe(false);
  });

  it('写入失败之后不再补写任何记录：store 刚证明自己写不了，再写只会得到一条不可信的记录', async () => {
    session = await openTempSession('sess-1', failingOn(contains(COMPACTION_SUMMARY_EVENT)));
    await seedHistory(session.log);

    await expect(compactSession(baseOptions(session))).rejects.toThrow('模拟写入故障');

    const types = await eventTypes(session.log);
    expect(
      types.filter((type) =>
        [COMPACTION_STARTED_EVENT, COMPACTION_SUMMARY_EVENT, COMPACTION_FINISHED_EVENT].includes(
          type as never,
        ),
      ),
    ).toEqual([COMPACTION_STARTED_EVENT]);
  });
});

describe('压缩锁：未闭合的锁拦住新的压缩', () => {
  it('当前生命周期的未闭合锁 → 新的压缩被拒，且一个字都不写', async () => {
    session = await openTempSession();
    await seedHistory(session.log);
    await session.log.append([
      compactionStartedEvent({
        compactionId: 'cmp-1',
        lifecycleId: LIFECYCLE,
        candidateSeq: 6,
        throughSeq: 6,
        instruction: '摘要一下',
      }),
    ]);
    const before = await eventTypes(session.log);

    const result = await compactSession(baseOptions(session));

    expect(result.status).toBe('rejected');
    expect(result).toMatchObject({ code: 'lock.in-flight' });
    expect(await eventTypes(session.log)).toEqual(before);
  });

  it('别的生命周期留下的未闭合锁是孤儿锁：同样拦住压缩，但给出不同的处置码', async () => {
    session = await openTempSession();
    await seedHistory(session.log);
    await session.log.append([
      compactionStartedEvent({
        compactionId: 'cmp-old',
        lifecycleId: 'proc-dead',
        candidateSeq: 5,
        throughSeq: 5,
        instruction: '摘要一下',
      }),
    ]);

    const result = await compactSession(baseOptions(session));

    expect(result).toMatchObject({ status: 'rejected', code: 'lock.orphan' });
  });

  it('闭合过的锁不拦任何东西', () => {
    const open = scanCompactionLocks(
      recorded([
        { type: 'user.message', text: '开始' },
        compactionStartedEvent({
          compactionId: 'cmp-1',
          lifecycleId: LIFECYCLE,
          candidateSeq: 1,
          throughSeq: 1,
          instruction: 'i',
        }),
        compactionSummaryEvent({ text: '摘要', replacesThroughSeq: 1 }),
        compactionFinishedEvent({ compactionId: 'cmp-1', outcome: 'completed' }),
      ]),
      LIFECYCLE,
    );

    expect(open).toEqual([]);
  });
});

describe('压缩锁：孤儿锁的处理', () => {
  it('孤儿锁被处理后可以再次压缩，且处理动作本身留痕', async () => {
    session = await openTempSession();
    await seedHistory(session.log);
    await session.log.append([
      compactionStartedEvent({
        compactionId: 'cmp-old',
        lifecycleId: 'proc-dead',
        candidateSeq: 5,
        throughSeq: 5,
        instruction: '摘要一下',
      }),
    ]);

    const reaped = await reapOrphanCompactions({
      log: session.log,
      lifecycleId: LIFECYCLE,
      reason: '进程 proc-dead 已不在',
    });

    expect(reaped.map((lock) => lock.compactionId)).toEqual(['cmp-old']);
    // 留痕：不是把锁悄悄删掉（日志也删不掉），而是补一条写明"被谁、以什么理由放弃"的结束标记。
    const trace = (await recordsOf(session.log))
      .map((record) => record.value)
      .filter((event) => event.type === 'extension' && event.extType === COMPACTION_FINISHED_EVENT);
    expect(trace).toEqual([
      compactionFinishedEvent({
        compactionId: 'cmp-old',
        outcome: 'abandoned',
        reason: '进程 proc-dead 已不在',
      }),
    ]);

    const result = await compactSession(baseOptions(session));
    expect(result.status).toBe('completed');
  });

  it('回收只碰孤儿锁：当前生命周期的锁可能正在进行中，谁也不许替它宣布结束', async () => {
    session = await openTempSession();
    await session.log.append([
      compactionStartedEvent({
        compactionId: 'cmp-live',
        lifecycleId: LIFECYCLE,
        candidateSeq: 1,
        throughSeq: 1,
        instruction: 'i',
      }),
    ]);

    const reaped = await reapOrphanCompactions({ log: session.log, lifecycleId: LIFECYCLE });

    expect(reaped).toEqual([]);
    expect(await eventTypes(session.log)).toEqual([COMPACTION_STARTED_EVENT]);
  });
});
