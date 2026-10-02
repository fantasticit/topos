/**
 * 调度主循环的**语义**：到点触发、幂等、跳过不补跑、一轮跑完就报数。
 *
 * ## 这一份为什么在插件包里，而 wire 那一半留在 `@topos/host`
 *
 * 它从前整份住在宿主的 `test/automation/loop.test.ts`，驱动方式是真 `ToposHost` 加
 * 那边的 `withHost` fixture。`loop.ts` 搬进本包之后两条路都得付代价：搬走要插件用例
 * import 宿主（方向反了，禁止），留下则本包的 `loop.ts` 零覆盖。**于是拆两份**
 * （`design.md` §10.2）：语义这一半在这里，"`startDaemon()` 里真的起了这个循环"那
 * 一半仍在宿主的 `loop-wire.test.ts` 与 `loop.test.ts`。
 *
 * ## 仍然用真 store，只是不再需要一个宿主
 *
 * 幂等那条规矩的实现在 `claimRun` 里，假件会把它一起假掉，于是"同一个窗口不许触发
 * 两次"测的就成了假件自己。宿主在这里的作用本来也只是**造一个真 store**——那件事
 * 由 `createProcessContext` + `createAutomationStore` 直接做得到，与从前
 * `automationStoreFor(host)` 造出来的是同一条路（宿主那个薄封装现在也走它）。
 *
 * 交付那一侧是假的（`dispatch`），理由相反：真提交要模型档案、要沙箱、要一整条运行，
 * 而本文件一个字都不判"运行得对不对"，只判"该不该把它交出去、交了几次"。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, type ProcessContext } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import {
  automationRunsDirSegments,
  automationTaskKey,
  type AutomationRunRecord,
  type AutomationTask,
  type ScheduleWindow,
} from '@/index.js';
import { createAutomationStore, type AutomationStore } from '@/node/store.js';
import {
  startScheduleLoop,
  type ScheduleLoopController,
  type ScheduleLoopLock,
  type ScheduleLoopOptions,
} from '@/node/loop.js';

/**
 * 一把**真形状**的单实例锁句柄。
 *
 * 产线上它是 `@topos/host` 的 `acquireSingleInstance()` 抢到时返回的那个对象；这里
 * 只取它结构上的那两格——本包引不动那个类型，方向反了（`loop.ts` 的 `ScheduleLoopLock`
 * 上写着这一条）。`release` 在这些用例里一次都不会被调到，与产线一致。
 */
const HELD: ScheduleLoopLock = {
  ok: true,
  release: () => Promise.resolve(),
};

const USER = 'local';
/** 组合根注入的缺省时区。用例里**钉死**，免得同一份用例在两台机器上是两个含义。 */
const HOST_TZ = 'UTC';

interface Home {
  readonly store: AutomationStore;
  readonly docs: ProcessContext['docs'];
}

const opened: Array<{ ctx: ProcessContext; dir: string }> = [];

afterEach(async () => {
  while (opened.length > 0) {
    const entry = opened.pop();
    if (entry === undefined) {
      continue;
    }
    entry.ctx.dispose();
    await rm(entry.dir, { recursive: true, force: true });
  }
});

/**
 * 一个真数据根上的一份真 store。
 *
 * 形状照 `withHost(async (host) => …)`：调用方拿到的东西与从前一样是"一个真 store
 * 加一份能直接写字节的 `DocStore`"，于是下面每一条用例的正文一个字都不用改。
 */
async function withHome(run: (home: Home) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-loop-'));
  const ctx = createProcessContext({ home: dir, homedir: dir });
  opened.push({ ctx, dir });
  const store = createAutomationStore({
    docs: ctx.docs,
    runs: ctx.storage.createEventStore<AutomationRunRecord>(
      path.join(ctx.home, ...automationRunsDirSegments(USER)),
    ),
    userId: USER,
    now: Date.now,
    defaultTimeZone: HOST_TZ,
  });
  await run({ store, docs: ctx.docs });
}

/** 2026-06-01T12:00:00Z。所有窗口都从这里推。 */
const T0 = Date.UTC(2026, 5, 1, 12, 0, 0);
const MINUTE = 60_000;
const GRACE_SECONDS = 300;

const loops: ScheduleLoopController[] = [];

afterEach(() => {
  for (const one of loops.splice(0)) {
    one.stop();
  }
});

function taskOf(overrides: Partial<AutomationTask> = {}): AutomationTask {
  return {
    taskId: 'daily',
    name: '每日汇总',
    enabled: true,
    workspaceId: 'w1',
    prompt: '汇总昨天的进展',
    approvedMode: 'read-only',
    timeZone: 'UTC',
    graceSeconds: GRACE_SECONDS,
    effectiveRange: { fromDate: null, untilDate: null },
    trigger: { kind: 'interval', every: 5, unit: 'minutes', anchorEpochMs: T0 },
    ...overrides,
  };
}

/**
 * 往盘上落一份**真的坏掉的**任务文档。
 *
 * 绕开 `writeTask` 直接写字节：那个方法与读盘共用同一套校验（`store.ts` 明写），
 * 存不进去一份坏的。用户拿编辑器改坏它就是这个形态——宽限窗写成负数，形状仍是
 * 合法 JSON，于是它**列举得到、解析不了**。
 */
