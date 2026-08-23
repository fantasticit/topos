/**
 * **单实例互斥那把锁本身。**（`topos-automation` §1.2）
 *
 * 本文件只验原语：端口怎么算出来、抢得到抢不到、抢不到时说得出什么。
 * 「两个真进程谁赢」在 `single-instance-race.test.ts` 里——那件事在一个进程内证不出来。
 */
import { existsSync, mkdirSync } from 'node:fs';
import { createConnection, createServer, type Server, type Socket } from 'node:net';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  acquireSingleInstance,
  singleInstanceBusyMessage,
  singleInstancePort,
  type SingleInstanceOutcome,
} from '@/single-instance.js';

import { tempHome } from './support.js';

const held: SingleInstanceOutcome[] = [];
const squatters: Server[] = [];
/** 用例自己开的那些连接。**必须收掉**：留一条不肯走的连接会把整个 suite 挂住。 */
const sockets: Socket[] = [];

afterEach(async () => {
  for (const one of sockets.splice(0)) {
    one.destroy();
  }
  for (const one of held.splice(0)) {
    if (one.ok) {
      await one.release();
    }
  }
  await Promise.all(
    squatters.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => {
            resolve();
          });
        }),
    ),
  );
});

async function take(home: string): Promise<SingleInstanceOutcome> {
  const outcome = await acquireSingleInstance({ home });
  held.push(outcome);
  return outcome;
}

/** 占住某个端口的**无关程序**：连上就把连接掐掉，一个字节都不说。 */
async function squat(port: number): Promise<void> {
  const server = createServer((socket) => {
    socket.destroy();
  });
  squatters.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
}

describe('锁端口怎么算出来', () => {
  it('同一个数据根永远同一个端口，不同数据根不是同一个', () => {
    const one = path.join(path.sep, 'srv', 'topos-a');
    const other = path.join(path.sep, 'srv', 'topos-b');

    expect(singleInstancePort(one)).toBe(singleInstancePort(one));
    expect(singleInstancePort(one)).not.toBe(singleInstancePort(other));
  });

  it('尾斜杠、`.` 这类写法算出来的是同一个端口——否则同一个数据根会起两个', () => {
    const home = path.join(path.sep, 'srv', 'topos-a');

    expect(singleInstancePort(`${home}${path.sep}`)).toBe(singleInstancePort(home));
    expect(singleInstancePort(path.join(home, '.'))).toBe(singleInstancePort(home));
    expect(singleInstancePort(path.join(home, 'x', '..'))).toBe(singleInstancePort(home));
  });

  it('落在特权端口之上、临时端口之下——两头都会撞', () => {
    const port = singleInstancePort(path.join(path.sep, 'srv', 'topos-a'));

    // 1024 以下要 root；32768 起是 Linux 的临时端口区间，一次出网连接就可能把它占走。
    expect(port > 1_024).toBe(true);
    expect(port < 32_768).toBe(true);
  });
});

describe('抢锁', () => {
  it('第一个拿得到，第二个拿不到——而且拿不到的那个说得出持有者是谁', async () => {
    const home = await tempHome();

    const first = await take(home);
    const second = await take(home);

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(false);
    expect(second.ok ? undefined : second.holder).toEqual({
      kind: 'daemon',
      pid: process.pid,
      home: first.ok ? first.home : '',
    });
  });

  it('还锁之后下一个拿得到——锁真的还回去了', async () => {
    const home = await tempHome();
    const first = await take(home);
    if (!first.ok) {
      throw new Error('第一次就没拿到锁');
    }

    await first.release();
    const second = await take(home);

    expect(second.ok).toBe(true);
  });

  it('还两次不抛——收场有三条路会触发它', async () => {
    const home = await tempHome();
    const first = await take(home);
    if (!first.ok) {
      throw new Error('第一次就没拿到锁');
    }

    await first.release();

    await expect(first.release()).resolves.toBeUndefined();
  });

  /**
   * **一个连上来不走的对端不许把还锁拖住。**
   *
   * `server.close(cb)` 只停止收新连接，回调要等所有既有连接结束；而"问完就
   * `destroy()`"是我们自己那一侧的约定，对端口扫描器、健康探针、或任何开着
   * `allowHalfOpen` 的客户端都不成立——`socket.end(greeting)` 只关我们这一侧。
   *
   * 后果是 `release()` 永不 resolve → `daemon.stop()` 挂住 → **`SIGTERM` 之后进程
   * 不退**，而那时用户唯一的下一步是 `SIGKILL`，那一刀把整条收场路径想保住的东西
   * 全切掉。
   */
  it('对端连上来不肯走时，还锁照样回得来', async () => {
    const home = await tempHome();
    const held = await take(home);
    if (!held.ok) {
      throw new Error('第一次就没拿到锁');
    }
    // `allowHalfOpen`：收到我们的 FIN 也不回一个——不肯走的对端就是这个形态。
    const squatter = createConnection({
      host: '127.0.0.1',
      port: held.port,
      allowHalfOpen: true,
    });
    sockets.push(squatter);
    await new Promise<void>((resolve) => {
      squatter.once('data', () => {
        resolve();
      });
    });

    /*
     * 判据是"它到底返回了没有"。挂住的话这条用例会撞上 vitest 的超时——那也是红，
     * 但读起来像是用例自己慢；`race` 让失败信息直接说出"挂住了"。
     * 这里的 `setTimeout` 是**超时判定本身**，不是"睡一觉然后假定它好了"。
     */
    const raced = await Promise.race([
      held.release().then(() => 'released' as const),
      new Promise<'hung'>((resolve) => {
        setTimeout(() => {
          resolve('hung');
        }, 1_500);
      }),
    ]);

    expect(raced).toBe('released');
  });

  it('端口被无关程序占着时不冒充"已有后台服务"——那是两件事', async () => {
    const home = await tempHome();
    await squat(singleInstancePort(home));

    const outcome = await take(home);

    expect(outcome.ok).toBe(false);
    expect(outcome.ok ? undefined : outcome.holder).toEqual({ kind: 'unknown' });
  });

  it('数据根不同、端口撞上时，答复里带的是**对方那个**数据根', async () => {
    const mine = await tempHome();
    const other = await tempHome();
    // 两个真实的数据根很难恰好撞上同一个端口，于是这里把端口钉死来造那次相撞。
    const port = singleInstancePort(mine);
    held.push(await acquireSingleInstance({ home: other, port }));

    const outcome = await acquireSingleInstance({ home: mine, port });
    held.push(outcome);

    expect(outcome.ok).toBe(false);
    expect(outcome.ok ? '' : outcome.holder.kind).toBe('daemon');
    expect(outcome.ok || outcome.holder.kind !== 'daemon' ? '' : outcome.holder.home).not.toBe(
      outcome.ok ? '' : outcome.home,
    );
  });
});

