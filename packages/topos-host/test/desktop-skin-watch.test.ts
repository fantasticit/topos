/**
 * **主题目录是用户直接用文件管理器操作的地方。**
 *
 * 拷一个目录进去、编辑器里改一行 `theme.json`——这些改动不经过任何 RPC，宿主
 * 若不看着这个目录，界面上就只能"重启才看得见"。本组用例守两件事：真实的文件
 * 系统事件确实走得到回调；同一批改动（编辑器普遍是"写临时文件再 rename"，一次
 * 保存好几个事件）只惊动界面一次。
 *
 * **不用固定墙钟等待**：定时器是注入的，等待用的是"定时器被排上了"这个条件。
 */
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { themesRoot } from '@topos/plugin-app-theme';
import {
  coalescedNotifier,
  createSkinWatchPool,
  watchUserSkins,
  type WatchTimers,
} from '@/desktop-skin-watch.js';
import { ToposHost } from '@/host.js';
import type { AgentEnvelope } from '@/types.js';

const dirs: string[] = [];
const watches: Array<{ close: () => void }> = [];

afterEach(async () => {
  for (const one of watches.splice(0)) {
    one.close();
  }
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-skin-watch-'));
  dirs.push(made);
  return made;
}

/**
 * 手上能捏住的定时器。`armed()` 等的是"有定时器被排上了"，即一次改动已经到达；
 * `run()` 把静默期一次走完。全程没有一个固定毫秒的等待。
 */
function fakeTimers(): WatchTimers & {
  pending: () => number;
  delays: readonly number[];
  run: () => void;
  armed: () => Promise<void>;
} {
  let seq = 0;
  const jobs = new Map<number, () => void>();
  const delays: number[] = [];
  let wake: (() => void) | undefined;
  return {
    set(fn, ms) {
      seq += 1;
      delays.push(ms);
      jobs.set(seq, fn);
      wake?.();
      return seq;
    },
    clear(handle) {
      jobs.delete(handle as number);
    },
    pending: () => jobs.size,
    delays,
    run() {
      const all = [...jobs.values()];
      jobs.clear();
      for (const fn of all) {
        fn();
      }
    },
    armed() {
      return new Promise<void>((resolve) => {
        if (jobs.size > 0) {
          resolve();
          return;
        }
        wake = () => {
          wake = undefined;
          resolve();
        };
      });
    },
  };
}

/**
 * **一直制造改动，直到监视器真的看见了一次。**
 *
 * `fs.watch` 一返回不等于它已经武装好——macOS 的 FSEvents 注册要一小会儿，而在
 * 那之前发生的改动一个事件都不产生。只改一次就等，是在赌注册赢了这场竞态，而
 * 整套用例并行跑起来时那一小会儿会被拉长：本文件的第一版单跑全绿、全量跑超时。
 *
 * 这里的 `setTimeout` 是**轮询的 tick**（每一轮真的再改一次），不是"睡 N 毫秒
 * 然后直接断言"——判据始终是"监视器排上了那次通知"这个条件本身。
 */
async function changeUntilNoticed(
  noticed: Promise<unknown>,
  make: (seq: number) => void,
  /*
   * 两轮之间隔多久。**等的是真静默期的那一档时必须比它长**：合并的规则正是
   * "又来一下就重新计时"，探针比静默期密的话，它自己会把通知一直往后推——
   * 那是一个谁也等不到的死锁（真踩到过）。用注入定时器的那几条则相反，
   * 判据是"排上了"而不是"到点了"，越密越快。
   */
  tickMs = 25,
): Promise<void> {
  let done = false;
  const settle = (): void => {
    done = true;
  };
  void noticed.then(settle, settle);
  for (let seq = 1; !done; seq += 1) {
    make(seq);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, tickMs);
    });
  }
}

describe('同一批改动只惊动一次', () => {
  it('静默期内连来几下，回调只跑一次', () => {
    const timers = fakeTimers();
    let calls = 0;
    const gate = coalescedNotifier({
      quietMs: 150,
      timers,
      onChange: () => {
        calls += 1;
      },
    });

    gate.bump();
    gate.bump();
    gate.bump();

    expect([timers.pending(), calls]).toEqual([1, 0]);
    timers.run();
    expect(calls).toBe(1);
  });

  it('静默期走完之后再来一下，是新的一次', () => {
    const timers = fakeTimers();
    let calls = 0;
    const gate = coalescedNotifier({
      quietMs: 150,
      timers,
      onChange: () => {
        calls += 1;
      },
    });

    gate.bump();
    timers.run();
    gate.bump();
    timers.run();

    expect(calls).toBe(2);
  });

  it('关掉之后排着的那一下不许再落地', () => {
    const timers = fakeTimers();
    let calls = 0;
    const gate = coalescedNotifier({
      quietMs: 150,
      timers,
      onChange: () => {
        calls += 1;
      },
    });

    gate.bump();
    gate.close();
    timers.run();

    expect([calls, timers.pending()]).toEqual([0, 0]);
  });
});