async function writeBrokenTask(home: Home, taskId: string): Promise<void> {
  const doc = { ...taskOf({ taskId }), graceSeconds: -1 };
  await home.docs.write(automationTaskKey(USER, taskId), JSON.stringify(doc));
}

interface Rig {
  readonly store: AutomationStore;
  readonly dispatched: ScheduleWindow[];
  readonly rounds: { count: number };
  readonly errors: unknown[];
  readonly loop: ScheduleLoopController;
  setClock(value: number): void;
}

/**
 * 起一个循环。**定时器接缝换成一个不排任何东西的空实现**：本文件全部靠
 * `loop.tick()` 手动推拍——固定墙钟 sleep 在本仓不算等待。
 */
function rigOn(
  store: AutomationStore,
  options: {
    readonly dispatch?: (window: ScheduleWindow) => Promise<unknown>;
    readonly enabled?: () => boolean | Promise<boolean>;
  } = {},
): Rig {
  let clock = T0;
  const dispatched: ScheduleWindow[] = [];
  const rounds = { count: 0 };
  const errors: unknown[] = [];
  const loop = startScheduleLoop({
    lock: HELD,
    store,
    now: () => clock,
    dispatch: async (_task, window) => {
      dispatched.push(window);
      return options.dispatch === undefined ? undefined : await options.dispatch(window);
    },
    tickIntervalMs: 30_000,
    schedule: () => () => undefined,
    ...(options.enabled === undefined ? {} : { enabled: options.enabled }),
    onRoundComplete: () => {
      rounds.count += 1;
    },
    onError: (error) => errors.push(error),
  });
  loops.push(loop);
  return {
    store,
    dispatched,
    rounds,
    errors,
    loop,
    setClock: (value) => {
      clock = value;
    },
  };
}

it('未指定间隔时由插件采用自己的 30 秒调度节拍', async () => {
  await withHome(async ({ store }) => {
    let scheduledInterval: number | undefined;
    const options = {
      lock: HELD,
      store,
      now: () => T0,
      dispatch: async () => undefined,
      schedule: (_fn: () => void, intervalMs: number) => {
        scheduledInterval = intervalMs;
        return () => undefined;
      },
      onRoundComplete: () => undefined,
    } as unknown as ScheduleLoopOptions;

    loops.push(startScheduleLoop(options));
    expect(scheduledInterval).toBe(30_000);
  });
});

describe('到点就触发', () => {
  it('窗口到点时把这一次交出去执行', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(taskOf());
      const rig = rigOn(store);

      await rig.loop.tick();

      expect(rig.dispatched.map((one) => one.startEpochMs)).toEqual([T0]);
    });
  });

  it('停用的任务一次都不触发，也不留任何痕', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(taskOf({ enabled: false }));
      const rig = rigOn(store);

      await rig.loop.tick();

      expect(rig.dispatched).toEqual([]);
      expect(await store.listRuns('daily')).toEqual([]);
    });
  });
});

describe('幂等：同一个窗口不许触发两次', () => {
  it('同一个窗口连推两拍，只交出去一次', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(taskOf());
      const rig = rigOn(store);

      await rig.loop.tick();
      // 墙钟往前走一点，但还在同一个窗口的宽限窗里——窗口起点没变。
      rig.setClock(T0 + MINUTE);
      await rig.loop.tick();

      expect(rig.dispatched.map((one) => one.startEpochMs)).toEqual([T0]);
    });
  });

  /**
   * **重启之后同一个窗口不许再跑一次。**
   *
   * 这一条才是幂等键真正扛的那个形态。同一个循环里连推两拍撞不到它——游标已经越过
   * 那个窗口，`evaluateSchedule` 根本不会再把它判成到点。而进程重启会把游标清成
   * `null`（它在内存里，一个进程一份），于是那个窗口**会被重新判成到点**，
   * 挡住它的只剩 `claimRun` 里那条"这个窗口处置过没有"。
   *
   * 少了这一条，一个每天九点的任务在服务反复重启时会反复跑——而运行记录上看得见
   * 两条一模一样的触发，却没有任何一处说得出为什么。
   */
  it('重启之后（游标清空）同一个窗口仍然不再触发', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(taskOf());

      const before = rigOn(store);
      await before.loop.tick();
      expect(before.dispatched.map((one) => one.startEpochMs)).toEqual([T0]);

      // 新循环 = 新进程：游标是空的，那个窗口会被重新判成到点。
      const after = rigOn(store);
      await after.loop.tick();

      expect(after.dispatched).toEqual([]);
      // 盘上仍然只有那一条认领记录，没有第二条。
      expect(
        (await store.listRuns('daily')).filter((one) => one.status === 'claimed'),
      ).toHaveLength(1);
    });
  });

  it('下一个窗口到了照样触发——幂等挡的是重复，不是后续', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(taskOf());
      const rig = rigOn(store);

      await rig.loop.tick();
      rig.setClock(T0 + 5 * MINUTE);
      await rig.loop.tick();

      expect(rig.dispatched.map((one) => one.startEpochMs)).toEqual([T0, T0 + 5 * MINUTE]);
    });
  });
});

