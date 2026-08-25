/**
 * **几个真进程同时抢同一把单实例锁，只有一个赢。**（`topos-automation` §1.2）
 *
 * ## 为什么这条必须是真进程
 *
 * 要证的那句话是「**两个都以为自己赢了**这件事不会发生」，而它在一个进程内证不出来。
 * 把互斥换成替身、断言"替身被调过一次"，测的是我们对互斥的想象；真正的判据只有内核
 * 说得出来——同一个 `127.0.0.1:<port>` 上，`bind` 只会成功一次。
 *
 * ## 光起几个进程还不够：得让它们真的同时冲进去
 *
 * 子进程的启动开销差着几十到几百毫秒，先起的那个往往在后起的那个还没加载完时就已经
 * 抢完了。所以夹具起来之后先连上一个**发令台**（用例开的一个 TCP 口）等着，人齐了
 * 用例往每条连接上写一个字节。用连接而不是轮询一个文件，是量出来的：轮询版
 * 20ms 一个 tick，把互斥换成「读记录 → 判死活 → 再写」之后，这条用例三次里只红一次；
 * 换成发令台之后每次都红。**杀不死的变异等于没有的用例。**
 *
 * 同时下场的是**四个**而不是两个：读后写那种实现只要**任意一对**撞上就露馅，
 * 四个给的是六对。断言仍是同一句"只有一个赢"，一个字都没放宽。
 *
 * 顺带证的是另外两件同样只有真进程才有的事：
 *
 *  - **`SIGKILL` 之后锁自动回收**。这正是选端口而不是 `open(path,'wx')` 锁文件的全部
 *    理由：锁文件在持有者被硬杀之后会留在盘上，后来者必须"读记录 → 判死活 → 删 → 再建"，
 *    而那一串本身又是一次先读后写——刚拆掉的竞态从后门原样装回来。端口由内核记账，
 *    进程一没锁就没了，**盘上不留任何需要判定的残留**（下面那条断言直接判数据根是空的）。
 *  - **`SIGTERM` 同理**，且它连处理器都不需要：默认处置就是终止进程，端口跟着回收。
 *
 * ## 等待一律轮询
 *
 * `rules/coding-standards.md`：固定墙钟 `sleep` 不算等待。下面每一处等待的条件都是
 * "那件事真的发生了"，不是"过了 N 毫秒"。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer, type Server, type Socket } from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { isProcessAlive } from '@/process-alive.js';

import { tempHome } from './support.js';

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(PACKAGE_ROOT, 'test', 'single-instance-fixture.ts');
/**
 * 夹具是 TypeScript，子进程里没有 vite 的解析——挂仓库根上那份 `tsx` 的 ESM 钩子。
 *
 * **挂钩子，不走 `tsx` 的命令行。** `tsx/cli` 会**再 exec 一个 node 出来**跑真正的脚本，
 * 于是 `spawn` 拿到的 `child.pid` 是那层包装，而握着锁端口的是它的子进程。收场时
 * `child.kill()` 只打掉包装，孙子进程被 init 收养、继续握着那个端口**永远不退**
 * （它正卡在"等放行文件"那个轮询里）。实测过：一台开发机上攒了 227 个这样的孤儿进程，
 * 占着 10000–32767 里 185 个端口，于是全量用例每跑三四轮就有一个临时数据根撞上其中
 * 一个，红在一条与单实例锁毫无关系的用例上。
 *
 * 走 `--import` 之后进程树只有一层：`child.pid` 就是夹具自己那个进程，
 * `child.kill('SIGKILL')` 打的正是握着锁的那一个。传的是文件 URL 而不是裸包名
 * `tsx`——裸包名由子进程的 cwd 解析，而这里已经知道确切位置了。
 */
const TSX_HOOK = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;

const children: ChildProcess[] = [];
const gates: Server[] = [];
const arenas: Arena[] = [];

afterEach(async () => {
  for (const child of children.splice(0)) {
    child.kill('SIGKILL');
  }
  /*
   * **再按夹具自己写下的进程号扫一遍。** 上面那一行的前提是"`child.pid` 就是握着锁的
   * 那个进程"，而那个前提被破坏过一次（见 {@link TSX_HOOK}），代价是一台机器上攒了
   * 两百多个握着端口不放的孤儿。落盘的 `pid` 是夹具**自己**报的号，不依赖任何关于
   * 进程树形状的假设——同一个坑再被挖开时，它是唯一还兜得住的一层。
   */
  for (const at of arenas.splice(0)) {
    for (const one of resultsIn(at)) {
      try {
        process.kill(one.pid, 'SIGKILL');
      } catch {
        // 已经收场了就算了。
      }
    }
  }
  await Promise.all(
    gates.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => {
            resolve();
          });
        }),
    ),
  );
});

interface Result {
  readonly ok: boolean;
  readonly pid: number;
  readonly port: number;
  /** 这个进程算出来的规范化数据根。**不是用例手里那个字符串**——临时目录带符号链接。 */
  readonly home: string;
  readonly holder?: { readonly kind: string; readonly pid?: number; readonly home?: string };
}

/**
 * 一场抢锁：一个数据根、一个记账目录、一个发令台。
 *
 * 记账一个字节都不落进数据根——「`SIGKILL` 之后盘上不留残留」那句话要判得干净。
 */
interface Arena {
  readonly home: string;
  readonly scratch: string;
  readonly gate: number;
  /** 已经站上发令台、还没被放行的那几条连接。 */
  readonly waiting: Socket[];
}

