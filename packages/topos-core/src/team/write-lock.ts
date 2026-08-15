/**
 * 写冲突的隔离：**以日志记录表达的串行化写锁**。
 *
 * spec 给了两条路——各自独立工作副本，或写入被串行化。这里走串行化（独立副本要求
 * 一套工作副本 + 合并的机制，那是另一个量级的东西，见文件末尾的「没做的事」）。
 *
 * 为什么不是进程内的一把 mutex：进程内的锁随进程消失，而团队成员很可能压根不在同一个
 * 进程里；更要命的是持有者死掉时，进程内的锁连"曾经有人握着它"这件事都不留下。
 * 锁写进只追加的流之后，「未闭合的获取记录」本身就是那次中断的证据，重启后照样读得到。
 *
 * 互斥怎么成立（没有 CAS 也能做到的那部分）：
 *
 *  1. 想拿锁的人先**追加一条获取记录**，拿到存储发的序号；
 *  2. 再读整条流，同一路径上**序号最小的未闭合记录**就是持有者——序号是存储发的全序，
 *     所有读者据此得出同一个结论，不取决于谁先读；
 *  3. 不是自己就继续等（先来先得，等于一条队列），或按 `write-locked` 被拒。
 *
 * **等不到的人必须撤回自己的排队**（补一条结束记录），否则一个超时的等待者会把它
 * 后面的所有人永久堵死——那比冲突本身更糟。
 *
 * 两条不对称的规矩，与 `context/lock.ts` 同一形态，都源自"锁属于谁"：
 *
 *  - **当前生命周期的未闭合锁**拦住新的获取，但**不许被回收**：它可能仍握在一个
 *    正在跑的调用手里，替它宣布结束会让两个人同时写。
 *  - **别的生命周期的未闭合锁**是孤儿，可判定、可显式回收，且**回收动作自己也要
 *    留痕**（补一条 `abandoned` 的结束记录）——悄悄清掉锁等于抹掉事故现场。
 *    孤儿**不自动回收**：自动回收等于第二个进程可以直接偷锁，互斥当场归零。
 *
 * **诚实的边界**：这套机制的强度等于存储发号的强度。`EventStore` 的单写者是**部署
 * 约束**（design §8），本地实现只在**同一个 store 实例内**串行发号；两个进程各开一个
 * 本地 store 写同一条流会产生重号，重号之下"序号最小者持有"就不再唯一。真正的多实例
 * 部署下这把锁需要一个共享的、带原子性的发号来源（见 `rules/backend-multi-instance.md`
 * 的 Redis 唯一事实源），本模块不谎称能保证。
 */
import type { EventStore, StreamId } from '../store/types.js';

import { TeamError, type MemberName, type TeamName } from './types.js';

export const WRITE_LOCK_RECORD_TYPE = 'team.write-lock';

/** 缺省流名。落盘即 `<ws>/teams/<name>/write-locks/events-00000.jsonl`。 */
export const DEFAULT_WRITE_LOCK_STREAM_ID: StreamId = 'write-locks';

/** 缺省等待上限。**有限**：无限等会把一次持有者失联变成整支团队挂起。 */
export const DEFAULT_WAIT_MS = 5_000;
export const DEFAULT_POLL_MS = 20;

/**
 * 锁是怎么闭合的。三种下场分得清清楚楚：正常干完、排队没排上自己撤回、
 * 持有者已经不在了被别人回收——事后追责要答得出是哪一种。
 */
export const WRITE_LOCK_OUTCOMES = ['released', 'withdrawn', 'abandoned'] as const;
export type WriteLockOutcome = (typeof WRITE_LOCK_OUTCOMES)[number];

export interface WriteLockAcquiredRecord {
  readonly type: typeof WRITE_LOCK_RECORD_TYPE;
  readonly kind: 'acquired';
  readonly lockId: string;
  readonly team: TeamName;
  /** 被保护的路径。**不透明的键**，精确匹配，不做前缀/父目录推导（见「没做的事」）。 */
  readonly path: string;
  readonly holder: MemberName;
  /** 持有者所属的运行时生命周期。孤儿判定只看它。 */
  readonly lifecycleId: string;
  readonly at: number;
}

export interface WriteLockReleasedRecord {
  readonly type: typeof WRITE_LOCK_RECORD_TYPE;
  readonly kind: 'released';
  readonly lockId: string;
  readonly team: TeamName;
  readonly outcome: WriteLockOutcome;
  readonly reason?: string | undefined;
  readonly at: number;
}