describe('错过的窗口：跳过、不补跑、留痕', () => {
  it('停顿一小时之后只跑最新那一个，其余全部记成已跳过', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(taskOf());
      const rig = rigOn(store);

      await rig.loop.tick();
      // 一小时过去了（机器休眠、或一次判定拖得过久）。中间隔了 11 个窗口。
      rig.setClock(T0 + 60 * MINUTE);
      await rig.loop.tick();

      // **只有最新那一个被交出去**：补跑会同时撞上并发上限与限流闸。
      expect(rig.dispatched.map((one) => one.startEpochMs)).toEqual([T0, T0 + 60 * MINUTE]);
      const runs = await store.listRuns('daily');
      const skipped = runs.filter((one) => one.status === 'skipped');
      expect(skipped).toHaveLength(11);
      expect(skipped.map((one) => one.windowKey)).toEqual([
        ...Array.from({ length: 11 }, (_, i) => `sched.v1:daily:${T0 + (i + 1) * 5 * MINUTE}`),
      ]);
    });
  });

  it('超出宽限窗的窗口一次都不跑，只留一条已跳过', async () => {
    await withHome(async (home) => {
      const store = home.store;
      // 每小时一次、宽限窗 5 分钟：醒来时已经晚了 10 分钟，那一次就不再算"到点"。
      await store.writeTask(
        taskOf({ trigger: { kind: 'interval', every: 1, unit: 'hours', anchorEpochMs: T0 } }),
      );
      const rig = rigOn(store);

      await rig.loop.tick();
      rig.setClock(T0 + 60 * MINUTE + 10 * MINUTE);
      await rig.loop.tick();

      expect(rig.dispatched.map((one) => one.startEpochMs)).toEqual([T0]);
      const runs = await store.listRuns('daily');
      expect(runs.filter((one) => one.status === 'skipped').map((one) => one.windowKey)).toEqual([
        `sched.v1:daily:${T0 + 60 * MINUTE}`,
      ]);
    });
  });

  it('留下的那句话说得出主语，且不指向一个不存在的动作', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(
        taskOf({ trigger: { kind: 'interval', every: 1, unit: 'hours', anchorEpochMs: T0 } }),
      );
      const rig = rigOn(store);
      await rig.loop.tick();
      rig.setClock(T0 + 70 * MINUTE);
      await rig.loop.tick();

      const skipped = (await store.listRuns('daily')).find((one) => one.status === 'skipped');

      // 断言的是**信息量**，不是文案：说得出"跳过了"、且说得出"不会补跑"。
      // 两件都是用户据以决定"要不要自己再来一次"的事实。
      expect(skipped?.detail).toBeDefined();
      expect(skipped?.detail).toContain('已跳过');
      expect(skipped?.detail).toContain('不会补跑');
    });
  });
});

