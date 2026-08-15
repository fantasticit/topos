/**
 * 写冲突：**靠机制，不靠纪律**（tasks 5.4 ~ 5.5 的串行化一侧）。
 *
 * spec 给了两条路——各自独立工作副本，或写入被串行化。这里走串行化，因此要证明的
 * 是四件事：
 *
 *  1. 同一路径同一时刻只有一个持有者：**真的并发**（`Promise.all` 同时抢），
 *     不是"先 A 后 B"的顺序调用假装并发；
 *  2. 临界区不重叠，且最终**不丢任一方的修改**——同一段读改写不加锁时会丢，
 *     加了锁两次修改都在（本文件专门留了一个不加锁的对照例，否则"没丢"可能只是
 *     调度恰好没撞上）；
 *  3. 等不到就被拒（`write-locked`），且**撤回自己的排队**——超时的等待者不能
 *     反过来把后面的人全堵死；
 *  4. 锁可回收：持有者进程死掉后不能永远握着。与 `context/lock.ts` 同一形态——
 *     异生命周期的未释放锁即孤儿，**可判定、可回收、回收留痕**，但**不自动回收**：
 *     自动回收等于第二个进程可以直接偷锁，互斥当场归零。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createLocalDocStore } from '@/store/local/doc-store';
import { createLocalEventStore } from '@/store/local/event-store';
import type { DocStore, EventStore } from '@/store/types';
import { TeamError } from '@/team/types';
import {
  DEFAULT_WRITE_LOCK_STREAM_ID,
  openWriteLocks,
  type WriteLockRecord,
  type WriteLocks,
} from '@/team/write-lock';

const TEAM = 'analysis';
const FILE = 'src/report.md';

const roots: string[] = [];

async function newRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-team-lock-'));
  roots.push(root);
  return root;
}

interface LocksInput {
  readonly store?: EventStore<unknown> | undefined;
  readonly lifecycleId?: string | undefined;
  readonly waitMs?: number | undefined;
}

function openLocks(root: string, input: LocksInput = {}): WriteLocks {
  return openWriteLocks({
    store: input.store ?? createLocalEventStore({ root }),
    team: TEAM,
    lifecycleId: input.lifecycleId ?? 'life-1',
    waitMs: input.waitMs ?? 2_000,
    pollMs: 2,
  });
}

/** 读改写一份真文档：**不加锁时会丢更新**，这正是要被机制挡住的东西。 */
async function appendLine(docs: DocStore, line: string): Promise<void> {
  const before = (await docs.read('report')) ?? '';
  await new Promise((resolve) => setTimeout(resolve, 5)); // 让另一方一定挤进来
  await docs.write('report', `${before}${line}\n`);
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('写锁：同一路径同一时刻只有一个持有者', () => {
  it('两个成员真并发抢同一路径：一个拿到，另一个被拒 write-locked', async () => {
    const root = await newRoot();
    const store = createLocalEventStore({ root });
    const scout = openLocks(root, { store });
    const critic = openLocks(root, { store });

    const results = await Promise.allSettled([
      scout.acquire({ path: FILE, holder: 'scout', waitMs: 0 }),
      critic.acquire({ path: FILE, holder: 'critic', waitMs: 0 }),
    ]);

    const won = results.filter((result) => result.status === 'fulfilled');
    const lost = results.filter((result) => result.status === 'rejected');
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    const failure = (lost[0] as PromiseRejectedResult).reason as TeamError;
    expect(failure).toBeInstanceOf(TeamError);
    expect(failure.code).toBe('write-locked');
  });

  it('持有者释放后，下一个才拿得到', async () => {
    const root = await newRoot();
    const store = createLocalEventStore({ root });
    const locks = openLocks(root, { store });

    const held = await locks.acquire({ path: FILE, holder: 'scout', waitMs: 0 });
    await expect(locks.acquire({ path: FILE, holder: 'critic', waitMs: 0 })).rejects.toThrow(
      TeamError,
    );
    await held.release();

    const next = await locks.acquire({ path: FILE, holder: 'critic', waitMs: 0 });
    expect(next.holder).toBe('critic');
  });

  it('不同路径互不阻塞——锁的粒度是路径，不是整个工作区', async () => {
    const root = await newRoot();
    const store = createLocalEventStore({ root });
    const locks = openLocks(root, { store });

    const both = await Promise.all([
      locks.acquire({ path: 'a.md', holder: 'scout', waitMs: 0 }),
      locks.acquire({ path: 'b.md', holder: 'critic', waitMs: 0 }),
    ]);

    expect(both.map((handle) => handle.holder)).toEqual(['scout', 'critic']);
  });
});

describe('写锁：串行化不丢任一方的修改', () => {
  it('四个成员并发进临界区，任意时刻只有一个在里面，且四次都跑到了', async () => {
    const root = await newRoot();
    const store = createLocalEventStore({ root });
    const locks = openLocks(root, { store });
    let inside = 0;
    let peak = 0;
    const done: string[] = [];

    await Promise.all(
      ['a', 'b', 'c', 'd'].map((who) =>
        locks.withLock({ path: FILE, holder: who }, async () => {
          inside += 1;
          peak = Math.max(peak, inside);
          await new Promise((resolve) => setTimeout(resolve, 5));
          done.push(who);
          inside -= 1;
        }),
      ),
    );

    expect(peak).toBe(1);
    expect(done.sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('并发读改写同一文档：两个成员的修改最终都在', async () => {
    const root = await newRoot();
    const store = createLocalEventStore({ root });
    const docs = createLocalDocStore({ root: path.join(root, 'files') });
    const locks = openLocks(root, { store });

    await Promise.all([
      locks.withLock({ path: FILE, holder: 'scout' }, () => appendLine(docs, 'scout 的结论')),
      locks.withLock({ path: FILE, holder: 'critic' }, () => appendLine(docs, 'critic 的结论')),
    ]);

    const text = (await docs.read('report')) ?? '';
    expect(text).toContain('scout 的结论');
    expect(text).toContain('critic 的结论');
  });

  it('对照：同一段读改写不加锁就会丢掉一方——上一例不是调度撞巧', async () => {
    const root = await newRoot();
    const docs = createLocalDocStore({ root: path.join(root, 'files') });

    await Promise.all([appendLine(docs, 'scout 的结论'), appendLine(docs, 'critic 的结论')]);

    const text = (await docs.read('report')) ?? '';
    expect(text.trim().split('\n')).toHaveLength(1);
  });

  it('临界区抛错也要释放——否则一次失败会把这条路径永久锁死', async () => {
    const root = await newRoot();
    const store = createLocalEventStore({ root });
    const locks = openLocks(root, { store });

    await expect(
      locks.withLock({ path: FILE, holder: 'scout' }, () => Promise.reject(new Error('炸了'))),
    ).rejects.toThrow('炸了');

    const next = await locks.acquire({ path: FILE, holder: 'critic', waitMs: 0 });
    expect(next.holder).toBe('critic');
    expect(await locks.open()).toHaveLength(1);
  });

  it('释放是幂等的——异常路径上没人保证只调一次', async () => {
    const root = await newRoot();
    const store = createLocalEventStore({ root });
    const locks = openLocks(root, { store });

    const held = await locks.acquire({ path: FILE, holder: 'scout', waitMs: 0 });
    await held.release();
    await held.release();

    expect(await locks.open()).toEqual([]);
  });
});

describe('写锁：等待与超时', () => {
  it('愿意等的一方在持有者释放后拿到锁', async () => {
    const root = await newRoot();
    const store = createLocalEventStore({ root });
    const locks = openLocks(root, { store });
    const held = await locks.acquire({ path: FILE, holder: 'scout', waitMs: 0 });

    const waiting = locks.acquire({ path: FILE, holder: 'critic', waitMs: 1_000 });
    setTimeout(() => void held.release(), 10);

    expect((await waiting).holder).toBe('critic');
  });

  it('等不到就被拒，且撤回自己的排队——不能把后面的人堵死', async () => {
    const root = await newRoot();
    const store = createLocalEventStore({ root });
    const locks = openLocks(root, { store });
    const held = await locks.acquire({ path: FILE, holder: 'scout', waitMs: 0 });

    await expect(locks.acquire({ path: FILE, holder: 'critic', waitMs: 20 })).rejects.toMatchObject(
      { code: 'write-locked' },
    );
    // 超时者若把自己的排队记录留在流里，这里就会连锁失败。
    await held.release();

    const next = await locks.acquire({ path: FILE, holder: 'editor', waitMs: 0 });
    expect(next.holder).toBe('editor');
  });
});

describe('写锁：跨进程与孤儿回收', () => {
  it('换一个实例读盘看得到别人握着的锁', async () => {
    const root = await newRoot();
    await openLocks(root).acquire({ path: FILE, holder: 'scout', waitMs: 0 });

    const observer = openLocks(root, { lifecycleId: 'life-2' });
    const open = await observer.open();

    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ path: FILE, holder: 'scout', lifecycleId: 'life-1' });
  });

  it('异生命周期的未释放锁是孤儿：可判定、但不自动回收', async () => {
    const root = await newRoot();
    await openLocks(root, { lifecycleId: 'life-dead' }).acquire({
      path: FILE,
      holder: 'scout',
      waitMs: 0,
    });

    const alive = openLocks(root, { lifecycleId: 'life-2' });
    expect((await alive.open())[0]?.orphan).toBe(true);
    // 悄悄偷锁 = 互斥归零：孤儿仍然挡人，直到有人显式回收它。
    await expect(alive.acquire({ path: FILE, holder: 'critic', waitMs: 20 })).rejects.toMatchObject(
      { code: 'write-locked' },
    );
  });

  it('孤儿回收留痕，回收之后锁才放开', async () => {
    const root = await newRoot();
    await openLocks(root, { lifecycleId: 'life-dead' }).acquire({
      path: FILE,
      holder: 'scout',
      waitMs: 0,
    });

    const alive = openLocks(root, { lifecycleId: 'life-2' });
    const reaped = await alive.reapOrphans('持锁的运行时生命周期已结束');

    expect(reaped.map((lock) => lock.holder)).toEqual(['scout']);
    expect(await alive.open()).toEqual([]);
    const next = await alive.acquire({ path: FILE, holder: 'critic', waitMs: 0 });
    expect(next.holder).toBe('critic');

    // 留痕：回收不是把 acquired 抹掉，而是补一条 abandoned 的结束记录。
    const raw = createLocalEventStore<WriteLockRecord>({ root });
    const records: WriteLockRecord[] = [];
    for await (const entry of raw.read(DEFAULT_WRITE_LOCK_STREAM_ID)) {
      records.push(entry.value);
    }
    expect(records.filter((record) => record.kind === 'acquired')).toHaveLength(2);
    const abandoned = records.find(
      (record) => record.kind === 'released' && record.outcome === 'abandoned',
    );
    expect(abandoned).toMatchObject({ reason: '持锁的运行时生命周期已结束' });
  });

  it('当前生命周期的未闭合锁不得被回收——它可能仍握在一个正在跑的调用手里', async () => {
    const root = await newRoot();
    const store = createLocalEventStore({ root });
    const locks = openLocks(root, { store });
    await locks.acquire({ path: FILE, holder: 'scout', waitMs: 0 });

    expect(await locks.reapOrphans()).toEqual([]);
    expect(await locks.open()).toHaveLength(1);
  });
});
