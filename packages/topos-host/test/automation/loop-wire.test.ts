/**
 * **调度主循环真的被接起来了**——这一份守的是 Wire，不是实现。
 *
 * 实现那一半在 `loop.test.ts`：那里用假件驱动，验的是"到点触发、幂等、跳过留痕、
 * 一轮跑完就报数"这几条语义。本文件验的是另一件事：`startDaemon()` 里**真的**起了
 * 那个循环，且它真的把 `markScheduled()` 调了。
 *
 * 这个区分不是洁癖。本块之前的现场恰好是「契约只有一侧」：`markScheduled()` 有接口
 * 声明（`main.ts`）、有实现（`health/heartbeat.ts`）、有用例（`health/heartbeat.test.ts`
 * 与 `daemon-lifecycle.test.ts` 都在调它），**全仓零生产调用者**。那些用例全绿，而
 * 后台服务起来 90 秒后必然、且永久地把自己报成 `schedule-stale`——
 * 「后台服务的进程仍在，但定时任务的调度已停止推进」。
 *
 * 于是本文件的断言一律**不许自己调 `daemon.markScheduled()`**：那正是被冒充掉的那一步。
 * 它只推虚拟时钟、只驱动注入的定时器接缝，剩下的必须由产线代码自己走完。
 */
import { readFileSync, readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { parseSchedulerProgress, schedulerProgressPath } from '@topos/plugin-automation/node';
import { automationStoreFor } from '@topos/plugin-automation/node/host-state';
import { writeDisabledCapabilities } from '@/capability-state.js';
import { daemonHeartbeatPath, startDaemon, type DaemonHandle } from '@/main.js';
import { readHealth } from '@/health/index.js';

import { provisionModel, tempHome } from '../support.js';
import { TEST_PLUGIN_CATALOG } from '../capability-fixture.js';

const running: DaemonHandle[] = [];
const dirs: string[] = [];

afterEach(async () => {
  for (const one of running.splice(0)) {
    await one.stop();
  }
  /*
   * **收场之后仍可能有在飞的写入。** `daemon.stop()` 等的是"交付被受理"，不是"那次
   * 运行彻底收完了"——宿主没有后者这个可等待的信号（`support.ts` 的 `removeWhenQuiet`
   * 记着同一个口子）。于是 `rm` 会与 run driver 收尾时对 `runs/` 的写入抢在一起，
   * 现象是 `ENOTEMPTY`，红在一条与被测的事情毫无关系的地方。
   * `maxRetries` 覆盖的正是这一档。
   */
  await Promise.all(
    dirs
      .splice(0)
      .map((one) => rm(one, { recursive: true, force: true, maxRetries: 20, retryDelay: 25 })),
  );
});

/** 一条收得到 stderr 的假流。**不许让用例去劫持进程真正的 stderr。** */
function sink() {
  const lines: string[] = [];
  return {
    lines,
    stream: {
      write: (chunk: string | Uint8Array) => {
        lines.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
        return true;
      },
    },
  };
}

/**
 * 等一个条件成立。**轮询 tick，不是固定墙钟 sleep**：等待的判据是条件本身，
 * `setTimeout` 只用来让出事件循环（与 `support.ts` 的 `removeWhenQuiet` 同一条规矩）。
 */
async function until(predicate: () => boolean | Promise<boolean>, budgetMs = 5_000): Promise<void> {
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

function lastRound(home: string): number | null {
  try {
    return (
      parseSchedulerProgress(readFileSync(schedulerProgressPath(home, 'local'), 'utf8'))
        ?.lastRoundEpochMs ?? null
    );
  } catch {
    return null;
  }
}

const TICK_MS = 1_000;

/**
 * 起一个后台服务，并**把调度定时器换成手动的**。
 *
 * 定时器是接缝而不是真 `setInterval`，理由与 `HeartbeatTimerSeam` 一字不差：
 * 固定墙钟 sleep 在本仓不算等待，而这里全部的语义都在"第几拍发生了什么"上。
 */
async function start(options: { readonly now: () => number }) {
  const home = await tempHome();
  dirs.push(home);
  const err = sink();
  const ticks: Array<() => void> = [];
  const daemon = await startDaemon({
    target: { home, userId: 'local' },
    pluginCatalog: TEST_PLUGIN_CATALOG,
    argv: [],
    stderr: err.stream,
    now: options.now,
    // 心跳间隔取得很大：本文件要判的是**调度**那一档，不能先撞上心跳陈旧。
    beatIntervalMs: 600_000,
    scheduleIntervalMs: TICK_MS,
    scheduleTimer: (fn) => {
      ticks.push(fn);
      return () => {
        ticks.splice(ticks.indexOf(fn), 1);
      };
    },
  });
  running.push(daemon);
  return { daemon, home, ticks, err };
}

describe('调度主循环起在后台服务里', () => {
  /**
   * **这一条是本块的正判据**，它重现的就是用户报的那个现象。
   *
   * 一条任务都没有的后台服务必须报"运行正常"。"没有任务要跑"与"跑不动了"是两件事，
   * 而把前者报成后者，等于让一个完全健康的服务每次打开都弹一句要人重启应用的话——
   * 而重启改变不了任何事。
   */
  it('装了零条任务的后台服务，跨过三个调度间隔之后仍然判「运行正常」', async () => {
    let clock = 1_700_000_000_000;
    const { daemon, home, ticks } = await start({ now: () => clock });

    // 前提坐实：盘上一条任务都没有。用户很可能一条都没建过。
    expect(await automationStoreFor(daemon.host).listTasks()).toEqual([]);
    // 循环真的被起起来了。零个回调 = 没有任何东西会推进调度，也就是本块要修的那个现场。
    expect(ticks.length).toBeGreaterThan(0);

    // 三个调度间隔过去了。**不许在这里替产线调 `markScheduled()`。**
    clock += 3 * TICK_MS + 1;
    for (const tick of [...ticks]) {
      tick();
    }
    await until(() => lastRound(home) !== null);
    daemon.heartbeat.beat();

    const progress = parseSchedulerProgress(
      readFileSync(schedulerProgressPath(home, 'local'), 'utf8'),
    );
    expect(progress?.lastRoundEpochMs).toBe(clock);

    const health = readHealth({ path: daemonHeartbeatPath(home), nowEpochMs: clock });
    expect(health.reason).toBe('healthy');
    expect(health.state).toBe('running');
  });

  /*
   * **本文件刻意只起两个后台服务。**
   *
   * 每起一个就多占一把单实例锁，而那把锁的端口是数据根路径推导出来的
   * （`single-instance.ts`）——同时活着的临时数据根越多，两个撞上同一个端口的概率越高。
   * 全仓并行跑的时候这已经是一条真实的偶发失败（`single-instance.ts` 自己估过：
   * 十个数据根并存约两千分之一，而全量用例远不止十个）。那条口子不在本块范围里，
   * 但本文件没有理由往上加码：**"循环真的起起来了"这条断言并入上面那一条**，
   * 它本来就是那条用例通过的前提。
   */
  /**
   * **整条链路一次走通**：到点 → 交付 → 真的起了一次运行 → 结局回写进运行记录。
   *
   * 这一条刻意用**真 driver**（`startDaemon` 本来也不让注入假的）。
   *
   * 判据落在**第二条记录存在、且它不是 `claimed`** 上。区分力就在这里：接上结局回写
   * 之前，这个窗口在盘上**只有一条** `claimed`，永远等不到第二条。至于那条结局是
   * `succeeded` 还是 `failed`，取决于这台机器上那次运行的真实遭遇（模型档案指向
   * `127.0.0.1:9`），**两种都证明这条线通了**——而把它钉死成其中一种，等于让判据
   * 依赖一个与本条无关的环境事实。
   */
  it('到点触发一次真运行，结局真的回写进运行记录', async () => {
    const clock = 1_700_000_000_000;
    const { daemon, ticks } = await start({ now: () => clock });
    const store = automationStoreFor(daemon.host);
    await daemon.host.createWorkspace('w1', 'w1');
    await provisionModel(daemon.host);
    await store.writeTask({
      taskId: 'wired',
      name: '接线检查',
      enabled: true,
      workspaceId: 'w1',
      prompt: '说一句话',
      approvedMode: 'read-only',
      timeZone: 'UTC',
      graceSeconds: 300,
      effectiveRange: { fromDate: null, untilDate: null },
      trigger: { kind: 'interval', every: 5, unit: 'minutes', anchorEpochMs: clock },
    });

    for (const tick of [...ticks]) {
      tick();
    }

    // 等结局落盘。**轮询条件是记录本身**，不是睡一觉。
    await until(
      async () => (await store.listRuns('wired')).some((one) => one.status !== 'claimed'),
      20_000,
    );
    const runs = await store.listRuns('wired');
    // 交付留痕仍在第一条：结局是**追加**的，不是把它改掉（只追加的审计流）。
    expect(runs).toHaveLength(2);
    expect(runs[0]?.status).toBe('claimed');
    expect(['succeeded', 'failed']).toContain(runs[1]?.status);
    // 结局那条带着一句话——没有它，界面上"跑完了"与"还在跑"分不开。
    expect(runs[1]?.detail).toBeDefined();
  });

  it('收场之后循环停表——不留一个还在跑的定时器', async () => {
    const clock = 1_700_000_000_000;
    const { daemon, ticks } = await start({ now: () => clock });
    const handle = running.splice(running.indexOf(daemon), 1)[0];

    await handle?.stop();

    expect(ticks.length).toBe(0);
  });
});

/**
 * **收场要等在飞的交付落地，否则盘上留下一把 pid 已死的会话锁。**
 *
 * `stop()` 的注释声称挡住了这件事（"一次刚好落在这段窗口里的触发会在会话锁已经交还
 * 之后重新取一把……那把锁就留在盘上，冒充'上次崩了'"），但 `loop.stop()` 只置停表位：
 * 对**已经在跑的那一轮**和**已经交出去的 dispatch** 没有任何约束
 * （后者刻意不被 await，`loop.ts` 文件头第一条）。
 *
 * 实测过：推一拍让任务到点、紧接着 `daemon.stop()`，盘上躺着
 * `locks/sessions/auto-….json`，而运行记录是 `['claimed','failed']`——那次交付
 * 撞上了「process 作用域已关闭」。
 *
 * 代价不是"锁死了"（存活性判定接管得了），是**正常关机与崩溃在盘上长得一模一样**，
 * 而那把留在盘上的锁是 sidecar 崩掉之后唯一剩下的线索。
 */
describe('收场等在飞的交付落地', () => {
  /** 这个数据根下此刻还留着的会话锁。**直接读盘**：宿主这时已经拆了。 */
  function locksOnDisk(home: string): readonly string[] {
    try {
      return readdirSync(path.join(home, 'locks', 'sessions'));
    } catch {
      // 一把都没取过时这个目录压根不存在。
      return [];
    }
  }

  it('推一拍让任务到点，紧接着收场：盘上一把会话锁都不留', async () => {
    const clock = 1_700_000_000_000;
    const { daemon, home, ticks } = await start({ now: () => clock });
    const store = automationStoreFor(daemon.host);
    await daemon.host.createWorkspace('w1', 'w1');
    await provisionModel(daemon.host);
    await store.writeTask({
      taskId: 'quiesce',
      name: '收场检查',
      enabled: true,
      workspaceId: 'w1',
      prompt: '说一句话',
      approvedMode: 'read-only',
      timeZone: 'UTC',
      graceSeconds: 300,
      effectiveRange: { fromDate: null, untilDate: null },
      trigger: { kind: 'interval', every: 5, unit: 'minutes', anchorEpochMs: clock },
    });
    const handle = running.splice(running.indexOf(daemon), 1)[0];

    // 到点，交付被交出去——**不等它**，紧接着就收场。这正是产线上的那个窗口。
    for (const tick of [...ticks]) {
      tick();
    }
    await handle?.stop();

    /*
     * **判据落在"收场等到了那一轮"上**，因为它是有区分力的那一层。
     *
     * 下面那条"盘上不留锁"是用户真正在意的后果，但它在这台机器上**不稳定地**成立：
     * 交付与 `releaseSessionLocks()` 是两条在赛跑的路，谁先到取决于这一刻的 I/O。
     * 而"那一轮跑完了没有"是确定的——`onRoundComplete` 只在整轮走完时被调，
     * 于是这一格非空就等于"`stop()` 真的等到了在飞的那些"。
     * 拿不确定的那条当判据，就是把一条看运气的用例写进门禁。
     */
    expect(lastRound(home)).not.toBeNull();
    expect(locksOnDisk(home)).toEqual([]);
  });
});

/**
 * **「定时任务」这一块被停用之后，循环当拍就不再交付**（`design.md` §7.3）。
 *
 * 语义那一半在 `@topos/plugin-automation` 的 `test/node/loop.test.ts`（接缝关着就
 * 不交付、每一拍问一次、关着照样报数）。**这一份守的是 Wire**：`startDaemon()` 真的
 * 把那条接缝接到了宿主的能力块判定上。
 *
 * 少了这一行的现象与本文件开头那次事故同类：判定有实现、有用例、有导出，而产线上
 * 没有人调它——用户在界面上关掉「定时任务」，任务照跑，直到他重启后台服务为止，
 * 而那一页上写着"已停用"。
 *
 * **停用发生在服务起来之后**，这是本条唯一的区分力所在：起循环那一刻读一次的实现
 * 会在这里拿到"开着"，于是照常交付。
 */
describe('能力块停用之后，调度不再交付', () => {
  /** 一条此刻就到点的任务。两条用例共用，免得两处各写一遍字段。 */
  async function writeDueTask(daemon: DaemonHandle, taskId: string, clock: number): Promise<void> {
    await daemon.host.createWorkspace('w1', 'w1');
    await provisionModel(daemon.host);
    await automationStoreFor(daemon.host).writeTask({
      taskId,
      name: '停用检查',
      enabled: true,
      workspaceId: 'w1',
      prompt: '说一句话',
      approvedMode: 'read-only',
      timeZone: 'UTC',
      graceSeconds: 300,
      effectiveRange: { fromDate: null, untilDate: null },
      trigger: { kind: 'interval', every: 5, unit: 'minutes', anchorEpochMs: clock },
    });
  }

  it('服务起来之后才停用，下一拍一条运行记录都不写；重新启用后立刻恢复', async () => {
    const clock = 1_700_000_000_000;
    const { daemon, ticks } = await start({ now: () => clock });
    const store = automationStoreFor(daemon.host);
    await writeDueTask(daemon, 'gated', clock);

    // 起来之后才关。起循环那一刻读一次的实现在这里已经拿到了"开着"。
    await writeDisabledCapabilities(daemon.host.process.docs, new Set(['automation']));
    for (const tick of [...ticks]) {
      tick();
    }
    /*
     * **屏障取"那一轮跑完了"**，不是睡一觉：关着的那一拍照常报数（那是插件那边
     * 的裁决——被用户关掉不等于调度卡住），于是这一格从 `null` 变成非空就等于
     * "这一拍真的走完了"。此刻运行记录仍然是空的，才说明它一条都没交出去。
     */
    await until(() => lastRound(daemon.host.process.home) !== null);
    expect(await store.listRuns('gated')).toEqual([]);

    // **正判据**：同一条任务、同一个窗口，拨回来就交付得出来。缺了这一半，
    // 上面那条在"这条任务本来就不会触发"时同样绿。
    await writeDisabledCapabilities(daemon.host.process.docs, new Set());
    for (const tick of [...ticks]) {
      tick();
    }
    await until(async () => (await store.listRuns('gated')).length > 0, 20_000);

    expect((await store.listRuns('gated'))[0]?.status).toBe('claimed');
  });
});

/**
 * **接线那一格：偏好读不回来时，那条痕每拍只说一次。**
 *
 * 这一条守的是 `main.ts` 的 `automationEnabledProbe` 真的把去重器**装在了闭包外面**。
 * 去重器本身（`createCapabilityStateTrace`）有自己的四条纯函数用例，但那四条一条都
 * 碰不到接线——把 `const trace = ...` 挪进返回的那个 async 箭头里（每拍拿一个新的），
 * **四条全绿，而一天 2880 行原样回来**。
 *
 * 这一格值得单独守，因为这条缝正是它自己刚修好的那一条：`readDisabledCapabilities`
 * 兜住坏文档之后不再抛，循环内部那个去重器（`createSwitchReporter`）就此不可达，
 * 而两侧的用例各自都绿。**Red → Green → Refactor → Wire 的第四步。**
 */
describe('能力开关读不回来时，那条痕不刷屏', () => {
  const TRACE_MARK = '无法读取能力块的启用偏好';

  it('连着三拍都读不回来，日志里只有一行', async () => {
    let clock = 1_700_000_000_000;
    const { daemon, ticks, err } = await start({ now: () => clock });
    // 手工改坏那份偏好——模拟的就是用户拿编辑器写的那一下。
    await daemon.host.process.docs.write('capabilities/disabled.json', '{ 这不是 JSON');

    /*
     * **等的是"这一拍真的跑完了"，不是"日志里出现了那行字"。**
     *
     * 后者第一拍就满足，于是后两拍紧接着推下去，被循环的重入闸原样吞掉——三拍里
     * 实际只走了一拍，而那样的话去重有没有生效根本问不出来（第一版就是这么写的，
     * 把去重器挪进闭包里的变异照绿）。插件记录的 `lastRoundEpochMs` 由 `onRoundComplete`
     * 推进，它变了才说明上一拍收了工；墙钟每轮前进一格，是为了让"变了"看得见。
     */
    for (let round = 0; round < 3; round += 1) {
      const before = lastRound(daemon.host.process.home);
      clock += TICK_MS + 1;
      for (const tick of [...ticks]) {
        tick();
      }
      await until(() => lastRound(daemon.host.process.home) !== before);
    }

    expect(err.lines.filter((line) => line.includes(TRACE_MARK))).toHaveLength(1);
  });

  /**
   * 顺带把极性也钉在真接线上：**读不出来即当作没关过**。那份偏好不是安全边界，
   * 反过来会让一次读盘失误安静地关掉一整块功能，而界面上仍写着"已启用"。
   */
  it('读不出来仍然按开着算——调度照常推进', async () => {
    let clock = 1_700_000_000_000;
    const { daemon, ticks } = await start({ now: () => clock });
    await daemon.host.process.docs.write('capabilities/disabled.json', '{ 这不是 JSON');

    clock += TICK_MS + 1;
    for (const tick of [...ticks]) {
      tick();
    }

    await until(() => lastRound(daemon.host.process.home) !== null);
    expect(lastRound(daemon.host.process.home)).not.toBeNull();
  });
});