export type WriteLockRecord = WriteLockAcquiredRecord | WriteLockReleasedRecord;

/** 一把还没闭合的锁。 */
export interface OpenWriteLock {
  readonly lockId: string;
  readonly team: TeamName;
  readonly path: string;
  readonly holder: MemberName;
  readonly lifecycleId: string;
  /** 获取记录所在的序号。**先来先得的判据就是它**。 */
  readonly seq: number;
  readonly at: number;
  /** 持有者不属于当前生命周期——它永远不会自己闭合。 */
  readonly orphan: boolean;
}

export interface WriteLockHandle {
  readonly lockId: string;
  readonly path: string;
  readonly holder: MemberName;
  /** 幂等：清理发生在异常路径上，没人保证只调一次。 */
  release(): Promise<void>;
}

export interface AcquireInput {
  readonly path: string;
  readonly holder: MemberName;
  /** 等待上限（毫秒）。`0` 即不等，抢不到当场按 `write-locked` 被拒。 */
  readonly waitMs?: number | undefined;
}

export interface WriteLocks {
  acquire(input: AcquireInput): Promise<WriteLockHandle>;
  /** 拿锁 → 干活 → 一定释放。**临界区抛错也释放**，否则一次失败会永久锁死这条路径。 */
  withLock<T>(input: AcquireInput, body: () => Promise<T>): Promise<T>;
  /** 全部未闭合的锁，按序号升序。带 `orphan` 标记。 */
  open(): Promise<readonly OpenWriteLock[]>;
  /** 回收孤儿锁，返回被回收的那些。**只回收别的生命周期的**。 */
  reapOrphans(reason?: string): Promise<readonly OpenWriteLock[]>;
}

export interface WriteLockOptions {
  readonly store: EventStore<unknown>;
  readonly team: TeamName;
  /** 当前运行时生命周期标识。孤儿判定的全部依据。 */
  readonly lifecycleId: string;
  readonly streamId?: StreamId | undefined;
  readonly waitMs?: number | undefined;
  readonly pollMs?: number | undefined;
  /** 只用于记录里的 `at`（审计）。**超时判定不用它**，理由见 `deadlineOf`。 */
  readonly now?: (() => number) | undefined;
}

export const DEFAULT_REAP_REASON = '持锁的运行时生命周期已结束，该次写入被判定为未完成并放弃';

let lockCounter = 0;