describe('看着主题目录', () => {
  it('手动拷进来一个主题目录会走到回调', async () => {
    const home = await tempHome();
    const timers = fakeTimers();
    let calls = 0;
    const watch = watchUserSkins({
      home,
      timers,
      quietMs: 150,
      onChange: () => {
        calls += 1;
      },
    });
    watches.push(watch);

    await changeUntilNoticed(timers.armed(), (seq) => {
      fs.mkdirSync(path.join(themesRoot(home), `hand-made-${String(seq)}`), { recursive: true });
    });
    timers.run();

    expect(calls).toBe(1);
  });

  it('改动落在子目录里的 theme.json 上同样算数', async () => {
    const home = await tempHome();
    const dir = path.join(themesRoot(home), 'hand-made');
    fs.mkdirSync(dir, { recursive: true });
    const timers = fakeTimers();
    let calls = 0;
    const watch = watchUserSkins({
      home,
      timers,
      quietMs: 150,
      onChange: () => {
        calls += 1;
      },
    });
    watches.push(watch);

    await changeUntilNoticed(timers.armed(), (seq) => {
      fs.writeFileSync(path.join(dir, 'theme.json'), `{"seq":${String(seq)}}`);
    });
    timers.run();

    expect(calls).toBe(1);
  });

  it('themes 目录还不存在时照样看得住——用户第一次放主题正是这一刻', async () => {
    const home = await tempHome();
    const timers = fakeTimers();
    let calls = 0;
    const watch = watchUserSkins({
      home,
      timers,
      quietMs: 150,
      onChange: () => {
        calls += 1;
      },
    });
    watches.push(watch);

    expect(fs.existsSync(themesRoot(home))).toBe(true);
    await changeUntilNoticed(timers.armed(), (seq) => {
      fs.mkdirSync(path.join(themesRoot(home), `late-comer-${String(seq)}`), { recursive: true });
    });
    timers.run();

    expect(calls).toBe(1);
  });

  it('关掉之后再改就没人管了——句柄不许留着', async () => {
    const home = await tempHome();
    const timers = fakeTimers();
    let calls = 0;
    const watch = watchUserSkins({
      home,
      timers,
      quietMs: 150,
      onChange: () => {
        calls += 1;
      },
    });

    watch.close();
    fs.mkdirSync(path.join(themesRoot(home), 'after-close'), { recursive: true });
    timers.run();

    expect([calls, timers.pending()]).toEqual([0, 0]);
  });
});

/** 一只什么都不做的 `fs.FSWatcher` 替身：本组只关心"以什么参数去开的"。 */
function stubWatcher(): fs.FSWatcher {
  return { close: () => undefined, unref: () => undefined, on: () => undefined } as never;
}

describe('以什么姿势去看这个目录', () => {
  /**
   * **必须递归。** 主题的内容在 `themes/<id>/theme.json` 里，只看顶层的话，
   * 用户在编辑器里改一行颜色是一个事件都收不到的。
   *
   * 判据落在"用什么参数调了 `fs.watch`"而不是"改子目录能不能收到事件"：
   * macOS 上非递归的 `fs.watch` 照样报子目录的改动，行为层根本区分不出这两者
   * ——真变异检验过，那条用例杀不掉"去掉 recursive"。差别在 Linux 上才现形。
   */
  it('递归地看', async () => {
    const home = await tempHome();
    const seen: unknown[] = [];
    const watch = ((_root: string, opts: unknown) => {
      seen.push(opts);
      return stubWatcher();
    }) as unknown as typeof fs.watch;

    watches.push(watchUserSkins({ home, watch, onChange: () => undefined }));

    expect(seen).toEqual([{ recursive: true }]);
  });

  it('平台不支持递归时退回只看顶层，而不是就此不看', async () => {
    const home = await tempHome();
    const seen: unknown[] = [];
    const watch = ((_root: string, opts: unknown) => {
      seen.push(opts);
      if (seen.length === 1) {
        throw new Error('ERR_FEATURE_UNAVAILABLE_ON_PLATFORM');
      }
      return stubWatcher();
    }) as unknown as typeof fs.watch;
    let reported: unknown;

    watches.push(
      watchUserSkins({
        home,
        watch,
        onChange: () => undefined,
        onError: (error) => {
          reported = error;
        },
      }),
    );

    expect(seen.length).toBe(2);
    expect(reported).toBeUndefined();
  });
});