describe('一轮跑完就报数——这是那句提示消失的直接原因', () => {
  it('一条任务都没有时照样报数：零任务的服务是健康的，不是卡住的', async () => {
    await withHome(async (home) => {
      const rig = rigOn(home.store);

      await rig.loop.tick();

      expect(rig.rounds.count).toBe(1);
    });
  });

  it('这一拍没有任何任务到点，照样报数', async () => {
    await withHome(async (home) => {
      const store = home.store;
      // 生效区间还没开始：这一拍必然什么都不触发。
      await store.writeTask(
        taskOf({ effectiveRange: { fromDate: '2099-01-01', untilDate: null } }),
      );
      const rig = rigOn(store);

      await rig.loop.tick();

      expect(rig.dispatched).toEqual([]);
      expect(rig.rounds.count).toBe(1);
    });
  });

  it('**一次永不返回的运行不许占住这一拍**', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(taskOf());
      // 交出去之后永远不返回——一次两小时的运行在这一拍里就是这个样子。
      const rig = rigOn(store, { dispatch: () => new Promise<never>(() => undefined) });

      await rig.loop.tick();
      rig.setClock(T0 + 5 * MINUTE);
      await rig.loop.tick();

      // 两拍都跑完了。按运行结束报数的话，这里会是 0——而服务会在 90 秒后
      // 把自己判成卡死，尽管它正干着用户交代的事。
      expect(rig.rounds.count).toBe(2);
    });
  });

  /**
   * **盘上一份坏掉的任务文档，不许让其余任务停摆。**
   *
   * 这一条此前是**假绿的**：它把 `listTasks` 换成一个永不抛的假件，塞进去一条
   * "存得进去但判不了"的任务，测的于是是 `evaluateSchedule` 抛的那条支路。
   * 而产线上抛的是**读盘**那一处——`store.ts` 的规矩是「坏记录显式报错」，
   * 一份手改坏的 JSON 会让整次枚举抛，整轮当场作废，`markScheduled()` 永远不调，
   * 90 秒后 `schedule-stale`，且每一拍都撞上同一份文档、永久如此。
   *
   * 于是现在往**真 store 里写一份真的坏文档**：绕过 `writeTask` 的校验直接落一份
   * JSON，与用户拿编辑器改坏它一字不差。
   */
  it('盘上一份坏掉的任务文档：其余任务照常触发，且照常报数', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(taskOf({ taskId: 'good' }));
      await writeBrokenTask(home, 'broken');
      const rig = rigOn(store);

      await rig.loop.tick();

      // 正常那条一次都没少：这正是此前那次永久停摆里丢掉的东西。
      expect(rig.dispatched.map((one) => one.startEpochMs)).toEqual([T0]);
      expect(rig.errors).toHaveLength(1);
      // **调度确实还推得进**，坏的只是那一条——报成卡住会指向一个错误的方向，
      // 而那个方向（"退出并重新打开应用"）对一份坏在盘上的 JSON 毫无作用。
      expect(rig.rounds.count).toBe(1);
    });
  });

  it('那条痕说得出是哪一份文档、以及该怎么修', async () => {
    await withHome(async (home) => {
      await writeBrokenTask(home, 'broken');
      const rig = rigOn(home.store);

      await rig.loop.tick();

      // 断的是**信息量**不是文案：位置（用户去哪儿改）与下一步（改完就好了）。
      const said = rig.errors.map((one) => (one instanceof Error ? one.message : String(one)));
      expect(said[0]).toContain('broken');
      expect(said[0]).toContain('请修正该文件后重试');
    });
  });

  /** 30 秒一拍、一天 2880 条，五 MiB 的轮转日志九天就把别的线索挤没了。 */
  it('同一份坏文档不会每一拍都刷一条', async () => {
    await withHome(async (home) => {
      await writeBrokenTask(home, 'broken');
      const rig = rigOn(home.store);

      await rig.loop.tick();
      await rig.loop.tick();
      await rig.loop.tick();

      expect(rig.errors).toHaveLength(1);
      // 但每一拍都照常报数——它一直在推进。
      expect(rig.rounds.count).toBe(3);
    });
  });

  it('修好之后又改坏成别的样子：重新报一条', async () => {
    await withHome(async (home) => {
      await writeBrokenTask(home, 'broken');
      const rig = rigOn(home.store);
      await rig.loop.tick();

      // 换一种坏法：这是一条**新的**线索，不该被上一条压住。
      await home.docs.write(automationTaskKey(USER, 'broken'), '{ 不是 JSON');
      await rig.loop.tick();

      expect(rig.errors).toHaveLength(2);
    });
  });

  it('**整个任务目录读不动时不报数**：那时候调度真的没推进', async () => {
    await withHome(async (home) => {
      const store = home.store;
      const broken = {
        ...store,
        scanTasks: async () => {
          throw new Error('读盘失败');
        },
      };
      const rig = rigOn(broken as AutomationStore);

      await rig.loop.tick();

      expect(rig.rounds.count).toBe(0);
      expect(rig.errors).toHaveLength(1);
    });
  });

  it('上一拍还没跑完时整拍跳过，**且不报数**', async () => {
    await withHome(async (home) => {
      const store = home.store;
      let release = (): void => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      /*
       * **卡住的是 `scanTasks`，不是 `listTasks`。**
       *
       * 循环走的是前者（文件头第四条：后者一份坏文档整份失败）。这里从前挡的是
       * `listTasks`，于是那道闸压根不在路上——第一拍不是"卡在列举上"，只是恰好在
       * 真读盘那一串宏任务上还没跑完。用例仍然绿，但它绿的原因与它说的不是同一件事，
       * 而"第二拍撞进来"这个时序也就成了运气而不是构造。
       *
       * **只卡第一拍。** 两拍都卡住的话，重入闸被拿掉之后第二拍会一起停在闸门上，
       * 用例的表现是超时而不是断言失败——那种红看不出被测的是什么。放开第二拍之后，
       * 没有重入闸的实现会当场跑完一整轮并报数，`rounds.count` 立刻对不上。
       */
      const scans = { count: 0 };
      const blocking = {
        ...store,
        scanTasks: async () => {
          scans.count += 1;
          if (scans.count === 1) {
            await gate;
          }
          return { tasks: [], failures: [] };
        },
      };
      const rig = rigOn(blocking as AutomationStore);

      const first = rig.loop.tick();
      // 第一拍还卡在列举上，第二拍撞进来。
      await rig.loop.tick();
      expect(rig.rounds.count).toBe(0);

      release();
      await first;

      // 只有真正跑完的那一拍报了数。
      expect(rig.rounds.count).toBe(1);
    });
  });
});