async function arena(): Promise<Arena> {
  const waiting: Socket[] = [];
  const server = createServer((socket) => {
    socket.on('error', () => {
      socket.destroy();
    });
    waiting.push(socket);
  });
  gates.push(server);
  const gate = await new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const bound = server.address();
      resolve(typeof bound === 'object' && bound !== null ? bound.port : 0);
    });
  });
  const made: Arena = { gate, home: await tempHome(), scratch: await tempHome(), waiting };
  arenas.push(made);
  return made;
}

function contender(at: Arena): void {
  const child = spawn(
    process.execPath,
    ['--import', TSX_HOOK, FIXTURE, at.home, at.scratch, String(at.gate)],
    { cwd: PACKAGE_ROOT, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  // 两条管子都得读干净：不读的话夹具在 64 KiB 之后会阻塞在写上，而那是另一种故障。
  child.stdout?.resume();
  let noise = '';
  child.stderr?.on('data', (chunk: Buffer) => {
    noise += chunk.toString('utf8');
  });
  child.on('exit', (code) => {
    if (code !== 0 && noise !== '') {
      process.stderr.write(`[抢锁夹具 ${String(child.pid)}] ${noise}`);
    }
  });
  children.push(child);
}

async function waitFor<T>(label: string, ready: () => T | undefined): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = ready();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() - started > 20_000) {
      throw new Error(`等「${label}」超时`);
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
  }
}

/** 盘上已经落下结论的那几个进程。**只认改好名的那份**，`.part` 是写到一半的。 */
function resultsIn(at: Arena): readonly Result[] {
  return readdirSync(at.scratch)
    .filter((name) => name.startsWith('result-') && name.endsWith('.json'))
    .map((name) => JSON.parse(readFileSync(path.join(at.scratch, name), 'utf8')) as Result);
}

/**
 * **鸣枪。** 一个同步循环里往每条连接写一个字节：几个进程的唤醒因此挤在同一个
 * 几百微秒的窗口里，而那正是窄窗口竞态唯一现得了形的地方。
 */
function fire(at: Arena): void {
  for (const socket of at.waiting.splice(0)) {
    socket.write('\n');
  }
}

/** 起 `count` 个抢锁的真进程，等它们全站上发令台，鸣枪，等结论落齐。 */
async function race(at: Arena, count: number): Promise<readonly Result[]> {
  const seen = new Set(resultsIn(at).map((one) => one.pid));
  for (let index = 0; index < count; index += 1) {
    contender(at);
  }
  await waitFor('都站上发令台', () => (at.waiting.length === count ? true : undefined));
  fire(at);
  return waitFor('结论落齐', () => {
    const fresh = resultsIn(at).filter((one) => !seen.has(one.pid));
    return fresh.length === count ? fresh : undefined;
  });
}

/** 起一个抢锁的真进程，等它落下结论。 */
async function raceOne(at: Arena): Promise<Result> {
  const [only] = await race(at, 1);
  if (only === undefined) {
    throw new Error('一个进程都没落下结论');
  }
  return only;
}

describe('几个真进程同时抢同一把锁', () => {
  it('只有一个赢，输的那几个都说得出赢家的进程号', async () => {
    const at = await arena();

    const results = await race(at, 4);

    const winners = results.filter((one) => one.ok);
    const losers = results.filter((one) => !one.ok);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(3);
    /*
     * **持有者是从锁那一头问来的，不是从盘上读来的。** 输的那几个连上锁端口，赢的那个
     * 当场自报进程号与数据根——这一手只是为了把话说清楚，互斥本身在 `bind` 那一行
     * 就已经判完了。
     */
    expect(losers.map((one) => one.holder)).toEqual(
      losers.map(() => ({ kind: 'daemon', pid: winners[0]?.pid, home: winners[0]?.home })),
    );
    // 四个都算出了同一个端口——锁的作用域是数据根，这是它成立的前提。
    expect(new Set(results.map((one) => one.port)).size).toBe(1);
  });

  it('赢家正常还锁之后，下一个进程拿得到', async () => {
    const at = await arena();
    const winner = await raceOne(at);
    expect(winner.ok).toBe(true);

    writeFileSync(path.join(at.scratch, 'release'), '');
    await waitFor('赢家退出', () => (isProcessAlive(winner.pid) ? undefined : true));
    const next = await raceOne(at);

    expect(next.ok).toBe(true);
  });

  it('赢家被 SIGKILL 之后锁自动回收，数据根里一个字节都没留下', async () => {
    const at = await arena();
    const winner = await raceOne(at);
    expect(winner.ok).toBe(true);

    process.kill(winner.pid, 'SIGKILL');
    await waitFor('赢家真的没了', () => (isProcessAlive(winner.pid) ? undefined : true));
    const next = await raceOne(at);

    /*
     * 下一个进程**直接**拿到了锁：它没有读过任何记录、没有判过谁死谁活、也没有删过
     * 任何文件。锁文件那条路上这三步一步都省不掉，而那三步就是竞态本身。
     */
    expect(next.ok).toBe(true);
    expect(readdirSync(at.home)).toEqual([]);
  });

  it('赢家被 SIGTERM 之后锁同样回收——它连处理器都不需要', async () => {
    const at = await arena();
    const winner = await raceOne(at);
    expect(winner.ok).toBe(true);

    process.kill(winner.pid, 'SIGTERM');
    await waitFor('赢家真的没了', () => (isProcessAlive(winner.pid) ? undefined : true));
    const next = await raceOne(at);

    expect(next.ok).toBe(true);
  });
});
