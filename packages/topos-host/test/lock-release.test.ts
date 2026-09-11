/**
 * **正常退出要把自己握着的会话锁还回去。**
 *
 * 死持有者已经能被接管了（`stale-session-lock.test.ts`），所以这一条不影响
 * "刷新之后还能不能接着聊"。它影响的是**排障时那行日志还有没有用**：
 *
 * 接管一把死锁会往 stderr 写一行「原持有者 pid=… 已不在」。那是桌面端 sidecar
 * 崩掉之后唯一还剩下的痕迹。而如果正常重启也留下同一行，它每天出现几十次，
 * 真正的崩溃就淹在里面——一条永远在响的警报等于没有警报。
 *
 * 所以正常退出必须还锁：**留在盘上的锁，才说明上一次不是正常退出。**
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { ToposHost } from '@/host.js';
import { shutdownHost } from '@/main.js';
import { acquireLock, readLock } from '@/session-lock.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-lock-release-'));
  dirs.push(made);
  return made;
}

async function hostWithSessions(home: string, ids: readonly string[]): Promise<ToposHost> {
  const host = new ToposHost({ home, homedir: home, env: {} });
  await host.createWorkspace('w1', 'w1');
  host.selectWorkspace('w1');
  for (const id of ids) {
    await host.createSession(id, 'w1');
  }
  return host;
}

describe('交还自己握着的会话锁', () => {
  it('全部还回去，一把不剩', async () => {
    const home = await tempHome();
    const host = await hostWithSessions(home, ['a', 'b']);

    await host.releaseSessionLocks();

    expect([
      await readLock(host.process.docs, 'a'),
      await readLock(host.process.docs, 'b'),
    ]).toEqual([null, null]);
    host.dispose();
  });

  /**
   * **只还自己的那把。**
   *
   * 归档会释放一条会话的锁，此后**别人可以合法地把它取走**。如果收场时照着一份
   * 过时的名册无条件删，就会把另一个还活着的进程的锁一并抹掉——那个进程毫不知情，
   * 而下一个启动的实例会认为那个会话没人管，两个写者同时进同一份会话日志。
   * 锁本来就是为了挡住这件事。
   *
   * 判据落在**锁文件的持有者**上，不落在"名册里还有没有它"：名册是实现细节，
   * 而且删不删名册对一个幂等的 delete 毫无区别（这条断言最初写在那一层，
   * 变异检验当场证明它杀不死任何东西）。
   */
  it('归档后被别人取走的那把，不许在收场时被抹掉', async () => {
    const home = await tempHome();
    const host = await hostWithSessions(home, ['a', 'b']);
    await host.archiveSession('a');
    // 另一个还活着的进程接手了 'a'。用本进程的 pid + 1：它不是本 host 报的那个号。
    await acquireLock(host.process.docs, 'a', host.pid + 1);

    await host.releaseSessionLocks();

    expect((await readLock(host.process.docs, 'a'))?.pid).toBe(host.pid + 1);
    // 自己那把仍然要还——不能因为谨慎就一把都不还。
    expect(await readLock(host.process.docs, 'b')).toBeNull();
    host.dispose();
  });

  /**
   * **Wire**：光有方法不算数。本仓库出过一次「有实现、有用例、有导出，全仓零调用者」
   * （`orphanJobsOf`），这一条专门盯住最后一段线——进程收场那条路真的调了它。
   */
  it('收场那条路真的调了它，且顺序是先还锁再拆监听', async () => {
    const home = await tempHome();
    const host = await hostWithSessions(home, ['a']);
    const order: string[] = [];

    await shutdownHost({
      host,
      listening: {
        close: async () => {
          order.push('close');
        },
      },
    });

    expect(await readLock(host.process.docs, 'a')).toBeNull();
    // 先停止收新连接，再还锁：反过来的话，还锁与一个刚进来的 `submit` 会抢同一把。
    expect(order).toEqual(['close']);
  });

  /**
   * **一把还不动，不许连累其余。**
   *
   * 还锁发生在进程正在退出的那一刻，而那一刻正是盘最容易出岔子的时候（目录被删、
   * 盘满、权限变了）。一把抛出去就中断整轮的话，名册里排在它后面的锁**全部**留在
   * 盘上——下一次启动会把它们逐个当成死锁接管，每一把留下一行「原持有者已不在」。
   * 那行日志是 sidecar 崩溃之后唯一还剩的痕迹（见本文件开头），被一次正常退出
   * 批量伪造出来之后就不再说明任何事情。
   *
   * 判据落在**盘上还剩哪几把**，不落在 `releaseAll` 有没有抛：它本来就不抛。
   */
  it('一把还不回去时，其余几把照还，并且留下一行排障痕迹', async () => {
    const home = await tempHome();
    const host = await hostWithSessions(home, ['a', 'b', 'c']);
    const remove = host.process.docs.delete.bind(host.process.docs);
    vi.spyOn(host.process.docs, 'delete').mockImplementation(async (key) => {
      if (key.includes('/b.json')) {
        throw new Error('DISK_GONE');
      }
      return remove(key);
    });
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);

    await host.releaseSessionLocks();

    expect(stderr).toHaveBeenCalledTimes(1);
    stderr.mockRestore();
    vi.restoreAllMocks();
    expect([
      await readLock(host.process.docs, 'a'),
      await readLock(host.process.docs, 'c'),
    ]).toEqual([null, null]);
    // 还不动的那一把如实留在盘上：谎报"已还"会让下一次启动认为没人管过它。
    expect((await readLock(host.process.docs, 'b'))?.pid).toBe(host.pid);
    host.dispose();
  });
});