describe('耗尽的任务写回停用', () => {
  /** 一条只跑一次的任务：`T0` 那一刻触发，此后再无窗口。 */
  const onceTask = () => taskOf({ taskId: 'once', trigger: { kind: 'once', atEpochMs: T0 } });

  it('单次任务跑完之后被停用', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(onceTask());
      const rig = rigOn(store);

      // 第一拍：到点，触发。**这一拍不算耗尽**——那个窗口还没跑。
      await rig.loop.tick();
      expect(rig.dispatched.map((one) => one.startEpochMs)).toEqual([T0]);
      expect((await store.readTask('once'))?.enabled).toBe(true);

      // 第二拍：没有下一个窗口了，这才算耗尽。
      rig.setClock(T0 + MINUTE);
      await rig.loop.tick();

      expect((await store.readTask('once'))?.enabled).toBe(false);
    });
  });

  it('**停用之后不再触发，也不再重复写盘**', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(onceTask());
      const rig = rigOn(store);
      await rig.loop.tick();
      rig.setClock(T0 + MINUTE);
      await rig.loop.tick();

      let writes = 0;
      const counting = {
        ...store,
        writeTask: async (task: AutomationTask) => {
          writes += 1;
          return store.writeTask(task);
        },
      };
      const after = rigOn(counting as AutomationStore);
      after.setClock(T0 + 2 * MINUTE);
      await after.loop.tick();

      expect(after.dispatched).toEqual([]);
      // 已经是停用的就没有可做的事——不要平白写一次盘。
      expect(writes).toBe(0);
    });
  });

  it('过了生效区间末端的周期任务同样被停用', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(
        taskOf({
          taskId: 'bounded',
          effectiveRange: { fromDate: '2026-05-01', untilDate: '2026-05-31' },
        }),
      );
      const rig = rigOn(store);

      // T0 是 2026-06-01，已经过了末端。
      await rig.loop.tick();

      expect(rig.dispatched).toEqual([]);
      expect((await store.readTask('bounded'))?.enabled).toBe(false);
    });
  });

  /**
   * **停用走的是"先读后写"，不是拿这一拍开头那份改。**
   *
   * 手里那份是轮开头读的，中间隔着一整轮的 `await`。拿它写回去等于把这段时间里
   * 用户的任何编辑整份盖掉；重读把窗口收窄到"读完到写完"这一小段。
   */
  it('停用只改「已启用」这一格，不把中途的编辑整份盖掉', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(onceTask());
      const rig = rigOn(store);
      await rig.loop.tick();

      // 用户在两拍之间把这条任务改名了。
      await store.writeTask({ ...onceTask(), name: '用户改过的名字' });
      rig.setClock(T0 + MINUTE);
      await rig.loop.tick();

      const after = await store.readTask('once');
      expect(after?.enabled).toBe(false);
      // 改名活了下来：拿旧快照写回去的话这里会是「每日汇总」。
      expect(after?.name).toBe('用户改过的名字');
    });
  });

  /**
   * 停用是**先读后写**，而"读回来的那一份"有两种不必再写的形态。两条都要有用例：
   * 少了它们，`disableExhausted` 里那道早返回删掉也没人发现，而它挡的是每一拍
   * 都往盘上写一次同样的内容。
   */
  it('读回来时任务已经不在了 → 什么都不做', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(onceTask());
      let wrote = 0;
      const vanishing = {
        ...store,
        // 列举时还在，等到要停用时已经被删掉了——两拍之间用户删掉它就是这个形态。
        readTask: async () => null,
        writeTask: async (task: AutomationTask) => {
          wrote += 1;
          return store.writeTask(task);
        },
      };
      const rig = rigOn(vanishing as AutomationStore);
      await rig.loop.tick();
      rig.setClock(T0 + MINUTE);
      await rig.loop.tick();

      expect(wrote).toBe(0);
      expect(rig.errors).toEqual([]);
    });
  });

  it('读回来时已经是停用的 → 不再写一次盘', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(onceTask());
      let wrote = 0;
      const alreadyOff = {
        ...store,
        readTask: async () => ({ ...onceTask(), enabled: false }),
        writeTask: async (task: AutomationTask) => {
          wrote += 1;
          return store.writeTask(task);
        },
      };
      const rig = rigOn(alreadyOff as AutomationStore);
      await rig.loop.tick();
      rig.setClock(T0 + MINUTE);
      await rig.loop.tick();

      expect(wrote).toBe(0);
    });
  });

  it('任务在两拍之间被删掉时，停用这一步安静收场', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(onceTask());
      const rig = rigOn(store);
      await rig.loop.tick();
      await store.deleteTask('once');

      rig.setClock(T0 + MINUTE);
      await rig.loop.tick();

      // 删掉不是错：整轮照常跑完、照常报数。
      expect(rig.errors).toEqual([]);
      expect(rig.rounds.count).toBe(2);
    });
  });
});

describe('交付没成时不留一句假话', () => {
  it('提交失败会再追一条失败记录，盘上不停在「已提交」', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(taskOf());
      const rig = rigOn(store, {
        dispatch: () => Promise.reject(new Error('工作区不存在')),
      });

      await rig.loop.tick();
      // 交付是 fire-and-forget，落痕排在它后面；轮询到那条记录为止。
      await until(async () =>
        (await store.listRuns('daily')).some((one) => one.status === 'failed'),
      );

      const runs = await store.listRuns('daily');
      expect(runs.map((one) => one.status)).toEqual(['claimed', 'failed']);
      expect(runs[1]?.detail).toContain('工作区不存在');
    });
  });
});