function newLockId(lifecycleId: string): string {
  lockCounter += 1;
  return `${lifecycleId}-${lockCounter.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function requireText(value: string, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TeamError('write-locked', `写锁的${label}不能为空。`);
  }
  return value;
}

function isLockRecord(value: unknown): value is WriteLockRecord {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { readonly type?: unknown }).type === WRITE_LOCK_RECORD_TYPE
  );
}

/**
 * 超时用**真实时钟**，不用注入的 `now`。
 *
 * 注入的时钟是给审计字段用的，测试里常常把它钉死；钉死的时钟会让"等到超时"这条
 * 出路永远不成立，于是一次等待变成一个永远不返回的 Promise。
 */
function deadlineOf(waitMs: number): number {
  return Date.now() + Math.max(0, waitMs);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** 一套接好的线。抽出来只为让每个动作各自成函数，不改变任何语义。 */
interface Wiring {
  readonly store: EventStore<unknown>;
  readonly team: TeamName;
  readonly lifecycleId: string;
  readonly streamId: StreamId;
  readonly defaultWaitMs: number;
  readonly pollMs: number;
  readonly now: () => number;
}

function toOpenLock(
  record: WriteLockAcquiredRecord,
  seq: number,
  lifecycleId: string,
): OpenWriteLock {
  return {
    lockId: record.lockId,
    team: record.team,
    path: record.path,
    holder: record.holder,
    lifecycleId: record.lifecycleId,
    seq,
    at: record.at,
    orphan: record.lifecycleId !== lifecycleId,
  };
}

async function readOpenLocks(wiring: Wiring): Promise<OpenWriteLock[]> {
  const pending = new Map<string, OpenWriteLock>();
  for await (const stored of wiring.store.read(wiring.streamId)) {
    const record = stored.value;
    if (!isLockRecord(record)) {
      // 这条流是写锁独占的。静默跳过会让一次串流表现为"锁莫名其妙自己开了"。
      throw new TeamError(
        'team-invalid',
        `写锁流 ${wiring.streamId} 第 ${stored.seq} 条不是写锁记录——两条流串了。`,
      );
    }
    if (record.team !== wiring.team) {
      continue;
    }
    if (record.kind === 'acquired') {
      pending.set(record.lockId, toOpenLock(record, stored.seq, wiring.lifecycleId));
    } else {
      pending.delete(record.lockId);
    }
  }
  return [...pending.values()].sort((left, right) => left.seq - right.seq);
}

async function closeLock(
  wiring: Wiring,
  lockId: string,
  outcome: WriteLockOutcome,
  reason?: string,
): Promise<void> {
  await wiring.store.append(wiring.streamId, [
    {
      type: WRITE_LOCK_RECORD_TYPE,
      kind: 'released',
      lockId,
      team: wiring.team,
      outcome,
      ...(reason === undefined ? {} : { reason }),
      at: wiring.now(),
    } satisfies WriteLockReleasedRecord,
  ]);
}

function handleFor(
  wiring: Wiring,
  lockId: string,
  path: string,
  holder: MemberName,
): WriteLockHandle {
  let closed = false;
  return {
    lockId,
    path,
    holder,
    async release(): Promise<void> {
      if (closed) {
        return;
      }
      closed = true;
      await closeLock(wiring, lockId, 'released');
    },
  };
}

function lockedError(path: string, current: OpenWriteLock | undefined): TeamError {
  const orphanHint =
    current?.orphan === true ? '，且持有者已不属于当前运行时生命周期（孤儿锁，需显式回收）' : '';
  return new TeamError(
    'write-locked',
    `路径 ${path} 的写锁被 ${current?.holder ?? '他人'} 持有（${current?.lockId ?? '未知'}）${orphanHint}。`,
  );
}

async function acquireLock(wiring: Wiring, input: AcquireInput): Promise<WriteLockHandle> {
  const path = requireText(input.path, '路径');
  const holder = requireText(input.holder, '持有者');
  const lockId = newLockId(wiring.lifecycleId);
  const deadline = deadlineOf(input.waitMs ?? wiring.defaultWaitMs);

  // **先落记录再看结果**：先看后写会在两次调用之间留下一个谁都不持有的窗口，
  // 而那个窗口正好够两个人同时认定"没人握着"。
  await wiring.store.append(wiring.streamId, [
    {
      type: WRITE_LOCK_RECORD_TYPE,
      kind: 'acquired',
      lockId,
      team: wiring.team,
      path,
      holder,
      lifecycleId: wiring.lifecycleId,
      at: wiring.now(),
    } satisfies WriteLockAcquiredRecord,
  ]);

  for (;;) {
    // 同一路径上序号最小的未闭合记录即持有者：**先来先得**，人人算出同一个答案。
    const current = (await readOpenLocks(wiring)).find((lock) => lock.path === path);
    if (current?.lockId === lockId) {
      return handleFor(wiring, lockId, path, holder);
    }
    if (Date.now() >= deadline) {
      // **撤回自己的排队**：留着它，后面的人会被一个已经放弃的等待者永久堵死。
      await closeLock(wiring, lockId, 'withdrawn', '等待超时');
      throw lockedError(path, current);
    }
    await sleep(wiring.pollMs);
  }
}

export function openWriteLocks(options: WriteLockOptions): WriteLocks {
  const wiring: Wiring = {
    store: options.store,
    team: options.team,
    lifecycleId: options.lifecycleId,
    streamId: options.streamId ?? DEFAULT_WRITE_LOCK_STREAM_ID,
    defaultWaitMs: options.waitMs ?? DEFAULT_WAIT_MS,
    pollMs: Math.max(1, options.pollMs ?? DEFAULT_POLL_MS),
    now: options.now ?? (() => Date.now()),
  };

  return {
    async acquire(input: AcquireInput): Promise<WriteLockHandle> {
      return acquireLock(wiring, input);
    },

    async withLock<T>(input: AcquireInput, body: () => Promise<T>): Promise<T> {
      const held = await acquireLock(wiring, input);
      try {
        return await body();
      } finally {
        await held.release();
      }
    },

    async open(): Promise<readonly OpenWriteLock[]> {
      return readOpenLocks(wiring);
    },

    async reapOrphans(reason: string = DEFAULT_REAP_REASON): Promise<readonly OpenWriteLock[]> {
      const orphans = (await readOpenLocks(wiring)).filter((lock) => lock.orphan);
      for (const lock of orphans) {
        await closeLock(wiring, lock.lockId, 'abandoned', reason);
      }
      return orphans;
    },
  };
}