/**
 * **同一个数据根，无论它此刻在不在盘上，都必须落到同一把锁上。**
 *
 * 这是这把锁曾经真正的洞，而它藏在 `canonicalHome` 的 realpath 兜底里：目录还不存在时
 * realpath 走不通，退回 `path.resolve`；而首启的那个服务一起来就把目录建出来了，
 * 于是**它此后的每一次重启都走 realpath 那条分支，算出另一个端口，两个都绑得上**。
 *
 * 实测过（macOS 上 `$TMPDIR` 天然在 `/var → /private/var` 这条软链下）：
 * 目录不存在时 15359，目录建好之后 15308。后果是文件头逐字描述的那个孤儿故障——
 * 两个服务同时跑定时任务、都写 `daemon.json`、都烧配额。
 */
describe('数据根上带软链时，两次启动算出的是同一把锁', () => {
  it('第一次取锁**之前**目录还不存在，第二次已经在了——第二次必须撞上第一次', async () => {
    // `mkdtemp` 给的路径本身就在软链下（`/var/folders/…` → `/private/var/folders/…`），
    // 于是"目录在不在"这件事真的会改变 realpath 的答案。
    const parent = await tempHome();
    const home = path.join(parent, 'topos-home');

    // 首启：目录还不存在。
    const first = await take(home);
    /*
     * **这一行就是产线上必然发生的那件事**：首启那个服务一起来就把数据根建出来了
     * （`arm()` 那次落盘走 `writeFileAtomic` → `mkdir -p`）。少了它，这条用例在洞
     * 还开着时也会绿——两次都走 `path.resolve` 那条兜底，算出同一个数。
     * 判据要放在"目录被建出来之后，端口有没有变"这一层上。
     */
    mkdirSync(home, { recursive: true });
    // 重启：同一个字符串，但这一次目录已经在盘上了。
    const second = await take(home);

    expect(first.ok).toBe(true);
    // **第二个必须拿不到**。洞还在的时候这里是 `true`——两个服务同时活着。
    expect(second.ok).toBe(false);
    expect(second.ok ? undefined : second.holder).toEqual({
      kind: 'daemon',
      pid: process.pid,
      home: first.ok ? first.home : '',
    });
  });

  it('取锁把数据根建了出来——realpath 那条兜底此后一次都走不到', async () => {
    const parent = await tempHome();
    const home = path.join(parent, 'topos-home');
    expect(existsSync(home)).toBe(false);

    await take(home);

    expect(existsSync(home)).toBe(true);
  });
});

describe('抢不到时那句话', () => {
  it('同一个数据根：说得出进程号，也说得出停掉它的那条命令', () => {
    const message = singleInstanceBusyMessage({
      ok: false,
      port: 18_600,
      home: path.join(path.sep, 'srv', 'topos-a'),
      holder: { kind: 'daemon', pid: 4_321, home: path.join(path.sep, 'srv', 'topos-a') },
    });

    // 断的是**信息量**，不是措辞：进程号是事后唯一对得上号的东西，而下一步得是一条
    // 用户此刻真能执行的命令（`topos daemon stop` 是已经存在的那一条）。
    expect(message).toContain('4321');
    expect(message).toContain('topos daemon stop');
  });

  it('数据根不同：两个数据根都要说出来，否则用户不知道该去停哪一个', () => {
    const message = singleInstanceBusyMessage({
      ok: false,
      port: 18_600,
      home: path.join(path.sep, 'srv', 'topos-a'),
      holder: { kind: 'daemon', pid: 4_321, home: path.join(path.sep, 'srv', 'topos-b') },
    });

    expect(message).toContain(path.join(path.sep, 'srv', 'topos-a'));
    expect(message).toContain(path.join(path.sep, 'srv', 'topos-b'));
    expect(message).toContain('4321');
  });

  it('占用方不认识：不许说成"已有后台服务在运行"，但要说得出端口与下一步', () => {
    const message = singleInstanceBusyMessage({
      ok: false,
      port: 18_600,
      home: path.join(path.sep, 'srv', 'topos-a'),
      holder: { kind: 'unknown' },
    });

    expect(message).toContain('18600');
    // 一个没被认出来的占用方不是"另一个后台服务"，把它说成后台服务会把用户支去
    // 停一个根本不存在的东西。
    expect(message).not.toContain('topos daemon stop');
  });
});