/** 轮询 tick，不是固定墙钟 sleep：判据是条件本身。 */
async function until(predicate: () => Promise<boolean>, budgetMs = 5_000): Promise<void> {
  const deadline = Date.now() + budgetMs;
  while (!(await predicate())) {
    if (Date.now() > deadline) {
      throw new Error('等待超时：条件始终没有成立');
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
  }
}

/**
 * **收场时等在飞的那些落地。**
 *
 * `stop()` 只置停表位，对**已经交出去的 dispatch** 没有任何约束（文件头第一条：
 * 它刻意不被 await）。产线上的后果是：一次干净的 `daemon.stop()` 之后，那次交付
 * 会在会话锁已经交还之后才取到一把新锁，而进程随即退出——盘上留下一把 pid 已死的
 * 锁，**把正常关机与崩溃变得一模一样**。
 */
describe('quiesce：等在飞的落地，但不许无限等', () => {
  it('交付还没返回时不返回，交付落地之后才返回', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(taskOf());
      let land = (): void => undefined;
      const inFlight = new Promise<void>((resolve) => {
        land = resolve;
      });
      const rig = rigOn(store, { dispatch: () => inFlight });
      await rig.loop.tick();

      let settled = false;
      const waiting = rig.loop.quiesce().then(() => {
        settled = true;
      });
      // 让出一轮事件循环给它一个**真实的出错机会**：交付还没落地，它就不该返回。
      await Promise.resolve();
      expect(settled).toBe(false);

      land();
      await waiting;

      expect(settled).toBe(true);
    });
  });

  /**
   * **超时不是可选的。** `stop()` 的调用点之一是 `SIGTERM` 的处理器；等不完就是
   * 进程收到 `SIGTERM` 之后不退出，而那时用户唯一的下一步是 `SIGKILL`——那一刀会把
   * 这里想保住的东西（会话锁交还）连根切掉。
   */
  it('交付永远不返回时照样返回——超时之后收场继续走', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(taskOf());
      const rig = rigOn(store, { dispatch: () => new Promise<never>(() => undefined) });
      await rig.loop.tick();

      // 判据是"它返回了"，不是"它睡了 20 毫秒"：永远不返回的话这条用例会超时红掉。
      await expect(rig.loop.quiesce(20)).resolves.toBeUndefined();
    });
  });

  it('一件在飞的都没有时立刻返回', async () => {
    await withHome(async (home) => {
      const rig = rigOn(home.store);

      await expect(rig.loop.quiesce()).resolves.toBeUndefined();
    });
  });
});

/**
 * **这一块能力被用户停用时，循环当拍就不再交付。**
 *
 * 停用的落点是持久的用户偏好（桌面宿主的 `capabilities/disabled.json`），而这个循环
 * 在后台服务启动时一次性起、此后一直转。判定放在启动那一刻的后果很具体：用户在
 * 界面上关掉之后，**任务照跑，直到他重启后台服务为止**——而界面上写着"已停用"。
 * 于是判定放在每一拍（`design.md` §7.3）。
 *
 * **接缝而不是配置值**：值在启动那一刻取一次就固化了，那正是这里要避免的形态。
 */
