/**
 * **交还锁只许交还自己那把。**
 *
 * 强制接管（`session.takeover`）把锁文件上的持有者从 A 改成 B，但**不通知 A**：
 * A 的 `heldLocks` 名册里那一条还在，A 此后也不会再看一眼锁文件。于是 A 一收场，
 * `releaseSessionLocks` 就照着自己的名册把 **B 的锁** 删了。
 *
 * 后果不是"提示不准"。锁没了之后，第三个进程 C 打开同一个会话时 `existing === null`，
 * 静默取锁、不报 `SESSION_LOCKED`、stderr 一行痕都不留——**两个活着的写者同时写一份
 * 只追加日志，而这一次连用户点头都没有**。core 的 `appendLocked` 是按各自进程的内存里
 * 的 `lastSeq` 递增的，两个写者的结果是同一个 seq 被写两遍。EventStore 层没有任何
 * fencing，这把锁是唯一的防线。
 *
 * 判据落在**锁文件上**：谁的名字写在上面，以及它还在不在。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { acquireLock, readLock, releaseLock } from '@/session-lock.js';

const dirs: string[] = [];
const hosts: ToposHost[] = [];

afterEach(async () => {
  await Promise.all(hosts.splice(0).map((one) => one.dispose()));
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-lockown-'));
  dirs.push(made);
  return made;
}

/** 共用一个 home 的两个宿主——这正是"两个 Topos 窗口"的形状。 */
async function twoHosts(): Promise<{ a: ToposHost; b: ToposHost }> {
  const home = await tempHome();
  const a = new ToposHost({ home, homedir: home, env: {}, pid: 4321 });
  const b = new ToposHost({ home, homedir: home, env: {}, pid: 8765 });
  hosts.push(a, b);
  await a.createWorkspace('w1', 'w1');
  a.selectWorkspace('w1');
  b.selectWorkspace('w1');
  return { a, b };
}

describe('被抢走之后', () => {
  it('原持有者收场时不许删掉别人那把锁', async () => {
    const { a, b } = await twoHosts();
    const session = await a.createSession(undefined, 'w1');
    await b.takeoverSession(session.sessionId);

    await a.releaseSessionLocks();

    // 锁还在，且还归 B——A 收场只该带走 A 自己那把。
    expect((await readLock(a.process.docs, session.sessionId))?.pid).toBe(b.pid);
  });

  it('归档同一条会话也不许顺手删掉别人那把', async () => {
    const { a, b } = await twoHosts();
    const session = await a.createSession(undefined, 'w1');
    await b.takeoverSession(session.sessionId);

    await a.archiveSession(session.sessionId);

    expect((await readLock(a.process.docs, session.sessionId))?.pid).toBe(b.pid);
  });

  it('没被抢走时照常交还——上一条不是因为释放压根不工作', async () => {
    const { a } = await twoHosts();
    const session = await a.createSession(undefined, 'w1');

    await a.releaseSessionLocks();

    expect(await readLock(a.process.docs, session.sessionId)).toBeNull();
  });
});

/**
 * pid 会被系统回收，所以"谁持有"不能只看 pid：机器重启之后某个无关进程顶着旧号，
 * 它一收场就会把这把锁当自己的删掉。锁记录里因此带一个每次进程启动都不同的
 * `holder`（`ToposHost.lifecycleId`）。
 */
describe('持有者身份不只是 pid', () => {
  it('pid 相同但不是同一次进程时，交还是空操作', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home, env: {}, pid: 4321 });
    hosts.push(host);
    // 上一次开机留下的锁：同一个 pid，不同的那一次进程。
    await acquireLock(host.process.docs, 's1', 4321, { holder: '上一次进程' });

    await releaseLock(host.process.docs, 's1', host.lifecycleId);

    expect(await readLock(host.process.docs, 's1')).not.toBeNull();
  });

  it('旧格式的锁（没有 holder）被接手时改写成新格式，否则永远还不掉', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home, env: {}, pid: 4321 });
    hosts.push(host);
    await host.createWorkspace('w1', 'w1');
    host.selectWorkspace('w1');
    // 旧版本留下的锁：同一个 pid（系统回收过），没有 holder。
    await acquireLock(host.process.docs, 's1', 4321);

    await host.createSession('s1', 'w1');
    await host.releaseSessionLocks();

    // 没改写的话，`releaseLock` 的持有者判定不成立，这把锁会永久留在盘上。
    expect(await readLock(host.process.docs, 's1')).toBeNull();
  });

  it('锁记录里写得出是哪一次进程持有的', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home, env: {}, pid: 4321 });
    hosts.push(host);
    await host.createWorkspace('w1', 'w1');
    host.selectWorkspace('w1');

    const session = await host.createSession(undefined, 'w1');

    expect((await readLock(host.process.docs, session.sessionId))?.holder).toBe(host.lifecycleId);
  });
});

/**
 * 强制接管跳过的只该是**存活性判定**。存在性判定跳过之后，一个敲错的标识会被
 * 当场造成一个新会话 + 一把新锁——`adoptIfOnDisk` 自己的注释正是这么写的：
 * "凭空造一个只会让一个拼错的标识悄悄变成一个新会话"。
 */
describe('接管一个不存在的会话', () => {
  it('拒掉，且不在盘上留下锁', async () => {
    const { a } = await twoHosts();

    await expect(a.takeoverSession('这个标识是拼错的')).rejects.toThrow();

    expect(await readLock(a.process.docs, '这个标识是拼错的')).toBeNull();
    expect(a.sessions.get('这个标识是拼错的')).toBeUndefined();
  });
});
