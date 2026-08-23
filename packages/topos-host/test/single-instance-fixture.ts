/**
 * **`single-instance-race.test.ts` 里去抢锁的那个真进程。**
 *
 * 它只拉进 `acquireSingleInstance` 一样东西：这条用例要证的是**几个真进程里只有一个
 * 赢得了互斥**，不是宿主怎么装配。起 `ToposHost` 会把整套插件装配拖进来，而那与这件事
 * 毫无关系——拖进来只会让一次与它无关的装配改动把这条用例弄红。
 *
 * ## 抢锁之前先在一个"发令台"上等着
 *
 * **不等的话这条用例证不出真并发。** 几个子进程的启动开销（`tsx` 编译、模块图求值）
 * 差着几十到几百毫秒，先起的那个往往在后起的那个还没加载完时就已经抢完了——于是
 * 「读记录 → 判死活 → 再写」这种**有竞态但窗口极窄**的实现照样能全绿，而它正是这条
 * 用例存在的唯一理由。
 *
 * 发令台是一条**已经建好的 TCP 连接**，不是一个轮询的文件：连上就等于"我加载完了"，
 * 用例看到人齐了往每条连接上写一个字节，几个进程于是在同一个几百微秒的窗口里一起
 * 冲进 `acquireSingleInstance`。轮询文件那版实测过——20ms 一个 tick，上面那种窄窗口
 * 竞态三次里只抓得住一次。
 *
 * ## 记账文件一个都不落在数据根里
 *
 * `<home>` 全程保持空目录，落点全在另一个临时目录（`<scratch>`）。这不是洁癖：
 * 用例要断言的一句话是「`SIGKILL` 之后**盘上不留任何需要判定的残留**」，
 * 而那句话只有在数据根里一个字节都没有时才说得干净。
 *
 * 用法：`node <tsx> test/single-instance-fixture.ts <home> <scratch> <发令台端口>`，
 * **cwd 必须是包根**（`@/` 的解析走那份 tsconfig 的 `paths`）。
 */
import { existsSync, renameSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import path from 'node:path';

import { acquireSingleInstance } from '@/single-instance.js';

const [home, scratch, gate] = process.argv.slice(2);
if (home === undefined || scratch === undefined || gate === undefined) {
  throw new Error('夹具要一个数据根、一个记账目录和一个发令台端口');
}

/** 站上发令台，等那一枪。**连上去这件事本身就是"我准备好了"。** */
function onYourMarks(port: number): Promise<void> {
  return new Promise((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    socket.once('data', () => {
      socket.destroy();
      resolve();
    });
  });
}

/** 轮询到条件成立为止。**不许"睡 N 毫秒然后假定对面已经好了"**。 */
function until(ready: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    const timer = setInterval(() => {
      if (ready()) {
        clearInterval(timer);
        resolve();
      }
    }, 20);
  });
}

/**
 * 落盘走**先写临时名、再改名**。
 *
 * 用例是轮询这些文件的，而 `writeFileSync` 不是原子的：轮询恰好插在中间时读到的是
 * 半截 JSON，`JSON.parse` 当场抛——一条与要测的事情毫无关系的红。
 */
function land(name: string, body: string): void {
  const file = path.join(scratch as string, name);
  writeFileSync(`${file}.part`, body);
  renameSync(`${file}.part`, file);
}

await onYourMarks(Number(gate));

const outcome = await acquireSingleInstance({ home });
// `release` 是个方法，`JSON.stringify` 会把它丢掉——落盘的正好是结论那几个字段。
land(`result-${String(process.pid)}.json`, JSON.stringify({ ...outcome, pid: process.pid }));

if (outcome.ok) {
  // 赢的那个**握着锁不放，直到用例放行**。放行的信号是一个文件，不是一段时长。
  await until(() => existsSync(path.join(scratch, 'release')));
  await outcome.release();
}
process.exit(0);