describe('能力块停用：当拍就不再交付', () => {
  it('关着时一次都不交付，也不往运行记录里写任何一条', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(taskOf());
      const rig = rigOn(store, { enabled: () => false });

      await rig.loop.tick();

      expect(rig.dispatched).toEqual([]);
      expect(await store.listRuns('daily')).toEqual([]);
    });
  });

  /**
   * **本条是"每一拍读一次"与"启动时读一次"的唯一分水岭。**
   *
   * 两种实现在第一拍上给出完全相同的结果；区别只在第二拍——启动时读一次的那种会
   * 一直用着开头那个答案。所以判据必须落在**同一个循环里两拍之间翻转**上。
   */
  it('开关每一拍读一次：这一拍关着、下一拍开着，下一拍就交付得出来', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(taskOf());
      const state = { on: false, asked: 0 };
      const rig = rigOn(store, {
        enabled: () => {
          state.asked += 1;
          return state.on;
        },
      });

      await rig.loop.tick();
      expect(rig.dispatched).toEqual([]);

      state.on = true;
      await rig.loop.tick();

      expect(rig.dispatched.map((one) => one.startEpochMs)).toEqual([T0]);
      // 元断言：真的问了两次。只问一次的实现上面那条也可能因为别的原因绿。
      expect(state.asked).toBe(2);
    });
  });

  /**
   * 反过来也要成立：**开着的时候关掉，下一拍立刻停**。
   *
   * 只测"关着→开着"的话，一个恒返回 `true` 的实现照样绿。
   */
  it('这一拍开着、下一拍关掉，下一拍就不再交付', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(taskOf());
      const state = { on: true };
      const rig = rigOn(store, { enabled: () => state.on });

      await rig.loop.tick();
      expect(rig.dispatched.map((one) => one.startEpochMs)).toEqual([T0]);

      state.on = false;
      rig.setClock(T0 + 5 * MINUTE);
      await rig.loop.tick();

      // 下一个窗口已经到点了，而它一次都没被交出去。
      expect(rig.dispatched.map((one) => one.startEpochMs)).toEqual([T0]);
    });
  });

  /**
   * **关着的那一拍照常报数。**
   *
   * 不报数的后果是 `3 × tick` 之后后台服务把自己判成 `schedule-stale`，而那一档的
   * 指引是"请退出并重新打开应用"——它对不上病因（用户自己关掉了这一块），而且重开
   * 一次改变不了一条持久的偏好。一个被用户关掉的能力块不是一个卡住的调度器，
   * 与"装了零条任务的服务是健康的"是同一条。
   */
  it('关着的那一拍照常报数——被关掉不等于卡住', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(taskOf());
      const rig = rigOn(store, { enabled: () => false });

      await rig.loop.tick();

      expect(rig.rounds.count).toBe(1);
      expect(rig.errors).toEqual([]);
    });
  });

  /**
   * **停用期间不攒补跑，也不刷出一屏「已跳过」**（`design.md` §7.4）。
   *
   * 游标在内存里、一个进程一份，而"没有历史就没有错过可言"是 `evaluateSchedule`
   * 自己的规矩。停用那一段没有任何判定发生，因此重新启用时的正确起点是"从现在开始"
   * ——留着旧游标的话，关掉一周再打开会在运行记录里刷出一批"已跳过"，而那是噪音
   * 不是信息（落盘游标当初被否掉的理由一字不差）。
   */
  it('关掉一段时间再打开：只跑当下那一个，不补一屏已跳过', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(taskOf());
      const state = { on: true };
      const rig = rigOn(store, { enabled: () => state.on });

      await rig.loop.tick();
      state.on = false;
      // 关着的这一小时里横跨 12 个窗口。
      rig.setClock(T0 + 60 * MINUTE);
      await rig.loop.tick();

      state.on = true;
      await rig.loop.tick();

      expect(rig.dispatched.map((one) => one.startEpochMs)).toEqual([T0, T0 + 60 * MINUTE]);
      expect((await store.listRuns('daily')).filter((one) => one.status === 'skipped')).toEqual([]);
    });
  });

  /**
   * **问不出来时按开着算，并把那条错报出去。**
   *
   * 极性照 `readDisabledCapabilities` 那条既有裁决："读不出来即当作没关过"——这份
   * 偏好不是安全边界（能力块与 core 同信任级）。反过来（问不出来就停）会让一次
   * 读盘失误安静地关掉一整块功能，而用户界面上那一格仍写着"已启用"。
   */
  it('开关自己抛错时按开着算，并留下一条错', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(taskOf());
      const rig = rigOn(store, {
        enabled: () => {
          throw new Error('偏好读不回来');
        },
      });

      await rig.loop.tick();

      expect(rig.dispatched.map((one) => one.startEpochMs)).toEqual([T0]);
      expect(rig.errors).toHaveLength(1);
    });
  });

  /**
   * **开关那一侧允许是异步的，而一次 reject 与一次 throw 必须同一档。**
   *
   * 这条接缝的返回值写着 `boolean | Promise<boolean>`，产线上桌面宿主那一侧要读盘
   * （`capabilities/disabled.json`），于是"问不出来"最可能的形态恰恰是 reject 而不是
   * throw。少了 `await`，那次 reject 会从 `blockEnabled` 的 catch 底下漏过去，落点是
   * 一条定时器回调——Node 22 对无人处理的 rejection 的反应是把整个后台服务干掉。
   */
  it('开关给回来的是一个 reject 的 promise 时，同样按开着算并留一条错', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(taskOf());
      const rig = rigOn(store, {
        enabled: () => Promise.reject(new Error('偏好读不回来')),
      });

      // 这一拍自己不许炸：炸出去就是那条能把服务干掉的 rejection。
      await rig.loop.tick();

      expect(rig.dispatched.map((one) => one.startEpochMs)).toEqual([T0]);
      expect(rig.errors).toHaveLength(1);
      expect(rig.rounds.count).toBe(1);
    });
  });

  /**
   * **同一条"问不出来"不许每一拍刷一条**（`loop.ts` 文件头第六条末尾）。
   *
   * 算术与坏文档那条一字不差：30 秒一拍、一天 2880 条，五 MiB 的轮转日志九天就把
   * 别的线索挤没了。这一条的成因还更容易长期赖着——一份改坏的偏好文档，用户不动它
   * 就永远读不回来。
   */
  it('开关连着三拍都问不出来，只留一条错——而且照样报数', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(taskOf());
      const rig = rigOn(store, {
        enabled: () => {
          throw new Error('偏好读不回来');
        },
      });

      await rig.loop.tick();
      await rig.loop.tick();
      await rig.loop.tick();

      expect(rig.errors).toHaveLength(1);
      // 去重的是日志，不是判定：每一拍照常按开着算、照常报数。
      expect(rig.rounds.count).toBe(3);
    });
  });

  /** 换一种坏法是一条**新的**线索，不该被上一条压住（与坏文档那条同一条规矩）。 */
  it('换一种问不出来的措辞：重新报一条', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(taskOf());
      const state = { reason: '偏好读不回来' };
      const rig = rigOn(store, {
        enabled: () => {
          throw new Error(state.reason);
        },
      });

      await rig.loop.tick();
      state.reason = '偏好文档权限不足';
      await rig.loop.tick();

      expect(rig.errors).toHaveLength(2);
    });
  });

  /**
   * **中间恢复过一次之后再坏，重新报一条。**
   *
   * 去重只压"连着的同一条"。用户修好了、过一阵又改坏成同样的样子，那是**第二次**
   * 故障——把它压掉就等于用一条早已过去的记录，回答一个此刻正在发生的问题。
   */
  it('恢复过一次之后同样的毛病再犯，重新报一条', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(taskOf());
      const state = { broken: true };
      const rig = rigOn(store, {
        enabled: () => {
          if (state.broken) {
            throw new Error('偏好读不回来');
          }
          return true;
        },
      });

      await rig.loop.tick();
      state.broken = false;
      await rig.loop.tick();
      state.broken = true;
      await rig.loop.tick();

      expect(rig.errors).toHaveLength(2);
    });
  });

  it('不提供这个接缝即恒开——命令行那一路今天走的就是这一档', async () => {
    await withHome(async (home) => {
      const store = home.store;
      await store.writeTask(taskOf());
      const rig = rigOn(store);

      await rig.loop.tick();

      expect(rig.dispatched.map((one) => one.startEpochMs)).toEqual([T0]);
    });
  });
});

