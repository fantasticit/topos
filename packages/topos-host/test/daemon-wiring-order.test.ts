/**
 * `wireDaemon` 那条装配阶梯的**两头**：什么必须排在最前，什么必须排在最后，
 * 以及"任何一处抛出去调用方会倒着拆干净"这句设计前提是不是真的成立。
 *
 * 这两条都测不进 `daemon-lifecycle.test.ts`：它验的是"装好之后是什么样"，
 * 而这里问的是"装到一半、以及装的过程中每一刻是什么样"。两个问题的观测点不同——
 * 后者只有在装配途中被别人调到的那几个函数里才看得见，所以本文件用模块替身，
 * 且**每一个替身都原样转调真件**：要看的是顺序，不是把产线换成假的。
 */
import { rm } from 'node:fs/promises';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { startDaemon, type DaemonHandle } from '@/main.js';

import { tempHome } from './support.js';

const spied = vi.hoisted(() => ({
  /** `startListening` 被调到的那一刻，宿主上到底有没有后台服务探针。 */
  probeAtListen: [] as boolean[],
  /** 每起一个调度循环记一格，格子里是它被 `stop()` 了几次。 */
  loopStops: [] as number[],
}));

/*
 * **观测点一：开端口那一刻。** 探针装晚了的话，从这一刻到装上探针那段窗口里
 * `automation.list` 会答「本进程压根没有后台服务这东西」——那句话够得着界面，
 * 而它是假的。`startListening` 收到的第一个参数就是宿主本人，问一句即可。
 */
vi.mock('@/listen.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/listen.js')>();
  const { hostPluginRuntimeFor } = await import('@/plugin-runtime.js');
  return {
    ...actual,
    startListening: async (options: Parameters<typeof actual.startListening>[0]) => {
      spied.probeAtListen.push(hostPluginRuntimeFor(options.host) !== undefined);
      return actual.startListening(options);
    },
  };
});

/*
 * **观测点二：循环的 `stop()`。** 真件照起，只在它的停表上挂一个计数——
 * 换成假循环的话，"它真的被起起来了"这件事会跟着一起假掉。
 */
vi.mock('@/plugin-runtime.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/plugin-runtime.js')>();
  return {
    ...actual,
    createHostPluginRuntime: (options: Parameters<typeof actual.createHostPluginRuntime>[0]) => {
      const real = actual.createHostPluginRuntime(options);
      return {
        ...real,
        installProcesses: async () => {
          const installed = await real.installProcesses();
          const slot = spied.loopStops.push(0) - 1;
          return {
            dispose: async () => {
              spied.loopStops[slot] = (spied.loopStops[slot] ?? 0) + 1;
              await installed.dispose();
            },
          };
        },
      };
    },
  };
});

const running: DaemonHandle[] = [];
const dirs: string[] = [];

afterEach(async () => {
  for (const one of running.splice(0)) {
    await one.stop();
  }
  await Promise.all(
    dirs
      .splice(0)
      .map((one) => rm(one, { recursive: true, force: true, maxRetries: 20, retryDelay: 25 })),
  );
  spied.probeAtListen.length = 0;
  spied.loopStops.length = 0;
});

/** 一条收得到 stderr 的假流。**不许让用例去劫持进程真正的 stderr。** */
function sink(onLine: (text: string) => void = () => undefined) {
  const lines: string[] = [];
  return {
    lines,
    stream: {
      write: (chunk: string | Uint8Array) => {
        const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
        lines.push(text);
        onLine(text);
        return true;
      },
    },
  };
}

/** 调度定时器换成手动的：本文件一拍都不推，只是不许它挂一个真 `setInterval`。 */
const manualTimer = (): (() => void) => () => undefined;

describe('装配阶梯的两头', () => {
  /**
   * **探针排在开端口之前。**
   *
   * 它只读心跳文件，不依赖 listener，因此这一行想排多早就排多早；而排晚一格的代价是
   * 一段**够得着界面**的窗口：客户端在那段时间里问「后台服务在不在」，得到的是
   * 「本进程压根没有后台服务这东西」——一句关于本进程内部装配进度的话，而且是假的。
   */
  it('开端口那一刻，后台服务探针已经在宿主上了', async () => {
    const home = await tempHome();
    dirs.push(home);
    const err = sink();

    const daemon = await startDaemon({
      target: { home, userId: 'local' },
      argv: [],
      stderr: err.stream,
      beatIntervalMs: 600_000,
      scheduleTimer: manualTimer,
    });
    running.push(daemon);

    expect(spied.probeAtListen).toEqual([true]);
  });

  /**
   * **调度循环也在拆解阶梯上。**
   *
   * `ScheduleLoopLock` 那道闸是时间性的，而它只落在 t0：`assertHolding` 在起循环那一刻
   * 跑一次，此后再没有任何东西问过"锁还在不在我手里"。而还锁那一步早在起循环之前就压进
   * 阶梯了——循环若不进阶梯，装配后半段任何一处抛出去都会留下一个**握不着锁、却仍在
   * 认领窗口、仍在起运行**的循环，而 `claimRun` 的"同一个窗口只认领得到一次"靠的正是
   * 进程内那条串行队列。
   *
   * 抛点取的是就绪通知那一行（`wireDaemon` 的最后一步，写 stderr 是可能抛的：EPIPE、
   * 落点没了）。判据不落在"它抛没抛"上，落在**循环停没停**上。
   */
  it('起完循环之后那一步抛了：循环跟着被停掉，不留一个还在转的孤儿', async () => {
    const home = await tempHome();
    dirs.push(home);
    // 就绪通知是一行 JSON（`daemonReadyLine`），本进程别处的留痕一律带 `[topos-host]` 前缀。
    const err = sink((text) => {
      if (text.includes('"ready":true')) {
        throw new Error('就绪通知写不出去');
      }
    });

    const failed = await startDaemon({
      target: { home, userId: 'local' },
      argv: [],
      stderr: err.stream,
      beatIntervalMs: 600_000,
      scheduleTimer: manualTimer,
    }).then(
      () => undefined,
      (error: unknown) => error,
    );

    // 前提坐实：循环真的起起来过，否则下面那条恒真。
    expect({ started: spied.loopStops.length, failed: failed instanceof Error }).toEqual({
      started: 1,
      failed: true,
    });
    expect(spied.loopStops).toEqual([1]);
  });
});
