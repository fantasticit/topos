/**
 * **退位窗口里，旧新两个后台服务不得同时对同一条流 append。**（`topos-automation` §2.4）
 *
 * ## 这条故障长什么样
 *
 * `event-store.ts` 的串行化只在**进程内**的队列上，跨进程零保护（`session-lock.ts` 的
 * 注释自陈"EventStore 层没有任何 fencing"）。于是退位那段窗口里：
 *
 *  - 旧服务已经读过一次 `lastSeq`，在途的 append 还在飞；
 *  - 新服务此刻取锁成功，也读一次 `lastSeq`，两边各自往下算；
 *  - jsonl 里出现**重号行**。
 *
 * 而 `loadStream` 不报错，`readRecords` 把两条同号记录都吐出去——**一条只追加的审计链
 * 就此有两个互相矛盾的版本，而没有任何一处会说。**
 *
 * ## 为什么用两个 `EventStore` 实例
 *
 * 一个实例上的两次 append 会排进同一条进程内队列，那正好绕开了要测的东西。两个实例
 * 各自 `loadStream` 一次、各自算 `lastSeq`——这与两个进程的形态逐字节相同。
 *
 * ## 本用例把"一个后台服务"建模成什么
 *
 * `design §2.2 ④`：**那段窗口里写权归旧服务，新服务在拿到锁之前一个字节都不写。**
 * 所以下面那个 `daemon()` 先走真正的互斥判定（`ToposHost.createSession` → `HeldLocks`
 * → `acquireLock`），拿不到就一个字节都不写。互斥失效时它会照写——那正是变异检验要
 * 看到的那条路。
 *
 * **只在 host 包内自证。** `topos run` 仍是第二个执行者（CLI 是独立组合根、不取会话锁），
 * 这是 design §1 明确认下的账，不是本用例覆盖得到的东西。
 */
import { readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';

import type { EventStore } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import { HostError } from '@/errors.js';
import { ToposHost } from '@/host.js';

import { tempHome } from './support.js';

const SESSION = 's1';
const WORKSPACE = 'w1';

const hosts: ToposHost[] = [];
const dirs: string[] = [];

afterEach(async () => {
  for (const one of hosts.splice(0)) {
    one.dispose();
  }
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

interface Payload {
  readonly by: string;
  readonly n: number;
}

/**
 * 一个"后台服务"：同一个数据根、**不同的 pid**。
 *
 * pid 必须不同才是跨进程的形态——同号会走 `acquireLock` 里那条"同一个 pid 但不是同一次
 * 进程"的分支（它为 pid 回收与旧格式锁而在，不是互斥判定）。
 */
async function daemonOf(home: string, pid: number) {
  const host = new ToposHost({ home, homedir: home, env: {}, pid });
  hosts.push(host);
  return host;
}

/** 这条流在盘上的全部 seq，按文件顺序读出来。**读的是字节，不是 store 的承诺。** */
async function seqsOnDisk(root: string): Promise<readonly number[]> {
  const dir = path.join(root, SESSION);
  const files = (await readdir(dir)).filter((one) => one.endsWith('.jsonl')).sort();
  const seqs: number[] = [];
  for (const file of files) {
    const text = await readFile(path.join(dir, file), 'utf8');
    for (const line of text.split('\n')) {
      if (line.trim() !== '') {
        seqs.push((JSON.parse(line) as { seq: number }).seq);
      }
    }
  }
  return seqs;
}

/**
 * 一个后台服务想往那条流上写一批。
 *
 * **先过互斥，拿不到就一个字节都不写**——这是 design §2.2 ④ 定死的那一条。
 */
async function daemon(
  host: ToposHost,
  store: EventStore<Payload>,
  records: readonly Payload[],
): Promise<'appended' | 'refused'> {
  try {
    await host.createSession(SESSION, WORKSPACE);
  } catch (error: unknown) {
    if (error instanceof HostError && error.code === 'SESSION_LOCKED') {
      return 'refused';
    }
    throw error;
  }
  await store.append(SESSION, records);
  return 'appended';
}

describe('退位窗口', () => {
  it('新服务在旧服务松锁之前一个字节都不写，jsonl 里没有重号', async () => {
    const home = await tempHome();
    dirs.push(home);
    const streams = path.join(home, 'streams');
    const older = await daemonOf(home, process.pid);
    await older.createWorkspace(WORKSPACE, WORKSPACE);
    const newer = await daemonOf(home, process.pid + 1);
    const olderStore = older.process.storage.createEventStore<Payload>(streams);
    const newerStore = newer.process.storage.createEventStore<Payload>(streams);

    expect(await daemon(older, olderStore, [{ by: 'older', n: 1 }])).toBe('appended');

    // 新服务想接管：锁还在旧服务手里，且那个 pid 是活的（就是本测试进程）。
    expect(await daemon(newer, newerStore, [{ by: 'newer', n: 99 }])).toBe('refused');

    // 旧服务把在途的两条写完，再松锁。
    await olderStore.append(SESSION, [
      { by: 'older', n: 2 },
      { by: 'older', n: 3 },
    ]);
    await older.releaseSessionLocks();

    // 现在才轮到新服务。
    expect(await daemon(newer, newerStore, [{ by: 'newer', n: 4 }])).toBe('appended');

    const seqs = await seqsOnDisk(streams);
    expect(seqs).toEqual([1, 2, 3, 4]);
    expect(new Set(seqs).size).toBe(seqs.length);
  });

  it('超时之后不许 `force` 接管——`force` 就是重号', async () => {
    const home = await tempHome();
    dirs.push(home);
    const streams = path.join(home, 'streams');
    const older = await daemonOf(home, process.pid);
    await older.createWorkspace(WORKSPACE, WORKSPACE);
    const newer = await daemonOf(home, process.pid + 1);
    newer.selectWorkspace(WORKSPACE);
    const olderStore = older.process.storage.createEventStore<Payload>(streams);
    const newerStore = newer.process.storage.createEventStore<Payload>(streams);
    await daemon(older, olderStore, [{ by: 'older', n: 1 }]);
    expect(await newerStore.lastSeq(SESSION)).toBe(1);

    /*
     * `session.takeover` 那条路走的就是 `force`，而它**是用户显式点出来的一次决定**
     * （"我知道另一边是我自己"）。退位超时是机器自己的处境，把它接到同一条路上，
     * 得到的就是下面这三行：两边各自往下算，盘上出现重号。
     *
     * 所以 §2 定的是**超时之后拒绝接管并把情况告诉用户**。这条用例把 `force` 的后果
     * 摆出来，是为了让那条裁决有据可依——它不是保守，它是唯一不产生重号的选择。
     */
    await newer.takeoverSession(SESSION);
    await olderStore.append(SESSION, [{ by: 'older', n: 2 }]);
    await newerStore.append(SESSION, [{ by: 'newer', n: 2 }]);

    const seqs = await seqsOnDisk(streams);
    expect(seqs.length).toBeGreaterThan(new Set(seqs).size);
  });
});

/**
 * **这条用例记的是一个还没堵上的口子，不是一条已经成立的保证。**
 *
 * 上面那条用例证明的是：**只要新服务在取到锁之前一个字节都不碰那条流**，退位就不产生
 * 重号。而 design §2.2 ④ 的原话是"新 daemon 在拿到锁之前一个字节都不**写**"——
 * 只管住了写。
 *
 * 下面这条把差额摆出来：`createLocalEventStore` 的流状态是**首次触碰时加载一次、
 * 之后一直缓存**（`entries` 那张 Map，`state: loadStream(...)`）。于是新服务在取锁之前
 * **读**一次（会话列表、历史回放这两条路今天都不取锁），它手里那个 `lastSeq` 就在旧服务
 * 把在途的写完之后过期了——取锁之后它第一次 append 照样写在别人已经用掉的号上。
 *
 * **锁挡得住并发的写者，挡不住一份提前加载好的状态。**
 *
 * 堵它要动的地方都不在 §2 的范围里（core 的事件存储，或宿主给会话开事件存储的那一处），
 * 因此这里先把它钉成一条会说话的用例：**它有一天会红，而那一天正是有人把它修好了。**
 * 修好之后把断言改成"无重号"，并把这段注释删掉。
 */
describe('已知口子：取锁之前读过一次，取锁之后仍然重号', () => {
  it('新服务提前读一次 `lastSeq`，接管后第一次 append 就撞号', async () => {
    const home = await tempHome();
    dirs.push(home);
    const streams = path.join(home, 'streams');
    const older = await daemonOf(home, process.pid);
    await older.createWorkspace(WORKSPACE, WORKSPACE);
    const newer = await daemonOf(home, process.pid + 1);
    const olderStore = older.process.storage.createEventStore<Payload>(streams);
    const newerStore = newer.process.storage.createEventStore<Payload>(streams);

    await daemon(older, olderStore, [{ by: 'older', n: 1 }]);
    // 只读不写——按 §2.2 ④ 的字面，这一步是允许的。
    expect(await newerStore.lastSeq(SESSION)).toBe(1);
    await olderStore.append(SESSION, [{ by: 'older', n: 2 }]);
    await older.releaseSessionLocks();

    expect(await daemon(newer, newerStore, [{ by: 'newer', n: 3 }])).toBe('appended');

    const seqs = await seqsOnDisk(streams);
    expect(seqs).toEqual([1, 2, 2]);
  });
});