/**
 * **起循环要出示单实例锁**（`design.md` §6.1、`loop.ts` 文件头第七条）。
 *
 * 这一组守的不是调度语义，是**装配纪律**：从前"只有后台服务那个组合根起循环"是一句
 * 写在表格里的约定，一个装配文件少想一步就破。破了之后的现象是**没有现象**——
 * `claimRun` 的幂等靠进程内串行队列，两个进程各排各的队，同一个窗口被认领两次、
 * 任务执行两遍，沿途一处都不报错。
 *
 * 因此判据落在"**拿不出锁的进程一拍都跑不起来**"上，而不是落在某个进程的名字上。
 */
describe('不持锁的进程起不了循环', () => {
  /** 一份到点就该触发的任务，用来证明"没起来"是真的没起来。 */
  async function dueTask(store: AutomationStore): Promise<void> {
    await store.writeTask(taskOf());
  }

  it('一把都拿不出来时当场抛，且定时器一次都没排上', async () => {
    await withHome(async (home) => {
      await dueTask(home.store);
      const scheduled: number[] = [];
      const start = (): void => {
        startScheduleLoop({
          store: home.store,
          now: () => T0,
          dispatch: () => Promise.resolve(),
          tickIntervalMs: 30_000,
          schedule: (_fn: () => void, intervalMs: number) => {
            scheduled.push(intervalMs);
            return () => undefined;
          },
          onRoundComplete: () => undefined,
          // 命令行那个组合根不取锁，于是它出示得出来的就是"什么都没有"。
        } as unknown as Parameters<typeof startScheduleLoop>[0]);
      };

      /*
       * **断的是那条错说得出什么，不是它抛没抛。**
       *
       * 读者是装配者（落点是后台服务的 stderr 与排障日志），而一句光秃秃的"起循环
       * 失败"会让读到它的人去查循环——真正的下一步只有一句话说得清：**先取到单实例
       * 锁**。后一条同样必要：少了"会执行两遍"这半句，读到的人完全可能判断成一道
       * 可以先绕过去的检查，而绕过去之后沿途一处都不会报错。
       */
      expect(start).toThrow(/单实例锁/);
      expect(start).toThrow(/两遍/);

      // 抛在排表之前：一个"起失败了"却仍然每拍都在跑的循环是最坏的那一档。
      expect(scheduled).toEqual([]);
      expect(await home.store.listRuns('daily')).toEqual([]);
    });
  });

  /**
   * **抢不到锁的那个结果递进来同样起不了。**
   *
   * 这一条与上一条不是同一件事：上面那个是"压根没想到要拿锁"，这个是"拿了、没抢到、
   * 却接着往下走"。后者正是 `acquireSingleInstance()` 的返回值形状允许的那种误用
   * （它是判别联合，`ok: false` 那一支上还挂着持有者信息，读起来很像一个可用的句柄）。
   */
  it('抢锁失败的那个结果递进来也起不了，一次触发都不会交出去', async () => {
    await withHome(async (home) => {
      await dueTask(home.store);
      const dispatched: unknown[] = [];

      expect(() =>
        startScheduleLoop({
          lock: { ok: false, port: 15_308, home: '/tmp/other-home' },
          store: home.store,
          now: () => T0,
          dispatch: (task: unknown) => {
            dispatched.push(task);
            return Promise.resolve();
          },
          tickIntervalMs: 30_000,
          schedule: () => () => undefined,
          onRoundComplete: () => undefined,
        } as unknown as Parameters<typeof startScheduleLoop>[0]),
      ).toThrow(/单实例锁/);

      expect(dispatched).toEqual([]);
      expect(await home.store.listRuns('daily')).toEqual([]);
    });
  });

  /**
   * **`release` 是真伪的判据，不是装饰。**
   *
   * 一个随手拼出来的 `{ ok: true }` 与一把真锁的差别就在于它还锁不还锁得掉。少了这一
   * 格判定，绕过这道闸只需要在装配里多写四个字符，而那恰恰是"少想一步"最容易写出的
   * 形状。
   */
  it('只有一句“我有锁”而还不掉的赝品同样起不了', async () => {
    await withHome(async (home) => {
      await dueTask(home.store);

      expect(() =>
        startScheduleLoop({
          lock: { ok: true },
          store: home.store,
          now: () => T0,
          dispatch: () => Promise.resolve(),
          tickIntervalMs: 30_000,
          schedule: () => () => undefined,
          onRoundComplete: () => undefined,
        } as unknown as Parameters<typeof startScheduleLoop>[0]),
      ).toThrow(/单实例锁/);

      expect(await home.store.listRuns('daily')).toEqual([]);
    });
  });

  it('持锁的那个进程照常起得来，也照常触发', async () => {
    await withHome(async (home) => {
      await dueTask(home.store);
      const rig = rigOn(home.store);

      await rig.loop.tick();

      expect(rig.dispatched.map((one) => one.startEpochMs)).toEqual([T0]);
    });
  });
});
