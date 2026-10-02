/**
 * `wireDaemon` 那条装配阶梯的起点：后台服务探针必须排在监听之前。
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
}));

/*
 * **观测点一：开端口那一刻。** 探针装晚了的话，从这一刻到装上探针那段窗口里
 * `automation.list` 会答「本进程压根没有后台服务这东西」——那句话够得着界面，
 * 而它是假的。`startListening` 收到的第一个参数就是宿主本人，问一句即可。
 */
vi.mock('@/listen.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/listen.js')>();
  const { automationSchedulerProbeFor } = await import('@topos/plugin-automation/node/host-state');
  return {
    ...actual,
    startListening: async (options: Parameters<typeof actual.startListening>[0]) => {
      spied.probeAtListen.push(automationSchedulerProbeFor(options.host) !== undefined);
      return actual.startListening(options);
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

describe('装配阶梯的起点', () => {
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
    });
    running.push(daemon);

    expect(spied.probeAtListen).toEqual([true]);
  });
});