/**
 * **句柄泄漏是这一块唯一会让人半夜起床的失败方式。** 连三个窗口不该开三条流，
 * 而窗口全关掉之后那条流必须真的没了——`fs.watch` 在 macOS 上是一条 FSEvents 流，
 * 漏一条就一直挂着。开合数得出来才守得住，因此这里把"去开流"那一手换成假的。
 */
function countingOpen(): {
  readonly open: typeof watchUserSkins;
  opens: () => number;
  closes: () => number;
} {
  let opened = 0;
  let closed = 0;
  return {
    open: (() => {
      opened += 1;
      return {
        close() {
          closed += 1;
        },
      };
    }) as unknown as typeof watchUserSkins,
    opens: () => opened,
    closes: () => closed,
  };
}

describe('按占用计数开合', () => {
  it('连着两个客户端只开一条流', () => {
    const watcher = countingOpen();
    const pool = createSkinWatchPool({
      home: () => '/nowhere',
      onChange: () => undefined,
      open: watcher.open,
    });

    pool.retain();
    pool.retain();

    expect([watcher.opens(), watcher.closes()]).toEqual([1, 0]);
  });

  it('最后一个客户端走掉才关流，之后再来一个重新开', () => {
    const watcher = countingOpen();
    const pool = createSkinWatchPool({
      home: () => '/nowhere',
      onChange: () => undefined,
      open: watcher.open,
    });
    const first = pool.retain();
    const second = pool.retain();

    first();
    expect(watcher.closes()).toBe(0);
    second();
    expect(watcher.closes()).toBe(1);

    pool.retain();
    expect(watcher.opens()).toBe(2);
  });

  it('同一份归还两次不许把别人的份也扣掉', () => {
    const watcher = countingOpen();
    const pool = createSkinWatchPool({
      home: () => '/nowhere',
      onChange: () => undefined,
      open: watcher.open,
    });
    const first = pool.retain();
    pool.retain();

    first();
    first();

    expect(watcher.closes()).toBe(0);
  });

  it('宿主收场时不管还有几个人占着都关掉', () => {
    const watcher = countingOpen();
    const pool = createSkinWatchPool({
      home: () => '/nowhere',
      onChange: () => undefined,
      open: watcher.open,
    });
    pool.retain();
    pool.retain();

    pool.close();

    expect(watcher.closes()).toBe(1);
  });

  /*
   * **收场之后各条连接才陆续断开**，这不是假想的顺序：`listen.ts` 里
   * `socket.on('close', stop)` 是异步的，`dispose()` 先跑完、socket 的 close 事件
   * 随后才到，于是归还发生在 `close()` 之后。计数没有闭锁的话它会被扣成负数，
   * 而负数再也回不到 0——此后每一次 `retain()` 都开一条再也关不掉的 FSEvents 流。
   */
  it('收场之后迟到的归还不许把计数扣成负数', () => {
    const watcher = countingOpen();
    const pool = createSkinWatchPool({
      home: () => '/nowhere',
      onChange: () => undefined,
      open: watcher.open,
    });
    const first = pool.retain();
    const second = pool.retain();

    pool.close();
    first();
    second();

    const late = pool.retain();
    late();

    expect([watcher.opens(), watcher.closes()]).toEqual([1, 1]);
  });
});

describe('宿主把主题目录的改动播给连着的客户端', () => {
  it('手动放进一个主题目录，客户端当场收到 desktop/appearance', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home });
    try {
      const seen = new Promise<AgentEnvelope>((resolve) => {
        const stop = host.onEnvelope((envelope) => {
          if (envelope.type === 'desktop') {
            stop();
            resolve(envelope);
          }
        });
      });

      // 这一条走真的静默期（宿主没有注入定时器的口子），探针必须比它稀。
      await changeUntilNoticed(
        seen,
        (seq) => {
          fs.mkdirSync(path.join(themesRoot(home), `hand-made-${String(seq)}`), {
            recursive: true,
          });
        },
        400,
      );

      await expect(seen).resolves.toEqual({ type: 'desktop', change: 'appearance' });
    } finally {
      host.dispose();
    }
  });
});
